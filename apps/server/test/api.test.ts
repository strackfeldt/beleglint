// The API as its description promises it: every answer is compared with /openapi.json.
import { Ajv2020 } from "ajv/dist/2020.js"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { card, cash, directDebit, full, randomInvoice } from "../../../packages/core/test/helpers/invoices.ts"
import { makePdf } from "../../../packages/core/test/helpers/pdf.ts"
import { errorCodes } from "../src/errors.ts"
import { describe as describeApi } from "../src/openapi.ts"
import { readConfig } from "../src/config.ts"
import { operations } from "../src/operations.ts"
import { fixture, invoice, launch, start, ubl, wrongTotal, type Running } from "./helpers/server.ts"

let server: Running
beforeAll(async () => {
  server = await start()
})
afterAll(() => server.stop())

/** In answers, too, a property that is not described is an error here. */
const strict = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(strict)
  if (typeof value !== "object" || value === null) return value
  const copy = Object.fromEntries(Object.entries(value).map(([key, v]) => [key, strict(v)]))
  return "properties" in copy && copy.type === "object" ? { additionalProperties: false, ...copy } : copy
}
/** With the settings of the server that these tests start. */
const openapi = describeApi(readConfig({}))
const ajv = new Ajv2020({ strict: false, validateFormats: false })
ajv.addSchema(strict(openapi) as object, "api")
const check = (pointer: string, value: unknown) => {
  const matches = ajv.getSchema(`api#${pointer}`)
  if (!matches) throw new Error(`the description has no ${pointer}`)
  return matches(value) ? [] : matches.errors
}
const escape = (text: string) => encodeURIComponent(text.replaceAll("~", "~0").replaceAll("/", "~1"))

const seen = new Set<string>()
/** The body, after comparing it with the description of this path and status. */
const body = async (response: Response) => {
  const path = new URL(response.url).pathname
  const method = response.url.includes("/v1/") ? "post" : "get"
  const value = await response.json()
  expect(response.headers.get("content-type")).toBe("application/json")
  expect(response.headers.get("cache-control")).toBe("no-store")
  expect(check(`/paths/${escape(path)}/${method}/responses/${response.status}/content/${escape("application/json")}/schema`, value)).toEqual([])
  if (value.error) {
    seen.add(value.error.code)
    expect(errorCodes[value.error.code as keyof typeof errorCodes]).toBe(response.status)
    const { description } = (openapi.paths as any)[path][method].responses[response.status]
    expect(description).toContain(`\`${value.error.code}\``)
  }
  return value
}
const failed = async (response: Response) => (await body(response)).error

describe("/v1/validate", () => {
  it("accepts a valid invoice", async () => {
    const response = await server.validate(ubl)
    expect(response.status).toBe(200)
    expect(await body(response)).toMatchObject({ valid: true, complete: true, document: { source: "xml", syntax: "ubl-invoice" } })
  })

  it("reports what is wrong with an invalid one, with status 200", async () => {
    const response = await server.validate(wrongTotal)
    expect(response.status).toBe(200)
    const report = await body(response)
    expect(report.valid).toBe(false)
    expect(report.findings).toMatchObject([{ ruleId: "BR-CO-16", severity: "error" }])
  })

  it("says that an invoice with schema errors is not fully checked", async () => {
    expect(await body(await server.validate(ubl.replace("<cbc:ID>", "<cbc:Bogus/><cbc:ID>")))).toMatchObject({ valid: false, complete: false })
  })

  it("says how many findings are missing if there are too many for a report", async () => {
    const report = await body(await server.validate(ubl.replace(/<cac:InvoiceLine>[^]*<\/cac:InvoiceLine>/, "<cac:InvoiceLine/>".repeat(150_000))))
    expect(report.findings.length).toBe(100_000)
    expect(report.omittedFindings).toBe(report.counts.error - 100_000)
  })

  it("reads the XML in a PDF, whatever type the client gives", async () => {
    const pdf = await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(fixture("xrechnung.cii.xml")) }], { compress: true })
    for (const type of ["application/pdf", "application/x-www-form-urlencoded", "text/plain"]) {
      const response = await server.post("/v1/validate", pdf as Uint8Array<ArrayBuffer>, { headers: { "content-type": type } })
      expect(await body(response)).toMatchObject({ valid: true, document: { source: "pdf", attachment: "factur-x.xml" } })
    }
  })

  it("uses the rule set and date asked for", async () => {
    const { ruleSet } = await body(await server.validate(ubl, "?ruleSet=en16931-ubl-invoice@1.3.17&date=2026-12-31"))
    expect(ruleSet).toMatchObject({ id: "en16931-ubl-invoice", version: "1.3.17", selection: "manual" })
  })

  it("does not ignore a wrong option", async () => {
    for (const query of ["?ruleset=en16931-ubl-invoice", "?date=31.12.2026", "?date=2026-02-30", "?date=2026-01-01&date=2026-01-02", "?ruleSet="])
      expect(await failed(await server.validate(ubl, query)), query).toMatchObject({ code: "bad-request" })
    expect(await failed(await server.validate(ubl, "?ruleSet=nonsense"))).toMatchObject({ code: "unknown-rule-set", message: expect.stringContaining("xrechnung-cii@") })
  })

  it("refuses what is not an invoice", async () => {
    for (const content of ["", "hello", "<a", "%PDF-1.7 nothing", new Uint8Array([0, 255, 254, 1]), `<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>`])
      expect(await failed(await server.validate(content)), String(content)).toMatchObject({ code: "not-an-invoice" })
    const unknown = ubl.replace("urn:cen.eu:en16931:2017", "urn:example:unknown")
    expect(await failed(await server.validate(unknown))).toMatchObject({ code: "no-matching-rules", specificationId: "urn:example:unknown" })
  })

  it("explains forms and compression, which it does not take", async () => {
    const form = new FormData()
    form.set("file", new Blob([ubl]), "invoice.xml")
    expect(await failed(await server.validate(form))).toMatchObject({ code: "unsupported-media-type" })
    expect(await failed(await server.post("/v1/validate", ubl, { headers: { "content-encoding": "gzip" } }))).toMatchObject({ code: "unsupported-media-type" })
  })
})

