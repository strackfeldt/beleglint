// Gate: the EN 16931 per-rule unit tests (difi vefa testSet format) shipped with the newest
// EN 16931 release, run against that release's Schematron. Expected results come from upstream.
//
//   node --conditions=source src/unit-tests.ts
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseXmlDocument, serializeToWellFormedString, type Element } from "slimdom"
import { parseInput, runSchematron } from "beleglint/effect"
import { CORPUS_DIR } from "./corpus.ts"
import { compiled, loadManifest } from "./compare.ts"

const VEFA = "http://difi.no/xsd/vefa/validator/1.0"
const manifest = loadManifest()
const newestEn = (syntax: string) =>
  manifest.ruleSets.filter((r) => r.id === `en16931-${syntax}` && r.spec === "en16931").sort((a, b) => b.releasedAt.localeCompare(a.releasedAt))[0]!

const suites = [
  { dir: "en16931/test/Invoice-unit-UBL", ruleSet: newestEn("ubl-invoice") },
  { dir: "en16931/test/CreditNote-unit-UBL", ruleSet: newestEn("ubl-creditnote") },
  { dir: "en16931/test/cii", ruleSet: newestEn("cii") },
]

let total = 0
let pass = 0
const failures: string[] = []
for (const { dir, ruleSet } of suites) {
  const schematron = compiled(ruleSet).steps.flatMap((s) => (s.kind === "schematron" ? [s.schema] : []))
  let files: string[]
  try {
    files = readdirSync(join(CORPUS_DIR, dir)).filter((f) => f.endsWith(".xml"))
  } catch {
    continue
  }
  for (const f of files.sort()) {
    const ts = parseXmlDocument(readFileSync(join(CORPUS_DIR, dir, f), "utf8"))
    const root = ts.documentElement!
    if (root.namespaceURI !== VEFA) continue
    const scope = new Set(root.children.filter((c) => c.localName === "assert").flatMap((a) => a.children.filter((s) => s.localName === "scope").map((s) => s.textContent!.trim())))
    for (const test of root.children.filter((c) => c.localName === "test")) {
      const expect = test.children.find((c) => c.localName === "assert")!
      const inv = test.children.find((c) => c.localName !== "assert") as Element
      const parsed = parseInput(serializeToWellFormedString(inv))
      if (!parsed.ok) throw new Error(`${dir}/${f}: ${parsed.error}`)
      const { doc } = parsed.value
      const fired = new Map<string, string>()
      const problems: string[] = []
      for (const s of schematron) {
        const r = runSchematron(s, doc)
        for (const x of r.findings) fired.set(x.id, x.flag)
        problems.push(...r.problems.map((p) => `${p.id}: ${p.error}`))
      }
      const out: string[] = [...problems]
      for (const e of expect.children) {
        const id = e.textContent!.trim()
        if (e.localName === "success" && fired.has(id)) out.push(`expected ${id} to pass, fired ${fired.get(id)}`)
        if (e.localName === "error" && fired.get(id) !== "fatal") out.push(`expected ${id} fatal, got ${fired.get(id) ?? "pass"}`)
        if (e.localName === "warning" && fired.get(id) !== "warning") out.push(`expected ${id} warning, got ${fired.get(id) ?? "pass"}`)
      }
      const listed = new Set(expect.children.map((e) => e.textContent!.trim()))
      for (const [id, flag] of fired) if (scope.has(id) && !listed.has(id)) out.push(`unexpected ${id} ${flag}`)
      total++
      if (out.length === 0) pass++
      else failures.push(`${dir}/${f}: ${out.join("; ")}`)
    }
  }
}
console.log(`EN 16931 unit tests: ${pass}/${total} pass (${suites.map((s) => `${s.ruleSet.id}@${s.ruleSet.version}`).join(", ")})`)
if (failures.length) console.log(failures.join("\n"))
process.exit(failures.length === 0 && total > 0 ? 0 : 1)
