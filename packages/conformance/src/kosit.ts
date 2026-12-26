// The oracle: the official KoSIT validator (Java), run as a long-lived HTTP daemon
// (`java -jar validator-<v>-standalone.jar -s scenarios.xml -r <config> -D -G -P <port>`),
// one daemon per shipped KoSIT configuration.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { unzipSync } from "fflate"
import { parseXmlDocument, type Element } from "slimdom"

const HERE = dirname(fileURLToPath(import.meta.url))
export const CACHE = join(HERE, "../.cache")

export const KOSIT_VALIDATOR = { repo: "itplr-kosit/validator", tag: "v1.6.3", asset: "validator-1.6.3-standalone.jar", sha256: "799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9" } as const

export interface KositMessage {
  readonly code: string
  readonly level: "error" | "warning" | "information"
  readonly step: string
  readonly location?: string
  readonly text: string
}

export interface KositResult {
  /** Scenario name, or undefined when no scenario matched. */
  readonly scenario: string | undefined
  readonly accept: boolean
  /** Step id ("val-xml", "val-xsd", "val-sch.1", …) → valid. */
  readonly steps: ReadonlyMap<string, boolean>
  readonly messages: ReadonlyArray<KositMessage>
  /**
   * Step ids whose processing failed (e.g. a dynamic XPath error in Saxon). KoSIT then reports the
   * step as valid with no messages and rejects; the error appears only in the HTML explanation.
   */
  readonly processingErrors: ReadonlySet<string>
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")

/** Written beside its place first, so that another run never sees half a file. */
export const writeWhole = (path: string, content: string | Uint8Array) => {
  mkdirSync(dirname(path), { recursive: true })
  const part = `${path}.${process.pid}.part`
  writeFileSync(part, content)
  renameSync(part, path)
}

/** A file of a GitHub release, with the checksum that it must have. */
export interface Asset {
  readonly repo: string
  readonly tag: string
  readonly asset: string
  readonly sha256: string
}

/** Seconds until each next try. */
const WAITS = [2, 10, 30]

/** Download a release asset into the cache once. What is in the cache is checked each time as well. */
export const fetchAsset = async ({ repo, tag, asset, sha256: expected }: Asset): Promise<string> => {
  const file = join(CACHE, "assets", repo.replace("/", "_"), tag, asset)
  if (existsSync(file) && sha256(readFileSync(file)) === expected) return file
  const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(asset)}`
  for (let tries = 0; ; tries++)
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`download ${url}: ${res.status}`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (sha256(bytes) !== expected) throw new Error(`checksum mismatch for ${url}: expected ${expected}, got ${sha256(bytes)}`)
      writeWhole(file, bytes)
      return file
    } catch (e) {
      const wait = WAITS[tries]
      if (wait === undefined) throw e
      console.warn(`${e}, next try in ${wait} s`)
      await new Promise((r) => setTimeout(r, wait * 1000))
    }
}

/** Unpacks an archive. Files that are there already are only kept if they are those of the archive. */
export const unpack = (archive: Uint8Array, dir: string, own: ReadonlyArray<string> = []): void => {
  const files = new Map(Object.entries(unzipSync(archive)).filter(([path]) => !path.endsWith("/")))
  for (const [path, bytes] of files) {
    const file = join(dir, path)
    if (!existsSync(file) || !readFileSync(file).equals(bytes)) writeWhole(file, bytes)
  }
  const others = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .filter((path) => !files.has(path) && !own.includes(path) && !path.endsWith(".part"))
  if (others.length) throw new Error(`${dir} has files that are not from the archive; delete it: ${others.slice(0, 5).join(", ")}`)
}

/** Extract a KoSIT configuration release (by tag) into the cache; returns its directory. */
export const kositConfigDir = async (tag: string): Promise<string> => {
  const dir = join(CACHE, "kosit-config", tag)
  const repo = "itplr-kosit/validator-configuration-xrechnung"
  const { sources } = JSON.parse(readFileSync(join(HERE, "../../rules/manifest.json"), "utf8")) as { sources: Array<{ repo: string; tag: string; assets: Array<{ name: string; sha256: string }> }> }
  const asset = sources.find((s) => s.repo === repo && s.tag === tag)?.assets[0]
  if (!asset) throw new Error(`manifest.json has no checksum for ${repo}@${tag}`)
  const zip = await fetchAsset({ repo, tag, asset: asset.name, sha256: asset.sha256 })
  unpack(readFileSync(zip), dir)
  return dir
}

export interface Daemon {
  readonly url: string
  readonly validate: (xml: Uint8Array) => Promise<KositResult>
  readonly stop: () => void
}

/** The validator itself, which is the same file each time. */
export const validatorJar = (): Promise<string> => fetchAsset(KOSIT_VALIDATOR)

/** Starts a daemon of its own. One that runs already may have other rules, or an older state of these. */
export const startDaemon = async (configDir: string, port: number, scenarios = "scenarios.xml"): Promise<Daemon> => {
  const jar = await validatorJar()
  const java = process.env.JAVA ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java")
  const url = `http://127.0.0.1:${port}/`
  const proc = spawn(java, ["-Xmx1g", "-Duser.timezone=UTC", "-jar", jar, "-s", join(configDir, scenarios), "-r", configDir, "-D", "-G", "-H", "127.0.0.1", "-P", String(port)], { stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  // It says so only after it got the port. If another process has it, it ends.
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.kill()
      reject(new Error("KoSIT daemon did not start within 120 s"))
    }, 120_000)
    const read = (d: unknown) => {
      if (output.length < 100_000) output += String(d)
      if (/Daemon started/.test(output)) {
        clearTimeout(timer)
        resolve()
      }
    }
    proc.stdout.on("data", read)
    proc.stderr.on("data", read)
    proc.on("error", (e) => {
      clearTimeout(timer)
      reject(e)
    })
    proc.on("close", (code) => {
      clearTimeout(timer)
      reject(new Error(`KoSIT daemon ended (${code}). Is port ${port} in use? KOSIT_BASE_PORT sets another one.\n${output.slice(-2000)}`))
    })
  })
  return {
    url,
    validate: async (xml) => {
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await fetch(url, { method: "POST", body: xml as Uint8Array<ArrayBuffer>, headers: { "content-type": "application/xml" } })
          return parseReport(await res.text())
        } catch (e) {
          if (attempt >= 2) throw e
          await new Promise((r) => setTimeout(r, 1000))
        }
      }
    },
    stop: () => void proc.kill(),
  }
}

