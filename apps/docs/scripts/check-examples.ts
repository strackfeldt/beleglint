// Checks what the site shows against the validator itself: the demo invoices and every rule fix.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createValidator } from "beleglint"
import { ruleFixes } from "../src/lib/rule-fixes.ts"

const sample = (name: string) => readFileSync(join(import.meta.dirname, "../public/samples", name), "utf8")
const validator = createValidator()
const ids = async (xml: string) => {
  const report = await validator.validate(xml)
  return { report, ids: report.findings.filter((f) => f.severity !== "information").map((f) => f.ruleId) }
}

const valid = sample("valid.xml")
const good = await ids(valid)
assert.deepEqual(good.ids, [], "valid.xml has findings")
assert.ok(good.report.valid && good.report.complete)
const broken = await ids(sample("broken.xml"))
assert.ok(broken.report.complete && !broken.report.valid)
console.log("broken.xml:", broken.ids.join(", "))

for (const [id, { wrong, right }] of Object.entries(ruleFixes)) {
  assert.equal(valid.split(right).length, 2, `${id}: "right" must occur exactly once in valid.xml`)
  const found = await ids(valid.replace(right, () => wrong))
  assert.ok(found.ids.includes(id), `${id} is not reported, but: ${found.ids.join(", ")}`)
  console.log(`${id}: ok (${found.ids.join(", ")})`)
}
await validator.dispose()