describe("/v1/create", () => {
  const { attachments, ...rest } = full
  const complete = { ...rest, attachments: attachments!.map((a) => (a.content ? { ...a, content: Buffer.from(a.content).toString("base64") } : a)) }
  const described = (request: unknown) => check("/components/schemas/CreateRequest", request)

  it("creates a valid invoice in both syntaxes, with every field there is", async () => {
    for (const input of [invoice, complete])
      for (const syntax of ["ubl", "cii"]) {
        expect(described({ syntax, invoice: input })).toEqual([])
        const response = await server.create({ syntax, invoice: input })
        expect(response.status).toBe(200)
        const { xml, report } = await body(response)
        expect(report.valid).toBe(true)
        expect(await body(await server.validate(xml))).toMatchObject({ valid: true })
        if (input === complete) expect(xml).toContain(complete.attachments[0]!.content)
      }
  })

  it("takes every way to pay and every kind of VAT, reason and note", async () => {
    const [line] = invoice.lines
    const others = [directDebit, card, cash, { ...invoice, payment: { method: "transfer", accountId: "0532013000", furtherAccounts: [{ iban: "DE02120300000000202051" }] } }]
    others.push({ ...invoice, payment: { method: "transfer", code: "30", iban: "DE02120300000000202051", furtherAccounts: [{ accountId: "0532013000" }] } } as never)
    for (const vat of [{ category: "Z" }, { category: "E", exemptionCode: "VATEX-EU-132" }, { category: "L", rate: 7 }, { category: "M", rate: "4" }]) others.push({ ...invoice, lines: [{ ...line, vat }] } as never)
    others.push({ ...invoice, lines: [{ ...line, charges: [{ reasonCode: "FC", amount: "1.00" }] }], notes: ["a", { text: "b" }] } as never)
    others.push({ ...invoice, seller: { ...invoice.seller, identifiers: [] } } as never)
    for (const other of others) {
      const request = { syntax: "ubl", invoice: other }
      expect(described(request), JSON.stringify(other)).toEqual([])
      expect((await body(await server.create(request))).report?.valid, JSON.stringify(other)).toBe(true)
    }
  })

  // The tests of beleglint make sure that createInvoice takes all of these.
  it("describes everything that createInvoice takes", () => {
    for (let seed = 0; seed < 600; seed++)
      for (const syntax of ["ubl", "cii"] as const) {
        const request = JSON.parse(JSON.stringify({ syntax, invoice: { ...randomInvoice(seed, syntax), attachments: undefined } }))
        expect(described(request), `seed ${seed}: ${JSON.stringify(request)}`).toEqual([])
      }
  })

  it("calculates the totals", async () => {
    expect((await body(await server.create({ syntax: "ubl", invoice }))).totals).toMatchObject({ net: "1140.00", vat: "216.60", due: "1356.60" })
  })

  it("never rounds a number while reading it", async () => {
    const withPrice = (price: string) => JSON.stringify({ syntax: "ubl", invoice: { ...invoice, lines: [{ ...invoice.lines[0], quantity: 1, unitPrice: "PRICE" }] } }).replace('"PRICE"', price)
    const due = async (price: string) => (await body(await server.post("/v1/create", withPrice(price)))).totals?.due
    expect(await due('"1.00499999999999999"')).toBe("1.19")
    for (const price of ["1.00499999999999999", "9007199254740993", "1e999", `1.${"0".repeat(200)}`])
      expect(await failed(await server.post("/v1/create", withPrice(price))), price).toMatchObject({ code: "bad-request", message: expect.stringContaining("as a string") })
    for (const [price, expected] of [["95", "113.05"], ["95.00", "113.05"], ["9.5e1", "113.05"], ["0.1", "0.12"], ["0.0", "0.00"], ["1000", "1190.00"]]) expect(await due(price!), price).toBe(expected)
    // createInvoice takes no such small numbers, but says so.
    expect(await failed(await server.post("/v1/create", withPrice("1E-7")))).toMatchObject({ code: "invalid-input", issues: [{ path: ["lines", 0, "unitPrice"] }] })
  })

  it("quotes only the request it answers, with many at once", async () => {
    // Refused ones, whose errors quote the request, between good ones
    const answers = await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        const number = `NR-${1000 + i}-X`
        const change = i % 3 === 0 ? {} : i % 3 === 1 ? { [number]: 1 } : { issueDate: number }
        return [number, await (await server.create({ syntax: "ubl", invoice: { ...invoice, number, ...change } })).text()] as const
      }),
    )
    for (const [number, text] of answers) expect(new Set(text.match(/NR-\d+-X/g))).toEqual(new Set([number]))
  })

  it("names the field that is wrong, as the description does", async () => {
    const [line] = invoice.lines
    const wrong: Array<[object, Array<string | number>]> = [
      [{ lines: [{ ...line, unit: undefined }] }, ["lines", 0, "unit"]],
      [{ colour: "red" }, ["colour"]],
      [{ lines: [] }, ["lines"]],
      [{ lines: [{ ...line, vat: { category: "Z", rate: 0 } }] }, ["lines", 0, "vat", "rate"]],
      [{ payment: { method: "transfer" } }, ["payment", "iban"]],
      [{ payment: { method: "transfer", iban: "DE02120300000000202051", furtherAccounts: [{ accountId: "0532013000" }] } }, ["payment", "furtherAccounts", 0, "accountId"]],
      [{ payment: { method: "transfer", code: "58", accountId: "0532013000" } }, ["payment", "accountId"]],
      [{ payment: { method: "other", code: "54" } }, ["payment", "code"]],
      [{ taxPointDate: "2026-01-31", taxPointEvent: "issue" }, ["taxPointEvent"]],
      [{ lines: [{ ...line, priceDiscount: "1.00" }] }, ["lines", 0, "grossPrice"]],
      [{ seller: { ...invoice.seller, vatId: undefined, taxNumber: "123/456" } }, ["seller", "vatId"]],
      [{ seller: { ...invoice.seller, vatId: undefined, taxNumber: "123/456", identifiers: [] } }, ["seller", "vatId"]],
      [{ payment: { method: "card", cardNumber: "4111111111111111" } }, ["payment", "cardNumber"]],
      [{ lines: [{ ...line, charges: [{ amount: "1.00" }] }] }, ["lines", 0, "charges", 0, "reason"]],
      [{ lines: [{ ...line, vat: { category: "E" } }] }, ["lines", 0, "vat", "exemptionReason"]],
      [{ attachments: [{ id: "A", filename: "a.pdf", content: "QQ==" }] }, ["attachments", 0, "mimeType"]],
    ]
    for (const [change, path] of wrong) {
      const request = JSON.parse(JSON.stringify({ syntax: "ubl", invoice: { ...invoice, ...change } }))
      expect(described(request), String(path)).not.toEqual([])
      expect(await failed(await server.create(request))).toMatchObject({ code: "invalid-input", issues: [{ path, source: "input" }] })
    }
    // Rules a schema cannot express
    const badFile = { ...invoice, attachments: [{ ...complete.attachments[0], content: "no base64!" }] }
    expect(await failed(await server.create({ syntax: "ubl", invoice: badFile }))).toMatchObject({ code: "invalid-input", issues: [{ path: ["attachments", 0, "content"] }] })
    const differs = { ...invoice, expectedTotals: { due: "1356.61" } }
    expect(await failed(await server.create({ syntax: "ubl", invoice: differs }))).toMatchObject({ code: "invalid-input", issues: [{ source: "totals" }] })
  })

  it("returns no invoice that breaks an official rule", async () => {
    const request = { syntax: "ubl", invoice: { ...invoice, lines: [{ ...invoice.lines[0], unit: "Stunden" }], buyer: { ...invoice.buyer, address: { ...invoice.buyer.address, country: "XX" } } } }
    const error = await failed(await server.create(request))
    expect(error).toMatchObject({ code: "rejected" })
    expect(error.issues).toContainEqual(expect.objectContaining({ source: "rule", path: ["buyer", "address", "country"] }))
  })

  it("refuses a body that is not a request", async () => {
    for (const text of ["", "{", "[]", "null", '"x"', '{"syntax":"ubl"}', '{"syntax":"pdf","invoice":{}}', '{"syntax":"ubl","invoice":[]}', '{"syntax":"ubl","invoice":{},"validate":false}'])
      expect(await failed(await server.post("/v1/create", text)), text).toMatchObject({ code: "bad-request" })
  })
})

