// Syncs pinned upstream validation artefacts into packages/rules/data and regenerates manifest.json.
//
//   node scripts/sync.ts            download what the policy needs, verify, write data + manifest
//   node scripts/sync.ts --verify   offline: check every file in data/ against manifest.json
//   node scripts/sync.ts --check    exit 10 if upstream has releases the manifest does not cover
//   node scripts/sync.ts --news     print upstream releases that a sync does not handle, as title<TAB>text
//   node scripts/sync.ts --corpus   check the conformance corpus against its checksum in packages/conformance/corpus.json,
//                                   and download it if it differs, at the versions in manifest.json
//
// Sources (all GitHub releases, verified against GitHub's SHA-256 asset digests):
//   itplr-kosit/validator-configuration-xrechnung  → scenarios.xml + XSDs (+ LICENSE, NOTICE)
//   ConnectingEurope/eInvoicing-EN16931            → preprocessed .sch (UBL, CII) (+ LICENSE.txt)
//   itplr-kosit/xrechnung-schematron               → XRechnung .sch (+ LICENSE)
//   LandrixSoftware/validator-configuration-zugferd → ZUGFeRD / Factur-X .sch, code lists and XSDs (+ LICENSE)
//   itplr-kosit/xrechnung-testsuite                → test corpus (packages/conformance, not published)
//   ZUGFeRD/mustangproject                         → official ZUGFeRD samples for the test corpus
//   + EN 16931 unit tests from the source archive  → test corpus (packages/conformance)
//
// Files are written unmodified. Rule sets are derived from KoSIT's scenarios.xml, so what
// "XRechnung validation" means comes from KoSIT, not from us.
//
// FeRD publishes the ZUGFeRD files only behind a form that asks for a name and an e-mail address, under
// the Apache licence. So they come from a repository that has them as they are in FeRD's package, and
// every file is compared with a second, independent copy (Mustang, in the ZUGFeRD organisation).
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { unzipSync } from "fflate"
import { parseXmlDocument, type Element } from "slimdom"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const DATA = join(ROOT, "data")
const CORPUS = join(ROOT, "../conformance/corpus")
/** The checksum of the corpus, apart from the manifest because that is published. */
const CORPUS_CHECKSUM = join(ROOT, "../conformance/corpus.json")
const MANIFEST = join(ROOT, "manifest.json")
const POLICY = JSON.parse(readFileSync(join(ROOT, "policy.json"), "utf8")) as Policy

interface Policy {
  /**
   * How many XRechnung specification versions to ship (newest first). For each, only the newest
   * KoSIT configuration release is shipped: releases for the same spec version are bugfixes.
   */
  readonly xrechnungVersions: number
  /** Also ship the newest EN 16931 release as standalone rule sets, even if no KoSIT config uses it yet. */
  readonly latestEn16931: boolean
  /**
   * Validity of specification versions (ISO dates), keyed by "xrechnung-<version>" or "en16931".
   * Selection uses the invoice date to choose the specification version; within one specification
   * version, the newest release (bugfix) wins. Without an entry, validFrom is the publish date of the
   * earliest shipped release of that specification version.
   */
  readonly specValidity?: Record<string, { validFrom?: string; validUntil?: string }>
}

const REPOS = {
  config: "itplr-kosit/validator-configuration-xrechnung",
  en16931: "ConnectingEurope/eInvoicing-EN16931",
  xrechnung: "itplr-kosit/xrechnung-schematron",
  testsuite: "itplr-kosit/xrechnung-testsuite",
  zugferd: "LandrixSoftware/validator-configuration-zugferd",
  mustang: "ZUGFeRD/mustangproject",
} as const

interface Release {
  tag_name: string
  published_at: string
  prerelease: boolean
  draft: boolean
  html_url: string
  assets: Array<{ name: string; browser_download_url: string; digest: string | null }>
}

// ---------------------------------------------------------------------------------------------
// GitHub + downloads

/** Seconds until each next try. GitHub sometimes answers 503 for minutes. */
const WAITS = [1, 2, 4, 8, 16, 32, 60, 60]
/** Whoever is told to wait longer than this gives up. */
const MAX_WAIT = 120

/** Seconds that GitHub asks to wait, if it refuses because of too many requests. */
const askedToWait = ({ headers }: Response): number | undefined => {
  const after = Number(headers.get("retry-after") ?? Number.NaN)
  if (after >= 0) return after
  const reset = Number(headers.get("x-ratelimit-reset") ?? Number.NaN)
  if (headers.get("x-ratelimit-remaining") === "0" && reset >= 0) return Math.max(0, Math.ceil(reset - Date.now() / 1000) + 1)
  return undefined
}

const request = async <T>(what: string, url: string, headers: Record<string, string>, read: (res: Response) => Promise<T>): Promise<T> => {
  for (let tries = 0; ; tries++) {
    let problem: unknown
    let wait = WAITS[tries]
    try {
      const res = await fetch(url, { headers: { "user-agent": "beleglint-rules-sync", ...headers } })
      if (res.ok) return await read(res)
      const asked = askedToWait(res)
      // What is not there will not be there later. GitHub also answers 403 to too many requests.
      if (res.status < 500 && res.status !== 429 && !(res.status === 403 && asked !== undefined)) wait = undefined
      if (wait !== undefined && asked !== undefined) wait = asked > MAX_WAIT ? undefined : Math.max(wait, asked)
      problem = `${res.status} ${(await res.text().catch(() => "")).slice(0, 500)}`.trim()
      if (asked !== undefined) problem += ` (asked to wait ${asked} s)`
    } catch (e) {
      problem = e
    }
    if (wait === undefined) throw new Error(`${what}: ${problem}`)
    console.warn(`${what}: ${problem}, next try in ${wait} s`)
    // Not all at once again: several downloads run at the same time.
    await new Promise((r) => setTimeout(r, wait * 1000 * (1 + Math.random() / 4)))
  }
}

