// The API as its description promises it: every answer is compared with /openapi.json.
import { Ajv2020 } from "ajv/dist/2020.js"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type CoreInvoiceInput, createInvoice } from "beleglint/create"
import { readInvoice } from "beleglint/read"
import { card, cash, directDebit, full, randomCoreInvoice, randomInvoice } from "../../../packages/core/test/helpers/invoices.ts"
import { makePdf } from "../../../packages/core/test/helpers/pdf.ts"
import { iccOf, pdfOf } from "../../../packages/core/test/helpers/pdf-cases.ts"
import { errorCodes } from "../src/errors.ts"
import { describe as describeApi } from "../src/openapi.ts"
import { readConfig } from "../src/config.ts"
import { operations } from "../src/operations.ts"
import { cii, fixture, invoice, launch, start, ubl, wrongTotal, type Running } from "./helpers/server.ts"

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
const base64 = (bytes: Uint8Array | string) => Buffer.from(bytes as Uint8Array).toString("base64")
const bytesOf = (text: string) => new Uint8Array(Buffer.from(text, "base64"))
const { attachments, ...rest } = full
/** An invoice with every field there is, as a request has it. */
const complete = { ...rest, attachments: attachments!.map((a) => (a.content ? { ...a, content: base64(a.content) } : a)) }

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

  it("says if there are no rules for the date", async () => {
    const old = await body(await server.validate(ubl, "?date=1999-01-01"))
    expect(old).toMatchObject({ valid: true, ruleSet: { notInForce: { date: "1999-01-01", validFrom: expect.any(String) } } })
    expect((await body(await server.validate(ubl, "?date=2026-12-31"))).ruleSet).not.toHaveProperty("notInForce")
  })

  it("does not ignore a wrong option", async () => {
    for (const query of ["?ruleset=en16931-ubl-invoice", "?date=31.12.2026", "?date=2026-02-30", "?date=0000-01-01", "?date=2026-01-01&date=2026-01-02", "?ruleSet="])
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
    for (const [path, expected] of [["/v1/validate", "the file itself"], ["/v1/read", "the file itself"], ["/v1/create-pdf?language=de", "the file itself"], ["/v1/create", "JSON"], ["/v1/embed", "JSON"]])
      expect(await failed(await server.post(path!, form)), path).toEqual({ code: "unsupported-media-type", message: `Send ${expected} as the request body, not a form.` })
    expect(await failed(await server.post("/v1/validate", ubl, { headers: { "content-encoding": "gzip" } }))).toMatchObject({ code: "unsupported-media-type" })
  })
})

