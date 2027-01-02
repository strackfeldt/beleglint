// Runs the Worker in workerd, Cloudflare's runtime, and compares its answers with openapi.json.
// Uses the built package, so run `pnpm --filter beleglint build` first.
import { Ajv2020 } from "ajv/dist/2020.js"
import { validate, type Report } from "beleglint"
import { createInvoicePdf } from "beleglint/pdf"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { unstable_startWorker } from "wrangler"
import { MAX_BODY, PER_MINUTE, RATE_LIMIT_POLICY, RATE_LIMIT_REACHED } from "../src/limits.ts"

const root = join(import.meta.dirname, "..")
const fixture = (name: string) => readFileSync(join(root, "../../packages/core/test/fixtures", name), "utf8")
const ubl = fixture("en16931.ubl.xml")
const cii = fixture("xrechnung.cii.xml")
const openapi = JSON.parse(readFileSync(join(root, "public/openapi.json"), "utf8"))
const ajv = new Ajv2020({ strict: false, validateFormats: false })
ajv.addSchema(openapi, "api")

const worker = await unstable_startWorker({ config: join(root, "wrangler.jsonc"), dev: { server: { port: 0 }, watch: false, logLevel: "warn" } })
interface Options {
  readonly method?: string
  readonly body?: string | Uint8Array | ReadableStream
  readonly headers?: Record<string, string>
  readonly client?: string
}
let clients = 0
/** Each request comes from another client, unless the test says otherwise. */
const send = async (path: string, { client = `192.0.2.${++clients}`, headers, ...init }: Options = {}) => {
  const response = await worker.fetch(`http://example.com${path}`, { method: "POST", ...init, headers: { ...headers, "cf-connecting-ip": client }, ...(init.body instanceof ReadableStream ? { duplex: "half" } : {}) } as never)
  const text = await response.text()
  const json = text ? JSON.parse(text) : undefined
  const route = openapi.paths[path.split("?")[0]!]?.[(init.method ?? "POST").toLowerCase()]
  if (route) {
    const pointer = ["paths", path.split("?")[0]!, (init.method ?? "POST").toLowerCase(), "responses", String(response.status), "content", "application/json", "schema"].map((part) => part.replaceAll("~", "~0").replaceAll("/", "~1")).join("/")
    const matches = ajv.getSchema(`api#/${pointer}`)
    assert.ok(matches, `openapi.json lacks the status ${response.status} of ${path}`)
    assert.ok(matches(json), `${path}: ${JSON.stringify(matches.errors)}`)
  }
  return { status: response.status, headers: response.headers, json }
}
const refused = async (status: number, code: string, path: string, options?: Options) => {
  const answer = await send(path, options)
  assert.deepEqual([answer.status, answer.json.error.code], [status, code], JSON.stringify(answer.json))
  return answer
}
const withoutTimes = (report: Report) => ({ ...report, durationMs: 0, steps: report.steps.map((step) => ({ ...step, durationMs: 0 })) })