const gh = async <T>(path: string): Promise<T> => {
  const headers: Record<string, string> = { accept: "application/vnd.github+json" }
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  return request(`GitHub API ${path}`, `https://api.github.com/${path}`, headers, async (res) => (await res.json()) as T)
}

const releases = async (repo: string) =>
  (await gh<Release[]>(`repos/${repo}/releases?per_page=30`)).filter((r) => !r.draft && !r.prerelease)

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")

const download = async (url: string, expectedDigest: string | null): Promise<{ bytes: Uint8Array; sha256: string; verified: boolean }> => {
  const bytes = await request(`download ${url}`, url, {}, async (res) => new Uint8Array(await res.arrayBuffer()))
  const hash = sha256(bytes)
  if (expectedDigest) {
    const [algo, want] = expectedDigest.split(":")
    if (algo !== "sha256" || want !== hash) throw new Error(`checksum mismatch for ${url}: expected ${expectedDigest}, got sha256:${hash}`)
  }
  return { bytes, sha256: hash, verified: expectedDigest !== null }
}

const raw = async (repo: string, tag: string, path: string) =>
  download(`https://raw.githubusercontent.com/${repo}/${tag}/${path}`, null)

const asset = (r: Release, pattern: RegExp) => {
  const a = r.assets.find((x) => pattern.test(x.name))
  if (!a) throw new Error(`${r.html_url}: no asset matching ${pattern}`)
  return a
}

// ---------------------------------------------------------------------------------------------
// Writing files

interface FileEntry {
  readonly path: string
  readonly sha256: string
  readonly bytes: number
}
const written: FileEntry[] = []

const write = (relPath: string, bytes: Uint8Array) => {
  const abs = join(DATA, relPath)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  written.push({ path: relPath, sha256: sha256(bytes), bytes: bytes.length })
}

const writeCorpus = (relPath: string, bytes: Uint8Array) => {
  const abs = join(CORPUS, relPath)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
}

/** One checksum for the names and the content of all files. Some file systems store an ü as two characters. */
const checksumOfCorpus = (): { readonly files: number; readonly sha256: string } => {
  const files = existsSync(CORPUS)
    ? readdirSync(CORPUS, { recursive: true, withFileTypes: true })
        .filter((e) => !e.isDirectory())
        .map((e) => join(e.parentPath, e.name))
        .map((file) => `${relative(CORPUS, file).replaceAll("\\", "/").normalize("NFC")}\t${sha256(readFileSync(file))}\n`)
        .sort()
    : []
  return { files: files.length, sha256: sha256(new TextEncoder().encode(files.join(""))) }
}

const text = (b: Uint8Array) => new TextDecoder().decode(b)

/** Formatting-independent fingerprint of a compiled XSL: its sorted test/match/select expressions. */
const xslFingerprint = (b: Uint8Array) =>
  sha256(
    new TextEncoder().encode(
      [...text(b).matchAll(/\b(?:test|match|select)="([^"]*)"/g)]
        .map((m) => m[1]!.replace(/\s+/g, " ").trim())
        .sort()
        .join("\n"),
    ),
  )

// ---------------------------------------------------------------------------------------------
// Model written to manifest.json (mirrors beleglint's RuleSet schema)

type Syntax = "ubl-invoice" | "ubl-creditnote" | "cii"
type Level = "error" | "warning" | "information"

interface Source {
  readonly repo: string
  readonly tag: string
  readonly version: string
  readonly publishedAt: string
  readonly assets: Array<{ name: string; sha256: string; verified: boolean }>
  readonly licence: string
}

interface RuleSetDef {
  readonly id: string
  readonly version: string
  readonly title: string
  readonly syntax: Syntax
  readonly match: { readonly xpath: string; readonly namespaces: Record<string, string> }
  /** Specification version this rule set implements, e.g. "xrechnung-3.0.2" or "en16931". */
  readonly spec: string
  readonly validFrom: string
  readonly validUntil?: string
  /** Publish date of the rule release; the newest release wins among rule sets of one spec version. */
  readonly releasedAt: string
  readonly steps: ReadonlyArray<
    | { readonly kind: "xsd"; readonly name: string; readonly schema: string; readonly files: ReadonlyArray<string> }
    | { readonly kind: "schematron"; readonly name: string; readonly file: string; readonly includes: ReadonlyArray<string> }
  >
  readonly severityOverrides: Record<string, Level>
  readonly origin: { readonly kind: "kosit-scenario"; readonly config: string; readonly scenario: string } | { readonly kind: "en16931-standalone" } | { readonly kind: "publisher"; readonly name: string }
  /** Whether conformance against the KoSIT validator is possible for this exact rule set. */
  readonly kositComparable: boolean
}

// ---------------------------------------------------------------------------------------------

const SC = "http://www.xoev.de/de/validator/framework/1/scenarios"