describe("/v1/create", () => {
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
        const plain = { syntax, invoice: { ...randomInvoice(seed, syntax), attachments: undefined } }
        const core = { syntax, profile: "en16931", invoice: { ...randomCoreInvoice(seed, syntax), attachments: undefined } }
        for (const request of [plain, core].map((r) => JSON.parse(JSON.stringify(r)))) expect(described(request), `seed ${seed}: ${JSON.stringify(request)}`).toEqual([])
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
    expect((await failed(await server.post("/v1/create", withPrice("-9007199254740993")))).message).toMatch(/^The number -9007199254740993 has /)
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
    const options = [{ profile: "basic" }, { profile: null }, { zugferd: true }, { zugferd: {} }, { zugferd: { language: "fr" } }, { zugferd: { language: "de", fonts: {} } }]
    for (const option of options) {
      const request = { syntax: "cii", invoice, ...option }
      expect(described(request), JSON.stringify(option)).not.toEqual([])
      expect(await failed(await server.create(request)), JSON.stringify(option)).toMatchObject({ code: "bad-request" })
    }
    const ublInPdf = { syntax: "ubl", zugferd: { language: "de" }, invoice }
    expect(described(ublInPdf)).not.toEqual([])
    expect(await failed(await server.create(ublInPdf))).toMatchObject({ code: "bad-request", message: expect.stringContaining('"syntax": "cii"') })
    for (const text of ["", "{", "[]", "null", '"x"', '{"syntax":"ubl"}', '{"syntax":"pdf","invoice":{}}', '{"syntax":"ubl","invoice":[]}', '{"syntax":"ubl","invoice":{},"validate":false}'])
      expect(await failed(await server.post("/v1/create", text)), text).toMatchObject({ code: "bad-request" })
  })

  it("creates XRechnung with discounts for early payment, but no EXTENDED", async () => {
    const paymentDiscounts = [{ percent: 2, days: 7 }, { percent: "1.5", until: "2026-12-31", baseAmount: "10.00", amount: "0.15" }]
    const request = { syntax: "cii", invoice: { ...invoice, issueDate: "2026-12-22", paymentDiscounts } }
    expect(described(request)).toEqual([])
    const { xml } = await body(await server.create(request))
    expect(xml).toContain("#SKONTO#TAGE=7#PROZENT=2.00#\n#SKONTO#TAGE=9#PROZENT=1.50#BASISBETRAG=10.00#\n<")
    expect((await body(await server.post("/v1/read", xml))).invoice.paymentDiscounts).toEqual([{ percent: "2.00", days: "7" }, { percent: "1.50", days: "9", baseAmount: "10.00" }])
    const both = { ...request, invoice: { ...request.invoice, paymentDiscounts: [{ percent: 2, days: 7, until: "2026-12-31" }] } }
    expect(described(both)).not.toEqual([])
    expect(await failed(await server.create(both))).toMatchObject({ code: "invalid-input", issues: [{ path: ["paymentDiscounts", 0, "days"] }] })
    expect(described({ ...request, profile: "extended" })).not.toEqual([])
    expect(await failed(await server.create({ ...request, profile: "extended" }))).toMatchObject({ code: "bad-request", message: 'profile must be "xrechnung" or "en16931".' })
  })

  it("reads orders and delivery notes of lines from EXTENDED, but creates none", async () => {
    const references = { deliveryNoteReference: { number: "LS-7", issueDate: "2026-12-18" }, lines: [{ ...invoice.lines[0]!, orderReference: { number: "PO-1" }, deliveryNoteReference: { number: "LS-7", lineId: "3" } }] }
    const { xml } = await createInvoice<"extended">({ ...invoice, ...references } as CoreInvoiceInput, { syntax: "cii", profile: "extended" })
    const { invoice: read } = await body(await server.post("/v1/read", xml))
    expect(read).toMatchObject({ deliveryNoteReference: references.deliveryNoteReference, lines: [{ orderReference: { number: "PO-1" }, deliveryNoteReference: { number: "LS-7", lineId: "3" } }] })
    for (const more of [{ deliveryNoteReference: { number: "LS-7" } }, ...["orderReference", "deliveryNoteReference"].map((field) => ({ lines: [{ ...invoice.lines[0]!, [field]: { number: "1" } }] }))])
      for (const profile of ["xrechnung", "en16931"]) expect(described({ syntax: "cii", profile, invoice: { ...invoice, ...more } })).not.toEqual([])
    expect(await failed(await server.create({ syntax: "cii", invoice: { ...invoice, ...references } }))).toMatchObject({
      code: "invalid-input",
      issues: ["deliveryNoteReference", "lines.0.orderReference", "lines.0.deliveryNoteReference"].map((path) => ({ path: path.split(".").map((p) => (p === "0" ? 0 : p)), message: expect.stringContaining("Only ZUGFeRD EXTENDED") })),
    })
  })

  it("asks for less with the profile en16931", async () => {
    const { buyerReference: _, payment: __, ...less } = invoice
    const party = ({ electronicAddress: _, contact: __, ...p }: any) => ({ ...p, address: { country: "DE" } })
    const request = { syntax: "ubl", profile: "en16931", invoice: { ...less, seller: party(invoice.seller), buyer: party(invoice.buyer) } }
    expect(described(request)).toEqual([])
    const { xml, report } = await body(await server.create(request))
    expect(report).toMatchObject({ valid: true, document: { specificationId: "urn:cen.eu:en16931:2017" } })
    expect(xml).toContain("urn:cen.eu:en16931:2017<")
    for (const profile of [undefined, "xrechnung"]) {
      expect(described(JSON.parse(JSON.stringify({ ...request, profile })))).not.toEqual([])
      expect(await failed(await server.create({ ...request, profile }))).toMatchObject({ code: "invalid-input" })
    }
  })

  it("adds a ZUGFeRD PDF that has the same invoice in it", async () => {
    for (const [profile, name] of [["xrechnung", "xrechnung.xml"], ["en16931", "factur-x.xml"]])
      for (const input of [invoice, complete]) {
        const { xml, zugferd } = await body(await server.create({ syntax: "cii", profile, zugferd: { language: "de" }, invoice: input }))
        expect(zugferd).toMatchObject({ pdfa: "PDF/A-3b", problems: [], fileName: name })
        const pdf = bytesOf(zugferd.pdf)
        const report = await body(await server.validate(pdf))
        expect(report).toMatchObject({ valid: true, document: { source: "pdf", attachment: name } })
        const [fromPdf, fromXml] = [await body(await server.post("/v1/read", pdf)), await body(await server.post("/v1/read", xml))]
        expect(fromPdf.invoice).toEqual(fromXml.invoice)
      }
    expect(await body(await server.create({ syntax: "cii", invoice }))).not.toHaveProperty("zugferd")
  })

  it("says which characters the font of the PDF lacks", async () => {
    const request = { syntax: "cii", zugferd: { language: "en" }, invoice: { ...invoice, buyer: { ...invoice.buyer, name: "株式会社" } } }
    expect(await failed(await server.create(request))).toMatchObject({ code: "unusable-input", reason: "characters" })
  })
})

