// Smoke run: one or more Schematron files over a directory of invoices; prints findings + XPath problems.
// Usage: node spike/smoke.ts <dir-with-xml> <schematron.sch>...
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, dirname, resolve } from "node:path"
import { parseXmlDocument } from "../src/xml.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { runSchematron } from "../src/schematron/run.ts"

const [dir, ...schPaths] = process.argv.slice(2)
const schemas = schPaths.map((p) => {
  const t = performance.now()
  const s = compileSchematron(readFileSync(p, "utf8"), {
    path: p,
    resolveInclude: (href, from) => {
      const path = resolve(dirname(from), href)
      return { path, content: readFileSync(path, "utf8") }
    },
  })
  console.log(`compiled ${p} in ${(performance.now() - t).toFixed(0)} ms; native fns: ${s.functions.native.join(",")}`)
  return s
})
const files: string[] = []
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f)
    if (statSync(p).isDirectory()) walk(p)
    else if (f.endsWith(".xml")) files.push(p)
  }
}
walk(dir!)
const problems = new Map<string, string>()
const times: number[] = []
for (const f of files.sort()) {
  const doc = parseXmlDocument(readFileSync(f, "utf8"))
  const t = performance.now()
  const ids: string[] = []
  for (const s of schemas) {
    const r = runSchematron(s, doc)
    for (const p of r.problems) problems.set(p.id ?? p.expr, p.error)
    ids.push(...r.findings.map((x) => `${x.id}(${x.flag[0]})`))
  }
  times.push(performance.now() - t)
  console.log(`${f.slice(dir!.length)}: ${ids.join(" ") || "ok"}`)
}
times.sort((a, b) => a - b)
console.log(`files: ${files.length}, median ${times[times.length >> 1]?.toFixed(0)} ms, max ${times.at(-1)?.toFixed(0)} ms`)
console.log("XPath problems:", problems.size)
for (const [k, v] of problems) console.log(" ", k, "→", v)