const slug = (s: string) =>
  s
    .replace(/^EN16931\s+XRechnung/i, "xrechnung")
    .replace(/^EN16931/i, "en16931")
    .toLowerCase()
    .replace(/[()]/g, " ")
    .trim()
    .replace(/\s+/g, "-")

const syntaxOf = (xsd: string | undefined, sch: string[]): Syntax => {
  if (xsd?.includes("CreditNote")) return "ubl-creditnote"
  if (xsd?.includes("UBL-Invoice")) return "ubl-invoice"
  if (xsd?.includes("CrossIndustryInvoice") || sch.some((s) => s.includes("CII"))) return "cii"
  throw new Error(`cannot determine syntax (xsd ${xsd}, sch ${sch})`)
}

/** Map a KoSIT XSL resource to the unmodified Schematron source we ship. */
const schFor = (xslLocation: string, en: string, xr: string): { file: string; includes: string[] } => {
  const base = xslLocation.split("/").pop()!
  switch (base) {
    case "EN16931-UBL-validation.xsl":
      return { file: `en16931/${en}/ubl/EN16931-UBL-validation-preprocessed.sch`, includes: [] }
    case "EN16931-CII-validation.xsl":
      return { file: `en16931/${en}/cii/EN16931-CII-validation-preprocessed.sch`, includes: [] }
    case "XRechnung-UBL-validation.xsl":
      return { file: `xrechnung-schematron/${xr}/schematron/ubl/XRechnung-UBL-validation.sch`, includes: [`xrechnung-schematron/${xr}/schematron/common.sch`] }
    case "XRechnung-CII-validation.xsl":
      return { file: `xrechnung-schematron/${xr}/schematron/cii/XRechnung-CII-validation.sch`, includes: [`xrechnung-schematron/${xr}/schematron/common.sch`] }
    default:
      throw new Error(`unknown Schematron resource in KoSIT scenarios: ${xslLocation} — extend schFor()`)
  }
}

const childText = (el: Element, name: string) => el.children.find((c) => c.namespaceURI === SC && c.localName === name)?.textContent?.trim()
const childrenNamed = (el: Element, name: string) => el.children.filter((c) => c.namespaceURI === SC && c.localName === name)

interface ParsedConfig {
  readonly version: string
  readonly release: Release
  readonly en16931: string
  readonly xrechnung: string
  readonly files: Record<string, Uint8Array>
  readonly zip: { name: string; sha256: string; verified: boolean }
  /** XRechnung specification version, from the asset name (xrechnung-3.0.2-validator-configuration-…). */
  readonly spec: string
}

const parseConfig = async (r: Release): Promise<ParsedConfig> => {
  const a = asset(r, /validator-configuration.*\.zip$/)
  const dl = await download(a.browser_download_url, a.digest)
  const files = unzipSync(dl.bytes)
  const scenarios = files["scenarios.xml"]
  if (!scenarios) throw new Error(`${r.tag_name}: scenarios.xml missing`)
  const s = text(scenarios)
  const en = /eInvoicing-EN16931\/releases\/download\/validation-(\d+(?:\.\d+)+)\//.exec(s)?.[1]
  const xr = /xrechnung-[\d.]+-schematron\/(\d+(?:\.\d+)+)\//.exec(s)?.[1] ?? /xrechnung-schematron\/releases\/download\/(?:v|release-)(\d+(?:\.\d+)+)\//.exec(s)?.[1]
  if (!en || !xr) throw new Error(`${r.tag_name}: could not find EN 16931 (${en}) / XRechnung Schematron (${xr}) versions in scenarios.xml`)
  const spec = /^xrechnung-(\d+(?:\.\d+)+)-validator-configuration/.exec(a.name)?.[1]
  if (!spec) throw new Error(`${a.name}: cannot read the XRechnung version from the asset name`)
  return { version: r.tag_name.replace(/^(v|release-)/, ""), release: r, en16931: en, xrechnung: xr, files, zip: { name: a.name, sha256: dl.sha256, verified: dl.verified }, spec }
}

const validity = (spec: string, earliestRelease: string) => {
  const v = POLICY.specValidity?.[spec]
  return { validFrom: v?.validFrom ?? earliestRelease, ...(v?.validUntil ? { validUntil: v.validUntil } : {}) }
}