describe("/v1/read", () => {
  const read = (content: BodyInit, query = "") => server.post(`/v1/read${query}`, content)

  it("reads both syntaxes and a PDF", async () => {
    expect(await body(await read(ubl))).toMatchObject({ document: { source: "xml", syntax: "ubl-invoice" } })
    expect(await body(await read(cii))).toMatchObject({ document: { source: "xml", syntax: "cii" } })
    const files = [{ name: "factur-x.xml", bytes: new TextEncoder().encode(cii) }, { name: "times.csv", bytes: new Uint8Array(3) }]
    const fromPdf = await body(await read((await makePdf(files)) as Uint8Array<ArrayBuffer>))
    expect(fromPdf).toMatchObject({ document: { source: "pdf", attachment: "factur-x.xml", otherFiles: ["times.csv"] } })
    expect(fromPdf.invoice).toEqual((await body(await read(cii))).invoice)
  })

  it("gives back what was created, with the files as Base64", async () => {
    for (const syntax of ["ubl", "cii"]) {
      const { xml, totals } = await body(await server.create({ syntax, invoice: complete }))
      const result = await body(await read(xml))
      expect(result.unmapped).toEqual([])
      expect(result.invoice.attachments).toEqual(complete.attachments)
      expect(result.totals).toMatchObject({ due: totals.due, lines: totals.lines })
      // What was read can be sent again.
      const { typeCode: _, ...again } = result.invoice
      expect((await body(await server.create({ syntax, invoice: { ...again, businessProcess: undefined } }))).totals).toEqual(totals)
    }
  })

  it("reads a broken invoice, and lists what has no field", async () => {
    const broken = ubl.replace(/<cbc:IssueDate>[^<]*/, "<cbc:IssueDate>yesterday").replace("<cbc:ID>", "<cbc:Colour>red</cbc:Colour><cbc:ID>")
    const { invoice, unmapped } = await body(await read(broken))
    expect(invoice).not.toHaveProperty("issueDate")
    expect(unmapped).toContainEqual(expect.objectContaining({ value: "yesterday", reason: "unsupported-value" }))
    expect(unmapped).toContainEqual(expect.objectContaining({ value: "red", reason: "no-field" }))
  })

  // Reading and creating in this process: 1,200 requests would only take longer.
  it("describes everything that readInvoice returns", async () => {
    const matches = (value: unknown) => check("/components/schemas/ReadResult", JSON.parse(JSON.stringify(value)))
    const validator = { validate: async () => ({ valid: true, complete: true, findings: [], problems: [] }) } as never
    for (let seed = 0; seed < 300; seed++) {
      // Lets the client notice that the server closes an idle connection. The next test would send its request there.
      await new Promise((r) => setImmediate(r))
      for (const syntax of ["ubl", "cii"] as const) {
        const { xml } = await createInvoice({ ...randomCoreInvoice(seed, syntax), attachments: undefined } as never, { syntax, profile: "en16931", validator })
        // Codes, dates and numbers that createInvoice would not write
        for (const text of [xml, xml.replace(/>(\d+)</g, ">$1x<"), xml.replace(/>[A-Z]{1,3}</g, ">?<")]) expect(matches(await readInvoice(text)), `seed ${seed}`).toEqual([])
      }
    }
  })

  it("refuses what is not an invoice, and options it does not have", async () => {
    for (const content of ["", "hello", "<a/>", "%PDF-1.7 nothing", `<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>`])
      expect(await failed(await read(content)), content).toMatchObject({ code: "not-an-invoice" })
    expect(await failed(await read(ubl, "?ruleSet=x"))).toMatchObject({ code: "bad-request" })
    expect(await failed(await server.post("/v1/read", ubl, { headers: { "content-type": "multipart/form-data; boundary=x" } }))).toMatchObject({ code: "unsupported-media-type" })
  })
})

