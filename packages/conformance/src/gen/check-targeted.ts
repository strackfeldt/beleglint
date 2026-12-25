// Which reach gaps (reach-baseline.json) do these invoices close? Runs our engine the way KoSIT
// would (latest configuration, scenario auto-selection) and reports, per file: the scenario, XSD
// validity, whether Schematron ran, engine problems, and the baseline gaps it closes.
//
//   node --conditions=source src/gen/check-targeted.ts <file.xml | dir>... [--remaining]
//
// --remaining also lists the baseline gaps that none of the given files close.
// A gap closes only if Schematron ran (XSD-valid document): KoSIT skips Schematron otherwise.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { kositConfigs, loadManifest, runOurs } from "../compare.ts"

const HERE = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const paths = args.filter((a) => !a.startsWith("--"))
const files = paths.flatMap(function expand(p: string): string[] {
  return statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => expand(join(p, f))) : p.endsWith(".xml") ? [p] : []
})

const manifest = loadManifest()
const config = kositConfigs(manifest)[0]!
const baseline = JSON.parse(readFileSync(join(HERE, "../../reach-baseline.json"), "utf8")) as { neverFailed: string[]; neverHeld: string[] }
const neverFailed = new Set(baseline.neverFailed)
const neverHeld = new Set(baseline.neverHeld)
const closed = new Set<string>()

for (const f of files) {
  const coverage = new Map<string, { pass: number; fail: number }>()
  const r = runOurs(new Uint8Array(readFileSync(f)), config, manifest, { coverage })
  const mine: string[] = []
  for (const [k, c] of coverage) {
    if (c.fail > 0 && neverFailed.has(k)) mine.push(`${k} (failed)`), closed.add(`${k}|fail`)
    if (c.pass > 0 && neverHeld.has(k)) mine.push(`${k} (held)`), closed.add(`${k}|held`)
  }
  const errors = [...new Set(r.schematron.flatMap((s) => [...(s?.keys() ?? [])]))].filter((e) => e.endsWith("|error")).map((e) => e.split("|")[0])
  console.log(`${f}`)
  console.log(`  scenario=${r.scenario ?? "none"} xsdValid=${r.xsdValid} schematronRan=${r.schematron.some(Boolean)} accept=${r.accept}`)
  if (r.problems.length) console.log(`  ENGINE PROBLEMS: ${r.problems.join("; ")}`)
  if (errors.length) console.log(`  errors: ${errors.join(", ")}`)
  console.log(`  closes ${mine.length} gaps: ${mine.sort().join(", ") || "-"}`)
}

const total = neverFailed.size + neverHeld.size
console.log(`\nclosed ${closed.size}/${total} baseline gaps`)
if (args.includes("--remaining")) {
  console.log(`never failed, still open: ${[...neverFailed].filter((k) => !closed.has(`${k}|fail`)).join(", ")}`)
  console.log(`never held, still open: ${[...neverHeld].filter((k) => !closed.has(`${k}|held`)).join(", ")}`)
}
