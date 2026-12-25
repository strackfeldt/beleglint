// Checks what the site shows against the validator itself: the demo invoices and every rule fix.
// Also checks that the German version is complete.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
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

// The server of the Node guide answers as the guide says.
for (const file of ["node.mdx", "node.de.mdx"]) {
  const example = /```js title="server\.mjs"\n([^`]*)```/.exec(readFileSync(join(docs, file), "utf8"))?.[1]
  assert.ok(example && example.includes('server.listen(3000, "127.0.0.1")'), `no example in ${file}`)
  const code = example.replace('server.listen(3000, "127.0.0.1")', 'server.listen(0, "127.0.0.1", () => console.log(server.address().port))') // any free port
  const server = spawn(process.execPath, ["--conditions=source", "--input-type=module", "-e", code], { cwd: join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "inherit"] })
  try {
    const [port] = await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => assert.fail(`the server in ${file} stopped`))])
    const post = (body: string) => fetch(`http://127.0.0.1:${Number(port)}`, { method: "POST", body })
    const answer = await post(sample("broken.xml"))
    assert.equal(answer.status, 200)
    const report = (await answer.json()) as typeof broken.report
    assert.equal(report.valid, false)
    assert.deepEqual(report.findings.map((f) => f.ruleId), broken.report.findings.map((f) => f.ruleId))
    assert.equal((await post("not an invoice")).status, 422)
  } finally {
    server.kill()
  }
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