describe("/v1/create-pdf", () => {
  const createPdf = (content: BodyInit, query = "?language=en") => server.post(`/v1/create-pdf${query}`, content)

  it("draws the invoice in both languages and leaves the file as it is", async () => {
    const pdfs = []
    for (const language of ["de", "en"]) {
      const answer = await body(await createPdf(cii, `?language=${language}`))
      expect(answer).toMatchObject({ pdfa: "PDF/A-3b", profile: "XRECHNUNG", fileName: "xrechnung.xml", problems: [] })
      const pdf = bytesOf(answer.pdf)
      expect((await body(await server.post("/v1/read", pdf))).invoice).toEqual((await body(await server.post("/v1/read", cii))).invoice)
      pdfs.push(answer.pdf)
    }
    expect(pdfs[0]).not.toBe(pdfs[1])
  })

  it("does not guess the language", async () => {
    for (const query of ["", "?language=", "?language=fr", "?language=de&language=en", "?language=de&font=x"]) expect(await failed(await createPdf(cii, query)), query).toMatchObject({ code: "bad-request" })
  })

  it("says why it cannot draw something", async () => {
    for (const content of ["", "hello", ubl, "<a/>", cii.replace(/urn:cen.eu:en16931:2017[^<]*/, "urn:example:unknown")]) expect(await failed(await createPdf(content)), content.slice(0, 50)).toMatchObject({ code: "unusable-input", reason: "xml" })
    expect(await failed(await server.post("/v1/create-pdf?language=de", new Uint8Array(pdfOf("")) as BodyInit))).toEqual({ code: "unusable-input", reason: "xml", message: "The invoice must be given as XML, but this file is a PDF." })
  })
})

describe("/v1/embed", () => {
  const embed = (request: object) => server.post("/v1/embed", JSON.stringify(request))
  const box = "0 0 10 10 re f"
  const pdf = base64(pdfOf(box))
  const cmyk = base64(pdfOf(`1 0 0 0 k ${box}`))

  it("puts the invoice into the PDF", async () => {
    const request = { pdf, xml: cii }
    expect(check("/components/schemas/EmbedRequest", request)).toEqual([])
    const answer = await body(await embed(request))
    expect(answer).toMatchObject({ pdfa: "PDF/A-3b", profile: "XRECHNUNG", problems: [], warnings: [expect.stringContaining("no text")] })
    expect(await body(await server.validate(bytesOf(answer.pdf)))).toMatchObject({ valid: true, document: { source: "pdf" } })
  })

  it("says why a PDF cannot be PDF/A, and returns it only if asked to", async () => {
    expect(await failed(await embed({ pdf: cmyk, xml: cii }))).toMatchObject({ code: "not-pdfa", problems: [{ code: "color" }] })
    const anyway = await body(await embed({ pdf: cmyk, xml: cii, allowNonConformant: true }))
    expect(anyway).not.toHaveProperty("pdfa")
    expect(anyway.problems).toMatchObject([{ code: "color" }])
    expect(await body(await embed({ pdf: cmyk, xml: cii, outputProfile: base64(Buffer.from(iccOf("prtrCMYK"), "latin1")) }))).toMatchObject({ pdfa: "PDF/A-3b", problems: [] })
  })

  it("says why it cannot use a PDF or an invoice", async () => {
    const trailer = (entries: string) => base64(Buffer.from(Buffer.from(pdfOf(box)).toString("latin1").replace("/Root", `${entries} /Root`), "latin1"))
    const encrypted = trailer("/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (x) /P 0 >>")
    const signed = base64(pdfOf(box, "", ["<< /FT /Sig /T (s) /V 6 0 R >>", "<< /Type /Sig /Filter /Adobe.PPKLite /ByteRange [0 1 2 3] /Contents <00> >>"], "/AcroForm << /Fields [5 0 R] /SigFlags 3 >>"))
    for (const [request, reason] of [
      [{ pdf: base64("hello"), xml: cii }, "pdf"],
      [{ pdf: base64("%PDF-1.7 nothing"), xml: cii }, "pdf"],
      [{ pdf: encrypted, xml: cii }, "encrypted"],
      [{ pdf: signed, xml: cii }, "signed"],
      [{ pdf, xml: ubl }, "xml"],
      [{ pdf, xml: "" }, "xml"],
    ] as const)
      expect(await failed(await embed(request)), reason).toMatchObject({ code: "unusable-input", reason })
  })

  it("refuses a body that is not a request", async () => {
    const wrong = [{}, { pdf }, { xml: cii }, { pdf: "", xml: cii }, { pdf: "no base64!", xml: cii }, { pdf: [1], xml: cii }, { pdf, xml: 1 }, { pdf, xml: cii, outputProfile: "eA==" }, { pdf, xml: cii, outputProfile: null }, { pdf, xml: cii, allowNonConformant: "yes" }, { pdf, xml: cii, date: "2026-01-01" }]
    for (const request of wrong) expect(await failed(await embed(request)), JSON.stringify(request).slice(-60)).toMatchObject({ code: "bad-request" })
  })
})

