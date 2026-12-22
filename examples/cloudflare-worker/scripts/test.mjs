// Runs the Worker in workerd (Cloudflare's runtime) through wrangler and checks real invoices.
// Uses the built package, so run `pnpm --filter beleglint build` first.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { unstable_startWorker } from "wrangler"

const fixture = (name) => readFileSync(join(import.meta.dirname, "../../../packages/core/test/fixtures", name), "utf8")
const worker = await unstable_startWorker({ config: join(import.meta.dirname, "../wrangler.jsonc"), dev: { server: { port: 0 }, watch: false, logLevel: "warn" } })
const check = async (body) => {
  const res = await worker.fetch("http://example.com/", { method: "POST", body })
  const text = await res.text()
  try {
    return { status: res.status, json: JSON.parse(text) }
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 1000)}`)
  }
}

let failed = false
try {
  for (const [file, ruleSet] of [["xrechnung.cii.xml", "xrechnung-cii"], ["en16931.ubl.xml", "en16931-ubl-invoice"]]) {
    const { status, json } = await check(fixture(file))
    assert.equal(status, 200)
    assert.equal(json.ruleSet.id, ruleSet)
    assert.ok(json.valid && json.complete, `${file}: ${JSON.stringify(json.findings.concat(json.problems)).slice(0, 500)}`)
    console.log(`ok ${file}: valid (${json.ruleSet.id}@${json.ruleSet.version})`)
  }
  const wrongTotal = await check(fixture("en16931.ubl.xml").replace(/(<cbc:PayableAmount[^>]*>)[^<]*/, "$19999.99"))
  assert.deepEqual(wrongTotal.json.findings.filter((f) => f.severity === "error").map((f) => f.ruleId), ["BR-CO-16"])
  console.log("ok wrong total: BR-CO-16")
  const brokenSchema = await check(fixture("en16931.ubl.xml").replace("<cbc:IssueDate>", "<cbc:Nonsense/><cbc:IssueDate>"))
  assert.ok(brokenSchema.json.findings.some((f) => f.ruleId === "XSD"))
  console.log("ok schema error: XSD")
  assert.equal((await check("not xml")).status, 422)
  console.log("ok unreadable input: 422")
} catch (error) {
  console.error(error)
  failed = true
} finally {
  await worker.dispose()
}
process.exit(failed ? 1 : 0)
