// Gate: the EN 16931 per-rule unit tests (difi vefa testSet format) shipped with the newest
// EN 16931 release, run against that release's Schematron. Expected results come from upstream.
//
//   node --conditions=source src/unit-tests.ts
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { CORPUS_DIR } from "./corpus.ts"
import { compiled, loadManifest } from "./compare.ts"
import { failuresOf, testCases } from "./test-sets.ts"

const manifest = loadManifest()
const newestEn = (syntax: string) =>
  manifest.ruleSets.filter((r) => r.id === `en16931-${syntax}` && r.spec === "en16931").sort((a, b) => b.releasedAt.localeCompare(a.releasedAt))[0]!

const suites = [
  { dir: "en16931/test/Invoice-unit-UBL", ruleSet: newestEn("ubl-invoice") },
  { dir: "en16931/test/CreditNote-unit-UBL", ruleSet: newestEn("ubl-creditnote") },
  { dir: "en16931/test/cii", ruleSet: newestEn("cii") },
]

let total = 0
const failures: string[] = []
for (const { dir, ruleSet } of suites) {
  const schematron = compiled(ruleSet).steps.flatMap((s) => (s.kind === "schematron" ? [s.schema] : []))
  const files = readdirSync(join(CORPUS_DIR, dir)).filter((f) => f.endsWith(".xml"))
  if (!files.length) throw new Error(`There are no tests in ${dir}`)
  for (const f of files.sort())
    for (const test of testCases(readFileSync(join(CORPUS_DIR, dir, f), "utf8"))) {
      total++
      const wrong = failuresOf(test, schematron)
      if (wrong.length) failures.push(`${dir}/${f}: ${wrong.join("; ")}`)
    }
}
console.log(`EN 16931 unit tests: ${total - failures.length}/${total} pass (${suites.map((s) => `${s.ruleSet.id}@${s.ruleSet.version}`).join(", ")})`)
if (failures.length) console.log(failures.join("\n"))
process.exit(failures.length === 0 && total > 0 ? 0 : 1)