describe("the examples of the description", () => {
  const { paths, components } = openapi
  const examples: Record<string, { value: any }> = components.examples
  const send = async (path: string, name: string, query = "") => {
    const { value } = examples[name]!
    const response = await server.post(path + query, typeof value === "string" ? value : JSON.stringify(value))
    expect(response.status, name).toBe(200)
    return body(response)
  }

  it("fit the schemas they belong to", () => {
    let count = 0
    for (const [path, methods] of Object.entries(paths))
      for (const [method, operation] of Object.entries(methods) as Array<[string, any]>) {
        const contents = Object.entries({ requestBody: operation.requestBody, ...Object.fromEntries(Object.entries(operation.responses).map(([status, r]) => [`responses/${status}`, r])) }) as Array<[string, any]>
        for (const [where, { content } = {} as any] of contents)
          for (const [type, { examples: named = {} }] of Object.entries(content ?? {}) as Array<[string, any]>)
            for (const [name, { $ref }] of Object.entries(named) as Array<[string, any]>) {
              expect($ref).toBe(`#/components/examples/${name}`)
              expect(check(`/paths/${escape(path)}/${method}/${where}/content/${escape(type)}/schema`, examples[name]!.value), `${path} ${name}`).toEqual([])
              count++
            }
      }
    expect(count).toBeGreaterThan(40)
  })

  it("show an error for every code that a path can answer with", () => {
    for (const { post } of Object.values(paths).filter((p) => "post" in p) as any[])
      for (const [status, { description, content }] of Object.entries(post.responses) as Array<[string, any]>)
        if (status !== "200") for (const code of Object.keys(errorCodes)) expect(code in content["application/json"].examples, `${post.operationId} ${code}`).toBe(description.includes(`\`${code}\``))
  })

  it("are what the server answers", async () => {
    // Times and the rules in use differ, and files are shortened.
    const facts = ({ valid, complete, findings, counts, document }: any) => ({ valid, complete, findings, counts, document })
    const files = ({ pdf, ...about }: any) => about
    const { report, invalid, read, created, pdf, embedded } = Object.fromEntries(Object.entries(examples).map(([name, { value }]) => [name, value]))
    expect(facts(await send("/v1/validate", "cii"))).toEqual(facts(report))
    const wrong = examples.cii!.value.replace("<ram:DuePayableAmount>1356.60", "<ram:DuePayableAmount>1356.61")
    expect(facts(await body(await server.validate(wrong)))).toEqual(facts(invalid))
    expect(await send("/v1/read", "cii")).toEqual(read)
    expect((await send("/v1/create", "xrechnung")).totals).toEqual(created.totals)
    const answer = await send("/v1/create", "zugferd")
    expect(answer.xml).toBe(examples.cii!.value)
    expect([answer.totals, answer.issues, facts(answer.report), files(answer.zugferd)]).toEqual([created.totals, created.issues, facts(created.report), files(created.zugferd)])
    expect(files(await send("/v1/create-pdf", "cii", "?language=en"))).toEqual(files(pdf))
    expect(files(await send("/v1/embed", "embed"))).toEqual(files(embedded))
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
    expect(about("422")).toContain("larger than 15 MB")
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