const REP = "http://www.xoev.de/de/validator/varl/1"
const SC = "http://www.xoev.de/de/validator/framework/1/scenarios"

/** One copy of each text. A part of a report would keep all of it in memory, and there are many thousands. */
const texts = new Map<string, string>()
const kept = (s: string): string => {
  let copy = texts.get(s)
  if (copy === undefined) texts.set((copy = Buffer.from(s).toString()), copy)
  return copy
}

export const parseReport = (xml: string): KositResult => {
  const doc = parseXmlDocument(xml)
  const root = doc.documentElement!
  const byName = (el: Element, ns: string, name: string) => el.getElementsByTagNameNS(ns, name)
  const matched = byName(root, REP, "scenarioMatched")[0]
  const scenario = matched ? byName(matched, SC, "scenario")[0]?.getElementsByTagNameNS(SC, "name")[0]?.textContent?.trim() : undefined
  const steps = new Map<string, boolean>()
  const messages: KositMessage[] = []
  for (const s of byName(root, REP, "validationStepResult")) {
    const id = kept(s.getAttribute("id")!)
    steps.set(id, s.getAttribute("valid") === "true")
    for (const m of s.children.filter((c) => c.namespaceURI === REP && c.localName === "message")) {
      const loc = m.getAttribute("xpathLocation")
      messages.push({
        code: kept(m.getAttribute("code") ?? ""),
        level: kept(m.getAttribute("level")!) as KositMessage["level"],
        step: id,
        ...(loc ? { location: kept(loc) } : {}),
        text: kept((m.textContent ?? "").replace(/\s+/g, " ").trim()),
      })
    }
  }
  const assessment = byName(root, REP, "assessment")[0]
  const accept = !!assessment && byName(assessment, REP, "accept").length > 0
  const explanation = assessment?.textContent?.replace(/\s+/g, " ") ?? ""
  const processingErrors = new Set<string>()
  for (const m of explanation.matchAll(/Error processing schematron validation (.+?)\. Error is/g))
    for (const s of byName(root, REP, "validationStepResult"))
      if (s.getElementsByTagNameNS(SC, "name")[0]?.textContent?.trim() === m[1]!.trim()) processingErrors.add(kept(s.getAttribute("id")!))
  return { scenario: scenario === undefined ? undefined : kept(scenario), accept, steps, messages, processingErrors }
}
