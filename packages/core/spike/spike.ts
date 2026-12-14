// Go/no-go spike, now on the real engine: run a Schematron against the upstream per-rule unit tests
// (difi vefa testSet format) and compare with their expected results.
// Usage: node spike/spike.ts <schematron.sch> <unit-test-dir>...
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { parseXmlDocument as parseTestSet, serializeToWellFormedString, type Element } from "slimdom"
import { parseXmlDocument } from "../src/xml.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { runSchematron } from "../src/schematron/run.ts"

const [schPath, ...testDirs] = process.argv.slice(2)
const t00 = performance.now()
const schema = compileSchematron(readFileSync(schPath!, "utf8"), { path: schPath! })
console.log(`compiled in ${(performance.now() - t00).toFixed(0)} ms: ${schema.patterns.reduce((n, p) => n + p.rules.reduce((m, r) => m + r.asserts.length, 0), 0)} asserts`)

const VEFA = "http://difi.no/xsd/vefa/validator/1.0"
let total = 0
let pass = 0
const failures: string[] = []
const problems = new Map<string, string>()
const t0 = performance.now()
for (const dir of testDirs) {
  for (const f of readdirSync(dir).filter((f: string) => f.endsWith(".xml")).sort()) {
    const ts = parseTestSet(readFileSync(join(dir, f), "utf8"))
    const root = ts.documentElement!
    const scope = new Set(root.children.filter((c) => c.localName === "assert").flatMap((a) => a.children.filter((s) => s.localName === "scope").map((s) => s.textContent!.trim())))
    for (const test of root.children.filter((c) => c.localName === "test")) {
      const expect = test.children.find((c) => c.localName === "assert")!
      const inv = test.children.find((c) => c.localName !== "assert") as Element
      const result = runSchematron(schema, parseXmlDocument(serializeToWellFormedString(inv)))
      for (const p of result.problems) problems.set(p.id ?? p.expr, p.error)
      const fired = new Map(result.findings.map((x) => [x.id, x.flag]))
      const out: string[] = []
      for (const e of expect.children) {
        const id = e.textContent!.trim()
        if (e.localName === "success" && fired.has(id)) out.push(`expected ${id} pass, fired ${fired.get(id)}`)
        if (e.localName === "error" && fired.get(id) !== "fatal") out.push(`expected ${id} fatal, got ${fired.get(id) ?? "pass"}`)
        if (e.localName === "warning" && fired.get(id) !== "warning") out.push(`expected ${id} warning, got ${fired.get(id) ?? "pass"}`)
      }
      const listed = new Set(expect.children.map((e) => e.textContent!.trim()))
      for (const [id, flag] of fired) if (scope.has(id) && !listed.has(id)) out.push(`unexpected ${id} ${flag}`)
      total++
      if (out.length === 0) pass++
      else failures.push(`${f}: ${out.join("; ")}`)
    }
  }
}
console.log(`tests: ${total}, pass: ${pass}, fail: ${total - pass} (${((pass / total) * 100).toFixed(1)}%), ${(performance.now() - t0).toFixed(0)} ms`)
if (failures.length) console.log(failures.join("\n"))
console.log("XPath problems:", problems.size)
for (const [k, v] of problems) console.log(" ", k, "→", v)