describe("the rest", () => {
  it("describes itself, with a server path for every operation", async () => {
    const response = await fetch(`${server.url}/openapi.json`)
    expect(await response.json()).toEqual(JSON.parse(JSON.stringify(openapi)))
    expect(Object.keys(openapi.paths).filter((path) => path.startsWith("/v1/"))).toEqual(Object.keys(operations))
    for (const [, name] of JSON.stringify(openapi).matchAll(/"#\/components\/schemas\/([^"]+)"/g)) expect(openapi.components.schemas).toHaveProperty(name!)
  })

  it("names the limits it was started with", () => {
    const { paths, info } = describeApi(readConfig({ BELEGLINT_MAX_BODY_MB: "3", BELEGLINT_TIMEOUT_SECONDS: "7", BELEGLINT_TRANSFER_SECONDS: "9" }))
    const { responses } = paths["/v1/validate"].post
    const about = (status: string) => (responses as Record<string, { description: string }>)[status]!.description
    expect(about("413")).toContain("larger than 3 MB")
    expect(about("422")).toContain("longer than 7 seconds")
    expect(about("408")).toContain("longer than 9 seconds")
    expect(responses).toHaveProperty(["503", "headers", "Retry-After"])
    expect(info.description).toContain("for 7 seconds at most")
  })

  it("answers its health check", async () => {
    const response = await fetch(`${server.url}/health`)
    expect(await body(response)).toMatchObject({ status: "ok" })
    expect((await fetch(`${server.url}/health`, { method: "HEAD" })).status).toBe(200)
  })

  it("answers wrong addresses and methods", async () => {
    for (const path of ["/", "/v1", "/v1/validate/", "/constructor", "//v1/validate"]) {
      const response = await fetch(server.url + path)
      expect(response.status, path).toBe(404)
      const value = await response.json()
      expect(check("/components/schemas/Error", value)).toEqual([])
      seen.add(value.error.code)
    }
    for (const [method, path, allow] of [["GET", "/v1/validate", "POST"], ["POST", "/health", "GET, HEAD"]] as const) {
      const response = await fetch(server.url + path, { method })
      expect([response.status, response.headers.get("allow")]).toEqual([405, allow])
      seen.add((await response.json()).error.code)
    }
  })

  it("explains a wrong setting and does not start", async () => {
    const wrong = launch({ BELEGLINT_PORT: "abc" })
    expect(await wrong.exit).toEqual([1, null])
    expect(wrong.output).toBe('BELEGLINT_PORT must be a whole number from 0 to 65535, not "abc"\n')
    const taken = launch({ BELEGLINT_PORT: new URL(server.url).port })
    expect(await taken.exit).toEqual([1, null])
    expect(taken.output).toContain("already in use")
  })

  it("listens on this computer only", () => expect(new URL(server.url).hostname).toBe("127.0.0.1"))

  // The others belong to limits.test.ts; `internal` cannot be caused from outside.
  it("had every other error in these tests", () => expect(Object.keys(errorCodes).filter((code) => !seen.has(code))).toEqual(["request-timeout", "too-large", "limit-exceeded", "headers-too-large", "internal", "busy"]))
})