const buildRuleSets = (cfg: ParsedConfig, earliestOfSpec: string, earliestEn: string): RuleSetDef[] => {
  const doc = parseXmlDocument(text(cfg.files["scenarios.xml"]!))
  const out: RuleSetDef[] = []
  for (const sc of childrenNamed(doc.documentElement!, "scenario")) {
    const name = childText(sc, "name")!
    const namespaces: Record<string, string> = {}
    for (const ns of childrenNamed(sc, "namespace")) namespaces[ns.getAttribute("prefix")!] = ns.textContent!.trim()
    const xsdLoc = childrenNamed(sc, "validateWithXmlSchema").map((v) => v.getElementsByTagNameNS(SC, "location")[0]!.textContent!.trim())
    const schLoc = childrenNamed(sc, "validateWithSchematron").map((v) => v.getElementsByTagNameNS(SC, "location")[0]!.textContent!.trim())
    const xsdDir = (loc: string) => loc.split("/").slice(0, 4).join("/") // resources/<syntax>/<ver>/xsd
    const configDir = `kosit-config/${cfg.version}`
    const steps: RuleSetDef["steps"][number][] = [
      ...xsdLoc.map((loc) => ({
        kind: "xsd" as const,
        name: "XML Schema",
        schema: `${configDir}/${loc}`,
        files: Object.keys(cfg.files)
          .filter((f) => f.startsWith(xsdDir(loc) + "/") && f.endsWith(".xsd"))
          .map((f) => `${configDir}/${f}`)
          .sort(),
      })),
      ...schLoc.map((loc, i) => ({
        kind: "schematron" as const,
        name: childrenNamed(sc, "validateWithSchematron")[i]!.getElementsByTagNameNS(SC, "name")[0]!.textContent!.trim(),
        ...schFor(loc, cfg.en16931, cfg.xrechnung),
      })),
    ]
    const severityOverrides: Record<string, Level> = {}
    for (const cl of sc.getElementsByTagNameNS(SC, "customLevel")) severityOverrides[cl.textContent!.trim()] = cl.getAttribute("level") as Level
    const id = slug(name)
    const isXr = id.startsWith("xrechnung")
    // A variant of the specification may apply from another day.
    const variant = id.startsWith("xrechnung-cvd-") && POLICY.specValidity?.[`xrechnung-${cfg.spec}-cvd`] ? "-cvd" : ""
    out.push({
      id,
      version: isXr ? `${cfg.xrechnung}+kosit.${cfg.version}` : `${cfg.en16931}+kosit.${cfg.version}`,
      title: name,
      syntax: syntaxOf(xsdLoc[0], schLoc),
      match: { xpath: childText(sc, "match")!, namespaces },
      spec: isXr ? `xrechnung-${cfg.spec}` : "en16931",
      ...(isXr ? validity(`xrechnung-${cfg.spec}${variant}`, earliestOfSpec) : validity("en16931", earliestEn)),
      releasedAt: cfg.release.published_at.slice(0, 10),
      steps,
      severityOverrides,
      origin: { kind: "kosit-scenario", config: cfg.version, scenario: name },
      kositComparable: true,
    })
  }
  return out
}

const enStandalone = (en: string, latestCfg: ParsedConfig, from: RuleSetDef[], releasedAt: string): RuleSetDef[] =>
  from
    .filter((rs) => rs.id.startsWith("en16931-"))
    .map((rs) => ({
      ...rs,
      version: en,
      releasedAt,
      steps: rs.steps.map((s) => (s.kind === "schematron" ? { ...s, file: s.file.replace(`en16931/${latestCfg.en16931}/`, `en16931/${en}/`) } : s)),
      origin: { kind: "en16931-standalone" as const },
      kositComparable: false,
    }))

// ---------------------------------------------------------------------------------------------
// ZUGFeRD / Factur-X

/** The profiles that KoSIT's scenarios do not cover, with the names they have in file names. */
const ZUGFERD_PROFILES = [
  { id: "zugferd-minimum", title: "MINIMUM", xsd: "MINIMUM", sch: "MINIMUM" },
  { id: "zugferd-basic-wl", title: "BASIC WL", xsd: "BASICWL", sch: "BASIC-WL" },
  { id: "zugferd-basic", title: "BASIC", xsd: "BASIC", sch: "BASIC" },
  { id: "zugferd-extended", title: "EXTENDED", xsd: "EXTENDED", sch: "EXTENDED" },
] as const
const CII = {
  rsm: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  ram: "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
} as const

const zugferdVersion = (r: Release) => /^validation-configuration-zugferd-(\d+(?:\.\d+)+)$/.exec(r.tag_name)?.[1]
/** "2.6" → "ZF_260", the name of Mustang's directories. */
const mustangDir = (version: string) => `ZF_${version.replaceAll(".", "").padEnd(3, "0")}`

interface Zugferd {
  readonly version: string
  readonly release: Release
  readonly mustang: Release
}

/** The newest version that both repositories have. */
const latestZugferd = async (): Promise<Zugferd> => {
  const mustang = (await releases(REPOS.mustang)).find((r) => /^core-\d/.test(r.tag_name))
  if (!mustang) throw new Error(`${REPOS.mustang}: no core release`)
  const has = new Set((await gh<Array<{ name: string }>>(`repos/${REPOS.mustang}/contents/validator/src/main/resources/schematron?ref=${mustang.tag_name}`)).map((f) => f.name))
  for (const release of await releases(REPOS.zugferd)) {
    const version = zugferdVersion(release)
    if (version && has.has(mustangDir(version))) return { version, release, mustang }
  }
  throw new Error(`no ZUGFeRD version that both ${REPOS.zugferd} and ${REPOS.mustang}@${mustang.tag_name} have`)
}

