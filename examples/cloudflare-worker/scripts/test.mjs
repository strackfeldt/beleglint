// Runs the Worker in workerd (Cloudflare's runtime) through wrangler and checks real invoices.
// Uses the built package, so run `pnpm --filter beleglint build` first.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { deflateSync } from "node:zlib"
import { unstable_startWorker } from "wrangler"
import { limits } from "../../../packages/core/scripts/limits.mjs"

const fixture = (name) => readFileSync(join(import.meta.dirname, "../../../packages/core/test/fixtures", name), "utf8")
const start = (options) => unstable_startWorker({ config: join(import.meta.dirname, "../wrangler.jsonc"), ...options, dev: { server: { port: 0 }, watch: false, logLevel: "warn" } })
let worker = await start({})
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

  // Workers drop unpacked data at the end of a cut-off stream. It must be read in full or be an error.
  const cutOff = (bytes) => {
    const data = deflateSync(fixture("xrechnung.cii.xml")).subarray(0, -bytes)
    return check(Buffer.concat([Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Filespec /F (xrechnung.xml) /EF << /F 2 0 R >> >>\nendobj\n2 0 obj\n<< /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream\nendobj\n")]))
  }
  assert.equal((await cutOff(2)).json.valid, true)
  const { status, json } = await cutOff(1000)
  assert.equal(status, 422)
  assert.match(json.message, /cut off or damaged/)
  console.log("ok cut-off PDF: read in full or 422")

  // One at a time: two of wrangler's servers in one process block each other.
  await worker.dispose()
  worker = await start({ entrypoint: join(import.meta.dirname, "create-worker.ts") })
  const party = { name: "Muster GmbH", address: { postalCode: "10115", city: "Berlin", country: "DE" }, electronicAddress: { scheme: "EM", value: "a@example.com" } }
  const invoice = {
    number: "1",
    issueDate: "2026-12-22",
    buyerReference: "04011000-12345-34",
    seller: { ...party, vatId: "DE123456789", contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" } },
    buyer: party,
    delivery: { date: "2026-12-18" },
    payment: { method: "transfer", iban: "DE02120300000000202051" },
    lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
  }
  const created = await worker.fetch("http://example.com/", { method: "POST", body: JSON.stringify(invoice) })
  assert.deepEqual(await created.json(), { due: "1356.60", valid: [true, true] })
  console.log("ok createInvoice: UBL and CII")

  // Limits, each with a document over it as the first one that a Worker sees.
  for (const [name, [, expected]] of Object.entries(limits)) {
    await worker.dispose()
    worker = await start({ entrypoint: join(import.meta.dirname, "limits-worker.ts") })
    const res = await worker.fetch(`http://example.com/?${new URLSearchParams({ name })}`, { method: "POST", body: fixture("en16931.ubl.xml") })
    assert.equal((await res.text()).slice(0, 1000), expected, name)
  }
  console.log(`ok limits: ${Object.keys(limits).join(", ")}`)
} catch (error) {
  console.error(error)
  failed = true
} finally {
  await worker.dispose()
}
process.exit(failed ? 1 : 0)
