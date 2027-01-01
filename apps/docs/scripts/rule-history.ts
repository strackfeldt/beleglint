// Writes src/lib/rule-history.json: what each official release changed in which rule, and the rules that the
// newest ones do not have any more. It compares all releases since those for XRechnung 3.0 (2023), from the same ZIP files as
// packages/rules/scripts/sync.ts: the files in the repositories can differ from them.
//
//   node --conditions=source scripts/rule-history.ts
//
// upstream-watch.yml runs this after it has found new releases; check-rules.ts fails if a release is missing.
import { writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { unzipSync } from "fflate"
import { compileSchematron } from "../../../packages/core/src/internals.ts"
import { type Check, checksOf, codesIn, definitionsIn, dependenciesOf, withoutCodes } from "./rule-source.ts"

/** What a release changed. Only what differs is there. */
export interface RuleChange {
  /** The index of the release in `releases`. */
  release: number
  /** Where, if the rule exists in both syntaxes and only one changed. */
  syntax?: "UBL" | "CII"
  kind: "added" | "removed" | "changed"
  test?: true
  message?: true
  severity?: readonly [from: Check["flag"], to: Check["flag"]]
  codes?: { added: ReadonlyArray<string>; removed: ReadonlyArray<string> }
}
export interface RuleHistory {
  releases: ReadonlyArray<{ standard: "EN 16931" | "XRechnung" | "Peppol BIS Billing"; version: string; date: string }>
  changes: Record<string, ReadonlyArray<RuleChange>>
  /** Rules that the newest releases do not have, with the last official messages. */
  retired: Record<string, { messages: ReadonlyArray<string>; last: number }>
}

const sources: ReadonlyArray<{
  standard: RuleHistory["releases"][number]["standard"]
  repo: string
  version: RegExp
  first: string
  /** The start of the name of the ZIP file, up to the version. Without it, the files are read from the repository. */
  zip?: Record<"UBL" | "CII", string>
  files: { UBL: string; CII?: string }
}> = [
  {
    standard: "EN 16931",
    repo: "ConnectingEurope/eInvoicing-EN16931",
    version: /^validation-(1\.3\.\d+(?:\.\d+)?)$/,
    first: "1.3.10",
    zip: { UBL: "en16931-ubl-", CII: "en16931-cii-" },
    files: { UBL: "schematron/preprocessed/EN16931-UBL-validation-preprocessed.sch", CII: "schematron/preprocessed/EN16931-CII-validation-preprocessed.sch" },
  },
  {
    standard: "XRechnung",
    repo: "itplr-kosit/xrechnung-schematron",
    version: /^(?:v|release-)(\d+\.\d+\.\d+)$/,
    first: "2.0.0",
    zip: { UBL: "schematron-", CII: "schematron-" },
    files: { UBL: "schematron/ubl/XRechnung-UBL-validation.sch", CII: "schematron/cii/XRechnung-CII-validation.sch" },
  },
  {
    standard: "Peppol BIS Billing",
    repo: "OpenPEPPOL/peppol-bis-invoice-3",
    version: /^v?(3\.\d+\.\d+)$/,
    first: "3.0.15",
    files: { UBL: "rules/sch/PEPPOL-EN16931-UBL.sch" },
  },
]

const get = async (url: string) => {
  const token = url.startsWith("https://api.github.com/") && process.env["GITHUB_TOKEN"]
  const response = await fetch(url, token ? { headers: { authorization: `Bearer ${token}` } } : {})
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response
}
const byVersion = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

/** A rule in one syntax. Some have several checks. */
interface Version { flag: Check["flag"]; message: string; test: string; codes: ReadonlyArray<string> }

interface Release { tag_name: string; published_at: string; draft: boolean; prerelease: boolean; assets: Array<{ name: string; browser_download_url: string }> }

type Files = ReadonlyMap<string, string>
/** The Schematron files in the ZIP file whose name ends like this. */
const unzip = async ({ tag_name, assets }: Release, name: string): Promise<Files> => {
  const asset = assets.find((a) => a.name.endsWith(name))
  if (!asset) throw new Error(`${tag_name} has no ${name}`)
  const files = unzipSync(new Uint8Array(await (await get(asset.browser_download_url)).arrayBuffer()), { filter: (f) => f.name.endsWith(".sch") })
  // In older ones everything is in a folder with the name of the ZIP file.
  return new Map(Object.entries(files).map(([path, bytes]) => [path.replace(/^.*?(?=schematron\/)/, ""), new TextDecoder().decode(bytes)]))
}
/** One file in the repository. */
const raw = async (repo: string, { tag_name }: Release, path: string): Promise<Files> => new Map([[path, await (await get(`https://raw.githubusercontent.com/${repo}/${tag_name}/${path}`)).text()]])

const readRules = (files: Files, path: string) => {
  const used: string[] = []
  const text = (file: string) => {
    const content = files.get(file)
    if (content === undefined) throw new Error(`there is no ${file}`)
    used.push(content)
    return content
  }
  const schema = compileSchematron(text(path), { path, resolveInclude: (href, from) => ({ path: join(dirname(from), href), content: text(join(dirname(from), href)) }) })
  const definitions = definitionsIn(used)
  const rules = new Map<string, Version>()
  for (const c of checksOf(schema)) {
    const old = rules.get(c.id)
    // Spaces mean nothing here, and the codes are compared on their own.
    const checked = [c.test, ...dependenciesOf(`${c.context} ${c.test}`, definitions)].join("\n")
    const plain = withoutCodes([c.kind, c.context, checked].join("\n")).replace(/\s+/g, "")
    rules.set(c.id, { flag: old?.flag ?? c.flag, message: old?.message ?? c.message, test: `${old?.test ?? ""}${plain}`, codes: [...(old?.codes ?? []), ...codesIn(checked)] })
  }
  return rules
}

const without = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => [...new Set(a)].filter((x) => !b.includes(x)).sort()
const compare = (before: Version | undefined, after: Version | undefined): Omit<RuleChange, "release" | "syntax"> | undefined => {
  if (!before || !after) return before === after ? undefined : { kind: after ? "added" : "removed" }
  const codes = { added: without(after.codes, before.codes), removed: without(before.codes, after.codes) }
  const change = {
    ...(before.test === after.test ? {} : { test: true as const }),
    ...(before.message === after.message ? {} : { message: true as const }),
    ...(before.flag === after.flag ? {} : { severity: [before.flag, after.flag] as const }),
    ...(codes.added.length || codes.removed.length ? { codes } : {}),
  }
  return Object.keys(change).length ? { kind: "changed", ...change } : undefined
}

const releases: Array<RuleHistory["releases"][number]> = []
const changes: Record<string, RuleChange[]> = {}
const retired: Record<string, RuleHistory["retired"][string]> = {}
const current = new Set<string>()

for (const { standard, repo, version, first, zip, files } of sources) {
  const list = ((await (await get(`https://api.github.com/repos/${repo}/releases?per_page=100`)).json()) as Release[])
    .flatMap((r) => {
      const v = version.exec(r.tag_name)?.[1]
      return v && !r.draft && !r.prerelease && byVersion(v, first) >= 0 ? [{ release: r, version: v, date: r.published_at.slice(0, 10) }] : []
    })
    .sort((a, b) => byVersion(a.version, b.version))
  const all = await Promise.all(
    list.map(async (r) => {
      const read = async (syntax: "UBL" | "CII") => (files[syntax] ? readRules(await (zip ? unzip(r.release, `${zip[syntax]}${r.version}.zip`) : raw(repo, r.release, files[syntax])), files[syntax]) : new Map<string, Version>())
      return { ...r, rules: { UBL: await read("UBL"), CII: await read("CII") } }
    }),
  )
  all.forEach((r, i) => {
    const release = releases.push({ standard, version: r.version, date: r.date }) - 1
    const before = all[i - 1]?.rules
    if (!before) return
    for (const id of new Set([before, r.rules].flatMap((x) => [...x.UBL.keys(), ...x.CII.keys()]))) {
      const found = (["UBL", "CII"] as const).flatMap((syntax) => {
        const change = compare(before[syntax].get(id), r.rules[syntax].get(id))
        return change ? [{ syntax, change }] : []
      })
      if (!found.length) continue
      const inBoth = (["UBL", "CII"] as const).every((s) => before[s].has(id) || r.rules[s].has(id))
      const same = found.length === 2 && JSON.stringify(found[0]!.change) === JSON.stringify(found[1]!.change)
      for (const { syntax, change } of same ? found.slice(0, 1) : found) (changes[id] ??= []).push({ release, ...(inBoth && !same ? { syntax } : {}), ...change })
    }
    for (const syntax of ["UBL", "CII"] as const)
      for (const [id, { message }] of before[syntax]) {
        // Peppol's texts may not be in this repository, so its old rules have no pages.
        if (r.rules.UBL.has(id) || r.rules.CII.has(id) || standard === "Peppol BIS Billing") continue
        const messages = retired[id]?.last === release - 1 ? retired[id].messages : []
        retired[id] = { messages: [...new Set([...messages, message])], last: release - 1 }
      }
  })
  for (const rules of Object.values(all.at(-1)!.rules)) for (const id of rules.keys()) current.add(id)
}
for (const id of current) delete retired[id]

const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => byVersion(a, b)))
const lines = (record: Record<string, unknown>) => Object.entries(sorted(record)).map(([id, value]) => `    ${JSON.stringify(id)}: ${JSON.stringify(value)}`).join(",\n")
// One line per rule, so that a difference in git shows which ones a release changed.
writeFileSync(
  join(import.meta.dirname, "../src/lib/rule-history.json"),
  `{\n  "releases": [\n${releases.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ],\n  "changes": {\n${lines(changes)}\n  },\n  "retired": {\n${lines(retired)}\n  }\n}\n`,
)
console.log(`src/lib/rule-history.json: ${releases.length} releases, ${Object.keys(changes).length} changed rules, ${Object.keys(retired).length} retired`)