const syncZugferd = async ({ version, release, mustang }: Zugferd): Promise<{ sources: Source[]; ruleSets: RuleSetDef[] }> => {
  const a = asset(release, /^validation-configuration-zugferd-.*\.zip$/)
  const dl = await download(a.browser_download_url, a.digest)
  const files = unzipSync(dl.bytes)
  const dir = `zugferd/${version}`
  write(`${dir}/LICENSE`, files["LICENSE"]!)

  const ruleSets: RuleSetDef[] = []
  for (const { id, title, xsd, sch } of ZUGFERD_PROFILES) {
    const find = (pattern: RegExp) => {
      const found = Object.keys(files).filter((f) => pattern.test(f))
      if (found.length !== 1) throw new Error(`${a.name}: expected one file matching ${pattern}, found ${found.length}`)
      return found[0]!
    }
    const main = find(new RegExp(`^Schema/[^/]+/\\d_[^/]+_${xsd}/FACTUR-X_${sch}\\.sch$`))
    const from = main.slice(0, main.lastIndexOf("/") + 1)
    const to = `${dir}/${xsd}/`
    const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1)
    const schemas = Object.keys(files).filter((f) => f.startsWith(from) && /^[^/]+\.xsd$/.test(f.slice(from.length))).sort()
    const codes = `FACTUR-X_${sch}_codedb.xml`

    // The version in the names of the schema files is all that may differ.
    const plain = (b: Uint8Array) => text(b).replaceAll(/(Factur-X)_[\d.]+_/g, "$1_").replaceAll("\r", "")
    const other = (path: string) => raw(REPOS.mustang, mustang.tag_name, `validator/src/main/resources/${path}`)
    await Promise.all([
      ...[nameOf(main), codes].map(async (name) => {
        const theirs = await other(`schematron/${mustangDir(version)}/${name}`)
        if (theirs.sha256 !== sha256(files[from + name]!)) throw new Error(`ZUGFeRD ${version}: ${name} differs between ${REPOS.zugferd} and ${REPOS.mustang}`)
      }),
      ...schemas.map(async (path) => {
        const name = nameOf(path).replace(/^(Factur-X)_[\d.]+_/, "$1_")
        const theirs = await other(`schema/${mustangDir(version)}/${sch}/${name}`)
        if (plain(theirs.bytes) !== plain(files[path]!)) throw new Error(`ZUGFeRD ${version}: ${nameOf(path)} differs between ${REPOS.zugferd} and ${REPOS.mustang}`)
      }),
    ])
    for (const path of [main, from + codes, ...schemas]) write(to + nameOf(path), files[path]!)

    const source = text(files[main]!)
    const validFrom = /Effective date: (\d{4}-\d\d-\d\d)/.exec(source)?.[1]
    const facturX = /<title>[^<]*Factur-X; (\d+\.\d+(?:\.[1-9]\d*)?)/.exec(source)?.[1]
    if (!validFrom || !facturX) throw new Error(`${main}: no effective date or version`)
    // The identifiers that the rules themselves allow: today's and that of ZUGFeRD 2.0.
    const lists = [...text(files[from + codes]!).matchAll(/<cl id="\d+">([^]*?)<\/cl>/g)].map((m) => [...m[1]!.matchAll(/value="([^"]*)"/g)].map((v) => v[1]!))
    const ids = lists.filter((l) => l.some((v) => v.startsWith("urn:") && v.endsWith(`:${xsd.toLowerCase()}`)))
    if (ids.length !== 1) throw new Error(`${codes}: expected one list of guideline identifiers, found ${ids.length}`)
    ruleSets.push({
      id,
      version,
      title: `ZUGFeRD ${version} / Factur-X ${facturX} ${title}`,
      syntax: "cii",
      match: {
        xpath: `exists(/rsm:CrossIndustryInvoice[ rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID = (${ids[0]!.map((v) => `'${v}'`).join(", ")})])`,
        namespaces: { ...CII },
      },
      spec: `zugferd-${version}`,
      validFrom,
      releasedAt: release.published_at.slice(0, 10),
      steps: [
        { kind: "xsd", name: "XML Schema", schema: schemas.filter((f) => f.endsWith(`_${xsd}.xsd`)).map((f) => to + nameOf(f))[0]!, files: schemas.map((f) => to + nameOf(f)) },
        { kind: "schematron", name: `Factur-X ${title}`, file: to + nameOf(main), includes: [to + codes] },
      ],
      severityOverrides: {},
      origin: { kind: "publisher", name: "FeRD / FNFE-MPE" },
      kositComparable: false,
    })
  }
  return {
    ruleSets,
    sources: [{ repo: REPOS.zugferd, tag: release.tag_name, version, publishedAt: release.published_at, assets: [{ name: a.name, sha256: dl.sha256, verified: dl.verified }], licence: "Apache-2.0" }],
  }
}

/** The commit that last changed the official samples of `version`. Mustang adds them between its releases, so a tag may lack them. */
const zugferdSamplesCommit = async (version: string): Promise<Source> => {
  const dir = `library/src/test/resources/${mustangDir(version).replace("_", "")}_Beispiele`
  const [commit] = await gh<Array<{ sha: string; commit: { committer: { date: string } } }>>(`repos/${REPOS.mustang}/commits?path=${dir}&per_page=1`)
  if (!commit) throw new Error(`${REPOS.mustang}: no samples of ZUGFeRD ${version}`)
  return { repo: REPOS.mustang, tag: commit.sha, version, publishedAt: commit.commit.committer.date, assets: [], licence: "Apache-2.0" }
}

