// Checks what the site shows against the validator itself: the demo invoices and every rule fix.
// Also checks that the German version is complete.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createValidator } from "beleglint"
import { ruleFixes } from "../src/lib/rule-fixes.ts"
import { ruleTitles } from "../src/lib/rule-titles.ts"
import { ruleTitles as germanTitles } from "../src/lib/rule-titles.de.ts"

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

// The example of the guide on creating invoices prints what its comment says.
const docs = join(import.meta.dirname, "../content/docs")
for (const file of ["create.mdx", "create.de.mdx"]) {
  const example = /```js title="create\.mjs"\n([^`]*)```/.exec(readFileSync(join(docs, file), "utf8"))?.[1]
  assert.ok(example, `no example in ${file}`)
  const output = execFileSync(process.execPath, ["--conditions=source", "--input-type=module", "-e", example], { cwd: join(import.meta.dirname, ".."), encoding: "utf8" })
  assert.equal(output.trim(), /console\.log\(.*\/\/ (.+)/.exec(example)?.[1])
  console.log(`${file}: ok`)
}

// Every page and rule title exists in both languages, and German pages link to German ones.
assert.deepEqual(Object.keys(germanTitles).sort(), Object.keys(ruleTitles).sort(), "the rule titles differ between the languages")
const pages = readdirSync(docs).filter((file) => file.endsWith(".mdx"))
const german = pages.filter((file) => file.endsWith(".de.mdx"))
assert.deepEqual(german.map((file) => file.replace(".de.mdx", ".mdx")).sort(), pages.filter((file) => !german.includes(file)).sort(), "a page is missing in one language")
for (const file of german) assert.deepEqual(readFileSync(join(docs, file), "utf8").match(/\]\(\/(docs|rules)\b[^)]*\)/g) ?? [], [], `${file} links to English pages`)
console.log(`${german.length} German pages: ok`)
await validator.dispose()