const tests: Record<string, () => Promise<void>> = {
  "the first requests at the same time": async () => {
    for (const { json } of await Promise.all([ubl, cii, ubl, cii].map((body) => send("/v1/validate", { body })))) assert.ok(json.valid && json.complete)
  },
  "the same reports as in Node": async () => {
    const { pdf } = await createInvoicePdf(cii, { language: "de" })
    const wrongTotal = ubl.replace(/(<cbc:PayableAmount[^>]*>)[^<]*/, "$19999.99")
    const wrongSchema = ubl.replace("<cbc:IssueDate>", "<cbc:Nonsense/><cbc:IssueDate>")
    for (const body of [ubl, cii, pdf, wrongTotal, wrongSchema]) {
      const { status, json } = await send("/v1/validate", { body })
      assert.equal(status, 200)
      assert.deepEqual(withoutTimes(json), JSON.parse(JSON.stringify(withoutTimes(await validate(body)))))
    }
  },
  "rule set and date": async () => {
    const { json } = await send("/v1/validate?ruleSet=en16931-ubl-invoice&date=2026-12-01", { body: ubl })
    assert.equal(json.ruleSet.selection, "manual")
    await refused(400, "unknown-rule-set", "/v1/validate?ruleSet=nonsense", { body: ubl })
    await refused(400, "bad-request", "/v1/validate?rules=nonsense", { body: ubl })
    await refused(400, "bad-request", "/v1/validate?date=2026-02-30", { body: ubl })
  },
  "what is not an invoice": async () => {
    await refused(422, "not-an-invoice", "/v1/validate", { body: "not xml" })
    await refused(422, "not-an-invoice", "/v1/validate")
    await refused(415, "unsupported-media-type", "/v1/validate", { body: ubl, headers: { "content-type": "multipart/form-data; boundary=x" } })
    await refused(415, "unsupported-media-type", "/v1/validate", { body: ubl, headers: { "content-encoding": "gzip" } })
  },
  "Peppol: says where it can be checked": async () => {
    const peppol = ubl.replace(/(<cbc:CustomizationID>)[^<]*/, "$1urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0")
    const { json } = await refused(422, "no-matching-rules", "/v1/validate", { body: peppol })
    assert.match(json.error.message, /docs\/server#peppol/)
  },
  "file size": async () => {
    const sized = (size: number) => ubl + " ".repeat(size - Buffer.byteLength(ubl))
    assert.equal((await send("/v1/validate", { body: sized(MAX_BODY) })).json.valid, true)
    await refused(413, "too-large", "/v1/validate", { body: sized(MAX_BODY + 1) })
    await refused(413, "too-large", "/v1/validate", { body: new Blob([sized(MAX_BODY + 1)]).stream() }) // without its length
  },
  "requests per client": async () => {
    const wrong = { body: "x" }
    // Locally, counting starts anew with each minute of the clock.
    const left = 60_000 - (Date.now() % 60_000)
    if (left < 15_000) await new Promise((done) => setTimeout(done, left + 100))
    // The two halves of an IPv6 address: one connection has all addresses with the same first half.
    for (let i = 0; i < PER_MINUTE; i++) await refused(422, "not-an-invoice", "/v1/validate", { ...wrong, client: `2001:db8::${i + 1}` })
    for (const client of ["2001:db8:0:0:1::1", "2001:0db8::1:2:3:4", "2001:db8:0:0:1:2:3:4"]) {
      const { headers } = await refused(429, "rate-limited", "/v1/validate", { ...wrong, client })
      assert.equal(headers.get("retry-after"), "60")
      assert.equal(headers.get("ratelimit"), "per-client;a=0;w=60")
      assert.equal(headers.get("ratelimit-policy"), "per-client;q=30;w=60")
    }
    for (const client of ["2001:db8:0:1::1", "2001:db8::1:2:3:4:5", "2001:db8:1::", "::1"]) await refused(422, "not-an-invoice", "/v1/validate", { ...wrong, client })
    assert.equal((await send("/health", { method: "GET", client: "2001:db8::1" })).status, 200)
  },
  "the limit is in the headers": async () => {
    const answers = [await send("/v1/validate", { body: ubl }), await send("/v1/validate", { body: "not xml" }), await send("/v1/validate", { method: "GET" })]
    assert.deepEqual(answers.map(({ status }) => status), [200, 422, 405])
    for (const { headers } of answers) {
      assert.equal(headers.get("ratelimit-policy"), RATE_LIMIT_POLICY)
      assert.equal(headers.get("ratelimit"), null) // how many are left is not known
      assert.match(headers.get("access-control-expose-headers")!, /ratelimit-policy/)
    }
    assert.equal((await send("/health", { method: "GET" })).headers.get("ratelimit-policy"), null) // not limited
    const { responses } = openapi.paths["/v1/validate"].post
    for (const status of ["200", "400", "413", "415", "422", "429", "500"]) assert.ok(responses[status].headers["RateLimit-Policy"], status)
    assert.equal(openapi.components.headers["RateLimit-Policy"].example, RATE_LIMIT_POLICY)
    assert.equal(responses["429"].headers.RateLimit.example, RATE_LIMIT_REACHED)
  },
  "from another website": async () => {
    const asked = await send("/v1/validate", { method: "OPTIONS", headers: { origin: "https://example.com", "access-control-request-method": "POST" } })
    assert.equal(asked.status, 204)
    assert.match(asked.headers.get("access-control-allow-methods")!, /POST/)
    for (const body of [ubl, "not xml"]) assert.equal((await send("/v1/validate", { body })).headers.get("access-control-allow-origin"), "*")
  },
  "the examples in openapi.json": async () => {
    const { examples } = openapi.components
    assert.deepEqual((await send("/health", { method: "GET" })).json, examples.health.value)
    assert.deepEqual((await send("/v1/validate?date=31.12.2026", { body: ubl })).json, examples["bad-request"].value)
    assert.deepEqual((await send("/v1/validate", { body: " ".repeat(MAX_BODY + 1) })).json, examples["too-large"].value)
  },
  "the other addresses": async () => {
    assert.deepEqual((await send("/openapi.json", { method: "GET" })).json, openapi)
    assert.equal((await send("/health", { method: "GET" })).json.status, "ok")
    assert.equal((await send("/", { method: "GET" })).status, 200)
    await refused(404, "not-found", "/rules/manifest.json", { method: "GET" })
    await refused(404, "not-found", "/v1/create", { body: "{}" })
    assert.equal((await refused(405, "method-not-allowed", "/v1/validate?x", { method: "PUT", body: ubl })).headers.get("allow"), "POST, OPTIONS")
  },
}

let failed = false
for (const [name, test] of Object.entries(tests)) {
  try {
    await test()
    console.log(`ok ${name}`)
  } catch (error) {
    console.error(`FAILED ${name}`, error)
    failed = true
  }
}
await worker.dispose()
process.exit(failed ? 1 : 0)