/** The official sample invoices, which Mustang keeps with its tests: those of this version and of earlier ones. */
const syncZugferdSamples = async ({ repo, tag, version }: Source): Promise<void> => {
  const { tree, truncated } = await gh<{ tree: Array<{ path: string }>; truncated: boolean }>(`repos/${repo}/git/trees/${tag}?recursive=1`)
  const samples = tree.map((f) => /^library\/src\/test\/resources\/(ZF\d+_Beispiele)\/(.+\.xml)$/.exec(f.path)).filter((m) => m !== null)
  if (truncated || !samples.some(([, dir]) => dir === `${mustangDir(version).replace("_", "")}_Beispiele`)) throw new Error(`${repo}@${tag}: no samples of ZUGFeRD ${version} found`)
  // There are more than a hundred; GitHub refuses some if all are asked for at once.
  const left = samples.values()
  const worker = async () => {
    for (const [path, dir, name] of left) writeCorpus(`zugferd/${dir}/${name}`, (await raw(repo, tag, encodeURI(path))).bytes)
  }
  await Promise.all(Array.from({ length: 8 }, worker))
}

// ---------------------------------------------------------------------------------------------

const verify = () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { files: FileEntry[] }
  let bad = 0
  for (const f of manifest.files) {
    const abs = join(DATA, f.path)
    if (!existsSync(abs)) {
      console.error(`missing: ${f.path}`)
      bad++
      continue
    }
    const h = sha256(readFileSync(abs))
    if (h !== f.sha256) {
      console.error(`modified: ${f.path}`)
      bad++
    }
  }
  const listed = new Set(manifest.files.map((f) => f.path))
  const walk = (d: string): string[] => readdirSync(d).flatMap((x) => (statSync(join(d, x)).isDirectory() ? walk(join(d, x)) : [relative(DATA, join(d, x))]))
  for (const f of walk(DATA)) if (!listed.has(f)) {
    console.error(`unlisted: ${f}`)
    bad++
  }
  console.log(bad === 0 ? `ok: ${manifest.files.length} files match manifest.json` : `${bad} problem(s)`)
  process.exit(bad === 0 ? 0 : 1)
}

/** Test corpora: the XRechnung test suite instances and the EN 16931 test files / examples. */
const syncCorpus = async (ts: Release, en: Release, samples: Source): Promise<Source[]> => {
  rmSync(CORPUS, { recursive: true, force: true })
  const a = asset(ts, /testsuite.*\.zip$/)
  const dl = await download(a.browser_download_url, a.digest)
  for (const [path, bytes] of Object.entries(unzipSync(dl.bytes))) if (path.startsWith("instances/") && path.endsWith(".xml")) writeCorpus(`xrechnung-testsuite/${path.slice("instances/".length)}`, bytes)
  // EN 16931 unit tests + test files from the release source archive (GitHub has no digest for those).
  const src = await download(`https://codeload.github.com/${REPOS.en16931}/zip/refs/tags/${en.tag_name}`, null)
  for (const [path, bytes] of Object.entries(unzipSync(src.bytes))) {
    const m = /^[^/]+\/(test\/.+\.xml|(?:ubl|cii)\/examples\/.+\.xml)$/i.exec(path)
    if (m) writeCorpus(`en16931/${m[1]}`, bytes)
  }
  await syncZugferdSamples(samples)
  return [
    { repo: REPOS.testsuite, tag: ts.tag_name, version: ts.tag_name.replace(/^(v|release-)/, ""), publishedAt: ts.published_at, assets: [{ name: a.name, sha256: dl.sha256, verified: dl.verified }], licence: "Apache-2.0" },
    samples,
  ]
}

/** --corpus: download only the test corpora, at the versions pinned in manifest.json, unless they are there (for CI). */
const corpusOnly = async () => {
  const expected = (JSON.parse(readFileSync(CORPUS_CHECKSUM, "utf8")) as { sha256: string }).sha256
  const before = checksumOfCorpus()
  if (before.sha256 === expected) return console.log(`corpus: ${before.files} files match corpus.json`)
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { sources: Source[] }
  const pinned = (repo: string) => manifest.sources.filter((s) => s.repo === repo).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0]
  const ts = pinned(REPOS.testsuite)
  const en = pinned(REPOS.en16931)
  const samples = pinned(REPOS.mustang)
  if (!ts || !en || !samples) throw new Error("manifest.json lacks test suite / EN 16931 / Mustang sources")
  const [a, b] = await Promise.all([ts, en].map((s) => gh<Release>(`repos/${s.repo}/releases/tags/${s.tag}`)))
  await syncCorpus(a!, b!, samples)
  const now = checksumOfCorpus()
  if (now.sha256 !== expected) throw new Error(`corpus: the ${now.files} downloaded files do not match corpus.json: expected ${expected}, got ${now.sha256}`)
  console.log(`corpus: ${[ts, en, samples].map((s) => `${s.repo}@${s.tag}`).join(", ")}`)
}

/**
 * --news: what needs a person, because new files are not enough or a sync would not even notice:
 * another version of the XRechnung specification (also as a prerelease), a release whose files are named
 * differently, a new XRechnung repository of KoSIT, and new Peppol rules.
 */
const news = async () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { sources: Source[]; ruleSets: RuleSetDef[] }
  const { PEPPOL_VERSIONS } = await import("../../core/src/peppol-rules.ts")
  const found: Array<{ title: string; text: string }> = []
  const all = async (repo: string) => (await gh<Release[]>(`repos/${repo}/releases?per_page=30`)).filter((r) => !r.draft)

  const specs = new Set(manifest.ruleSets.map((r) => /^xrechnung-(\d+\.\d+)/.exec(r.spec)?.[1]))
  for (const repo of [REPOS.config, REPOS.xrechnung, REPOS.testsuite]) {
    const synced = manifest.sources.filter((s) => s.repo === repo).map((s) => s.publishedAt).sort().at(-1) ?? ""
    for (const r of await all(repo)) {
      if (r.published_at <= synced) continue
      const names = r.assets.map((a) => a.name).join(" ")
      const spec = /xrechnung[-_](\d+\.\d+)/.exec(names)?.[1]
      if (spec && !specs.has(spec)) found.push({ title: `XRechnung ${spec}: ${repo} ${r.tag_name}`, text: `${r.html_url} is for XRechnung ${spec}, which beleglint does not support yet${r.prerelease ? " (prerelease)" : ""}.` })
      else if (!r.prerelease && (!spec || (repo === REPOS.config && !specOf(r)))) found.push({ title: `Unknown file names: ${repo} ${r.tag_name}`, text: `The sync does not recognise the files of ${r.html_url} and skips it. Adapt packages/rules/scripts/sync.ts.` })
    }
  }

  const known = new Set<string>([REPOS.config, REPOS.xrechnung, REPOS.testsuite, "itplr-kosit/xrechnung-visualization"])
  for (const { full_name } of await gh<Array<{ full_name: string }>>("orgs/itplr-kosit/repos?per_page=100"))
    if (/xrechnung/i.test(full_name) && !known.has(full_name)) found.push({ title: `New repository: ${full_name}`, text: `https://github.com/${full_name} may have rules or tests that beleglint needs.` })

  const isNewer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) > 0
  for (const r of await all("OpenPEPPOL/peppol-bis-invoice-3")) {
    const version = r.tag_name.replace(/^v/, "")
    if (isNewer(version, PEPPOL_VERSIONS[0]!.version) && !PEPPOL_VERSIONS.some((v) => v.version === version))
      found.push({ title: `Peppol BIS Billing ${version}`, text: `${r.html_url} is not in PEPPOL_VERSIONS of packages/core/src/peppol-rules.ts yet. CONTRIBUTING.md says how to add it.` })
  }
  for (const { title, text: line } of found) console.log([title, line].map((s) => s.replace(/[^\w .,:;/()+-]/g, "")).join("\t"))
}

/** XRechnung specification version of a KoSIT configuration release. */
const specOf = (r: Release) => /^xrechnung-(\d+(?:\.\d+)+)-validator-configuration/.exec(r.assets.find((a) => /validator-configuration.*\.zip$/.test(a.name))?.name ?? "")?.[1]

const main = async () => {
  if (process.argv.includes("--verify")) return verify()
  if (process.argv.includes("--corpus")) return corpusOnly()
  if (process.argv.includes("--news")) return news()

  const cfgReleases: Release[] = []
  for (const r of await releases(REPOS.config)) {
    const spec = specOf(r)
    if (!spec || cfgReleases.some((c) => specOf(c) === spec)) continue
    if (cfgReleases.length >= POLICY.xrechnungVersions) break
    cfgReleases.push(r)
  }
  const enReleases = await releases(REPOS.en16931)
  const xrReleases = await releases(REPOS.xrechnung)
  const tsReleases = await releases(REPOS.testsuite)
  const zugferd = await latestZugferd()

  if (process.argv.includes("--check")) {
    const manifest = existsSync(MANIFEST) ? (JSON.parse(readFileSync(MANIFEST, "utf8")) as { sources: Source[] }) : { sources: [] }
    const have = new Set(manifest.sources.map((s) => `${s.repo}@${s.tag}`))
    const latest = [
      `${REPOS.config}@${cfgReleases[0]!.tag_name}`,
      `${REPOS.testsuite}@${tsReleases[0]!.tag_name}`,
      `${REPOS.zugferd}@${zugferd.release.tag_name}`,
      ...(POLICY.latestEn16931 ? [`${REPOS.en16931}@${enReleases[0]!.tag_name}`] : []),
    ]
    const missing = latest.filter((l) => !have.has(l))
    console.log(missing.length ? `new upstream releases: ${missing.join(", ")}` : "up to date")
    process.exit(missing.length ? 10 : 0)
  }

  rmSync(DATA, { recursive: true, force: true })
  const sources: Source[] = []
  const ruleSets: RuleSetDef[] = []
  const configs: ParsedConfig[] = []
  for (const r of cfgReleases) configs.push(await parseConfig(r))

  // KoSIT configurations (newest first).
  const earliest = (dates: string[]) => dates.sort()[0]!
  const earliestEn = earliest(configs.map((c) => enReleases.find((r) => r.tag_name === `validation-${c.en16931}`)?.published_at.slice(0, 10) ?? c.release.published_at.slice(0, 10)))
  for (const cfg of configs) {
    const dir = `kosit-config/${cfg.version}`
    for (const [path, bytes] of Object.entries(cfg.files)) if (path === "scenarios.xml" || (path.startsWith("resources/") && path.endsWith(".xsd"))) write(`${dir}/${path}`, bytes)
    for (const f of ["LICENSE", "NOTICE"]) write(`${dir}/${f}`, (await raw(REPOS.config, cfg.release.tag_name, f)).bytes)
    sources.push({ repo: REPOS.config, tag: cfg.release.tag_name, version: cfg.version, publishedAt: cfg.release.published_at, assets: [cfg.zip], licence: "Apache-2.0" })
    const earliestOfSpec = earliest(configs.filter((c) => c.spec === cfg.spec).map((c) => c.release.published_at.slice(0, 10)))
    ruleSets.push(...buildRuleSets(cfg, earliestOfSpec, earliestEn))
  }

  // EN 16931 Schematron: versions used by the configs, those that belong to the Peppol rules (which users
  // supply), and optionally the newest release.
  const { PEPPOL_VERSIONS } = await import("../../core/src/peppol-rules.ts")
  const enVersions = new Set([...configs.map((c) => c.en16931), ...PEPPOL_VERSIONS.map((v) => v.en16931)])
  if (POLICY.latestEn16931) enVersions.add(enReleases[0]!.tag_name.replace(/^validation-/, ""))
  for (const v of enVersions) {
    const r = enReleases.find((x) => x.tag_name === `validation-${v}`)
    if (!r) throw new Error(`EN 16931 release validation-${v} not found`)
    const assets: Source["assets"] = []
    for (const syn of ["ubl", "cii"] as const) {
      const a = asset(r, new RegExp(`^en16931-${syn}-.*\\.zip$`))
      const dl = await download(a.browser_download_url, a.digest)
      assets.push({ name: a.name, sha256: dl.sha256, verified: dl.verified })
      const files = unzipSync(dl.bytes)
      const pre = Object.keys(files).filter((f) => f.startsWith("schematron/preprocessed/") && f.endsWith(".sch"))
      if (pre.length !== 1) throw new Error(`${a.name}: expected one preprocessed .sch, found ${pre.length}`)
      write(`en16931/${v}/${syn}/${pre[0]!.split("/").pop()}`, files[pre[0]!]!)
    }
    write(`en16931/${v}/LICENSE.txt`, (await raw(REPOS.en16931, r.tag_name, "LICENSE.txt")).bytes)
    sources.push({ repo: REPOS.en16931, tag: r.tag_name, version: v, publishedAt: r.published_at, assets, licence: "EUPL-1.2" })
    if (configs.some((c) => c.en16931 === v)) continue
    const latest = configs[0]!
    ruleSets.push(...enStandalone(v, latest, ruleSets.filter((rs) => rs.origin.kind === "kosit-scenario" && rs.origin.config === latest.version), r.published_at.slice(0, 10)))
  }

  // XRechnung Schematron versions used by the configs.
  for (const v of new Set(configs.map((c) => c.xrechnung))) {
    const r = xrReleases.find((x) => x.assets.some((a) => a.name.endsWith(`schematron-${v}.zip`)))
    if (!r) throw new Error(`XRechnung Schematron ${v} release not found`)
    const a = asset(r, new RegExp(`schematron-${v.replace(/\./g, "\\.")}\\.zip$`))
    const dl = await download(a.browser_download_url, a.digest)
    const files = unzipSync(dl.bytes)
    for (const [path, bytes] of Object.entries(files)) if (path.startsWith("schematron/") && path.endsWith(".sch")) write(`xrechnung-schematron/${v}/${path}`, bytes)
    write(`xrechnung-schematron/${v}/LICENSE`, files["LICENSE"]!)
    // Consistency: the XSL compiled from these sources must equal what the KoSIT config ships.
    for (const cfg of configs.filter((c) => c.xrechnung === v))
      for (const syn of ["UBL", "CII"]) {
        const ours = files[`schematron/${syn.toLowerCase()}/XRechnung-${syn}-validation.xsl`]
        const theirs = Object.entries(cfg.files).find(([p]) => p.endsWith(`/xsl/XRechnung-${syn}-validation.xsl`))?.[1]
        if (!ours || !theirs || xslFingerprint(ours) !== xslFingerprint(theirs))
          throw new Error(`XRechnung ${syn} rules in schematron ${v} differ from those compiled into KoSIT config ${cfg.version}`)
      }
    sources.push({ repo: REPOS.xrechnung, tag: r.tag_name, version: v, publishedAt: r.published_at, assets: [{ name: a.name, sha256: dl.sha256, verified: dl.verified }], licence: "Apache-2.0" })
  }

  const zf = await syncZugferd(zugferd)
  sources.push(...zf.sources)
  ruleSets.push(...zf.ruleSets)

  // Test corpora for packages/conformance (not part of the npm package).
  sources.push(...(await syncCorpus(tsReleases[0]!, enReleases[0]!, await zugferdSamplesCommit(zugferd.version))))
  writeFileSync(CORPUS_CHECKSUM, JSON.stringify(checksumOfCorpus(), null, 2) + "\n")

  // Stable ordering for reviewable diffs.
  ruleSets.sort((a, b) => a.id.localeCompare(b.id) || b.validFrom.localeCompare(a.validFrom) || b.releasedAt.localeCompare(a.releasedAt))
  written.sort((a, b) => a.path.localeCompare(b.path))
  const manifest = {
    $comment: "Generated by packages/rules/scripts/sync.ts — do not edit. Policy: policy.json.",
    syncedAt: new Date().toISOString(),
    sources,
    ruleSets: ruleSets.filter((r) => r.origin.kind !== "publisher"),
    // Apart from the others, so that beleglint 0.5.0 can still read this file.
    publisherRuleSets: ruleSets.filter((r) => r.origin.kind === "publisher"),
    files: written,
  }
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n")
  console.log(`wrote ${written.length} files, ${ruleSets.length} rule sets, ${sources.length} sources`)
}

await main()
