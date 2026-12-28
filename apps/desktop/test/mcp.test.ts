// The MCP server as a client sees it, with the real engine.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { request, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { calculateTotals, type CoreInvoiceInput, type InvoiceInput } from "beleglint/create"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { card, cash, core, directDebit, full, minimal, randomCoreInvoice, randomInvoice } from "../../../packages/core/test/helpers/invoices.ts"
import { draftSchema, invoiceSchema } from "../src/main/invoice-schema.ts"
import { startMcp } from "../src/main/mcp-http.ts"
import { preview } from "../src/main/preview.ts"
import { work } from "../src/main/work.ts"
import type { Draft } from "../src/shared/types.ts"

const TOKEN = "test-token"
const invoice = {
  number: "RE-1",
  issueDate: "2026-12-22",
  buyerReference: "04011000-12345-34",
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" },
    electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
    contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
  },
  buyer: { name: "Beispiel AG", address: { postalCode: "20095", city: "Hamburg", country: "DE" }, electronicAddress: { scheme: "EM", value: "einkauf@example.com" } },
  delivery: { date: "2026-12-18" },
  payment: { method: "transfer", iban: "DE02120300000000202051" },
  lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
} satisfies InvoiceInput

let dir: string
let http: Server
let url: URL
let client: Client
const drafts: Draft[] = []
const calls: Array<[string, boolean]> = []

const call = async (name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args })
  const [content] = result.content as Array<{ text: string }>
  return { isError: result.isError === true, text: content!.text }
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "beleglint-"))
  http = await startMcp({ version: "0", engine: work, openDraft: (d) => drafts.push(d), onCall: (tool, ok) => calls.push([tool, ok]) }, 0, TOKEN)
  url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`)
  client = new Client({ name: "test", version: "0" })
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }))
})
afterAll(async () => {
  await client.close()
  http.closeAllConnections()
  http.close()
  await rm(dir, { recursive: true })
})

describe("access", () => {
  const status = (headers: Record<string, string>) =>
    new Promise<number>((resolve, reject) => {
      const req = request(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers } }, (res) => (res.resume(), resolve(res.statusCode!)))
      req.on("error", reject)
      req.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }))
    })
  const Authorization = `Bearer ${TOKEN}`
  it("needs the token", async () => {
    expect(await status({ Authorization })).toBe(200)
    expect(await status({})).toBe(401)
    expect(await status({ Authorization: "Bearer wrong" })).toBe(401)
  })
  it("turns away web pages", async () => {
    expect(await status({ Authorization, Origin: "https://example.com" })).toBe(403)
    expect(await status({ Authorization, Host: "example.com" })).toBe(403)
  })
})

describe("tools", () => {
  it("lists them with their fields", async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(["check_invoice", "create_invoice", "create_pdf", "open_draft"])
    expect(JSON.stringify(tools[1]!.inputSchema)).toContain("unitPrice")
  })

  it("creates an invoice in a new file and checks it", async () => {
    const saveTo = join(dir, "RE-1.xml")
    const created = await call("create_invoice", { invoice, saveTo })
    expect(created.isError, created.text).toBe(false)
    expect(JSON.parse(created.text)).toMatchObject({ savedTo: saveTo, totals: { due: "1356.60" } })
    expect(JSON.parse((await call("check_invoice", { path: saveTo })).text)).toMatchObject({ valid: true, complete: true })

    const before = await readFile(saveTo, "utf8")
    const again = await call("create_invoice", { invoice: { ...invoice, number: "RE-2" }, saveTo })
    expect(again.isError).toBe(true)
    expect(await readFile(saveTo, "utf8")).toBe(before)
  })

  it("reports the findings of an invalid invoice", async () => {
    const { xml } = JSON.parse((await call("create_invoice", { invoice })).text) as { xml: string }
    const report = JSON.parse((await call("check_invoice", { xml: xml.replaceAll("1356.60", "1356.61") })).text)
    expect(report.valid).toBe(false)
    expect(report.findings.map((f: { ruleId: string }) => f.ruleId)).toContain("BR-CO-15")
  })

  it("explains a wrong date, and says if there are no rules for one", async () => {
    const { xml } = JSON.parse((await call("create_invoice", { invoice })).text) as { xml: string }
    for (const date of ["31.12.2026", ""]) {
      const wrong = await call("check_invoice", { xml, date })
      expect(wrong.isError).toBe(true)
      expect(wrong.text).toContain("YYYY-MM-DD")
    }
    const old = await call("check_invoice", { xml, date: "1999-01-01" })
    expect(old.isError).toBe(false)
    expect(JSON.parse(old.text)).toMatchObject({ valid: true, rulesNotInForce: { date: "1999-01-01", validFrom: "2024-02-01" } })
    expect(JSON.parse((await call("check_invoice", { xml })).text)).not.toHaveProperty("rulesNotInForce")
  })

  it("names the wrong field", async () => {
    const result = await call("create_invoice", { invoice: { ...invoice, lines: [{ ...invoice.lines[0], quantity: "many" }] } })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.text).issues[0].path).toEqual(["lines", 0, "quantity"])
  })

  it("creates a plain EN 16931 invoice, which needs less", async () => {
    const { buyerReference, payment, seller, buyer, ...rest } = invoice
    const less = { ...rest, typeCode: "71", seller: { name: seller.name, vatId: seller.vatId, address: { country: "DE" } }, buyer: { name: buyer.name, address: { country: "DE" } } }
    const created = await call("create_invoice", { invoice: less, profile: "en16931", syntax: "cii" })
    expect(created.isError, created.text).toBe(false)
    expect(JSON.parse((await call("check_invoice", { xml: JSON.parse(created.text).xml })).text)).toMatchObject({ valid: true, ruleSet: expect.stringMatching(/^en16931-cii@/) })

    const rejected = await call("create_invoice", { invoice: less })
    expect(rejected.isError).toBe(true)
    const paths = JSON.parse(rejected.text).issues.map((i: { path: string[] }) => i.path.join("."))
    expect(paths).toEqual(expect.arrayContaining(["typeCode", "buyerReference", "payment", "seller.contact", "seller.electronicAddress", "seller.address.city"]))
  })

  it("creates XRechnung with a discount for early payment, but no EXTENDED", async () => {
    const discounted = { ...invoice, issueDate: "2026-12-22", paymentDiscounts: [{ percent: 2, until: "2027-01-01" }] }
    expect(JSON.parse((await call("create_invoice", { invoice: discounted })).text).xml).toContain("#SKONTO#TAGE=10#PROZENT=2.00#\n<")
    expect(await call("create_invoice", { invoice: discounted, profile: "extended", syntax: "cii" })).toMatchObject({ isError: true, text: expect.stringContaining("profile") })
  })

  it("names the fields that only EXTENDED has", async () => {
    const references = { deliveryNoteReference: { number: "LS-7" }, lines: [{ ...invoice.lines[0]!, orderReference: { number: "PO-1" } }] }
    const { isError, text } = await call("create_invoice", { invoice: { ...invoice, ...references } })
    expect(isError).toBe(true)
    for (const field of ["deliveryNoteReference", "orderReference"]) expect(text).toContain(field)
  })

  it("takes every field but the content of files", async () => {
    const { attachments, ...rest } = full
    const links = attachments!.map(({ id, description, url }) => ({ id, ...(description ? { description } : {}), ...(url ? { url } : {}) }))
    const created = await call("create_invoice", { invoice: { ...rest, attachments: links } })
    expect(created.isError, created.text).toBe(false)
  })

  it("reads invoices only", async () => {
    const secret = join(dir, "secret.txt")
    await writeFile(secret, "secret")
    for (const path of [secret, "relative.xml", join(dir, "missing.xml")]) expect((await call("check_invoice", { path })).isError).toBe(true)
    expect((await call("create_invoice", { invoice, saveTo: join(dir, "run.sh") })).isError).toBe(true)
    expect((await call("check_invoice", {})).isError).toBe(true)
  })

  it("hands over an incomplete draft, but no unknown fields", async () => {
    const draft = { number: "RE-3", buyer: { name: "Beispiel AG" }, lines: [{ name: "Beratung", vat: {} }] }
    expect((await call("open_draft", { invoice: draft })).isError).toBe(false)
    expect(drafts).toEqual([draft])
    expect((await call("open_draft", { invoice: { nummer: "RE-3" } })).isError).toBe(true)
    expect(drafts).toHaveLength(1)
  })

  it("turns away a full card number without repeating it", async () => {
    const before = drafts.length
    const payment = { method: "card", cardNumber: "4111111111111111" }
    for (const tool of ["open_draft", "create_invoice"]) {
      const result = await call(tool, { invoice: { ...invoice, payment } })
      expect(result.isError).toBe(true)
      expect(result.text).not.toContain("4111")
    }
    expect(drafts).toHaveLength(before)
  })

  it("logs the calls", () => expect(calls).toContainEqual(["open_draft", true]))
})

describe("schema", () => {
  const withoutFiles = ({ attachments: _, ...rest }: CoreInvoiceInput) => rest
  it("accepts what createInvoice accepts", () => {
    const random = Array.from({ length: 200 }, (_, seed) => [randomInvoice(seed, "ubl"), randomInvoice(seed, "cii"), randomCoreInvoice(seed)]).flat()
    for (const input of [minimal, full, card, cash, directDebit, core, ...random])
      for (const schema of [invoiceSchema, draftSchema]) {
        const notes = schema === draftSchema ? { notes: [] } : {}
        expect(schema.safeParse({ ...withoutFiles(input), ...notes }).error).toBeUndefined()
      }
  })
  it("allows the same transfers as createInvoice", async () => {
    const further = [undefined, [{ iban: "DE02120300000000202051" }], [{ accountId: "1" }]]
    const validator = new AjvJsonSchemaValidator().getValidator((await client.listTools()).tools.find((t) => t.name === "create_invoice")!.inputSchema as never)
    const { attachments: _, ...plain } = invoice as CoreInvoiceInput
    for (const code of [undefined, ...Array.from({ length: 100 }, (_, i) => String(i)), "ZZZ"])
      for (const account of [{ iban: "DE02120300000000202051" }, { accountId: "1" }])
        for (const furtherAccounts of further) {
          const input = { ...plain, payment: { method: "transfer", ...(code ? { code } : {}), ...account, ...(furtherAccounts ? { furtherAccounts } : {}) } }
          let accepted = true
          try {
            calculateTotals(input as InvoiceInput)
          } catch {
            accepted = false
          }
          expect([invoiceSchema.safeParse(input).success, validator({ invoice: input }).valid], JSON.stringify(input.payment)).toEqual([accepted, accepted])
        }
  })
  const line = invoice.lines[0]!
  it.each<[string, object]>([
    ["a card without its number", { payment: { method: "card" } }],
    ["two kinds of account", { payment: { method: "transfer", iban: "DE90", accountId: "001" } }],
    ["a transfer without an account", { payment: { method: "transfer" } }],
    ["a further account without a number", { payment: { method: "transfer", iban: "DE90", furtherAccounts: [{ bic: "x" }] } }],
    ["the code of cash for a transfer", { payment: { method: "transfer", code: "10", iban: "DE90" } }],
    ["a SEPA transfer without an IBAN", { payment: { method: "transfer", code: "58", accountId: "001" } }],
    ["a SEPA transfer with a further account without an IBAN", { payment: { method: "transfer", iban: "DE90", furtherAccounts: [{ accountId: "001" }] } }],
    ["the owner of a missing creditor identifier", { payment: { method: "sepa-direct-debit", mandateId: "M", creditorIdOwner: "payee" } }],
    ["a rate for Z", { lines: [{ ...line, vat: { category: "Z", rate: 0 } }] }],
    ["B without a rate", { lines: [{ ...line, vat: { category: "B" } }] }],
    ["E without a reason", { lines: [{ ...line, vat: { category: "E" } }] }],
    ["a discount without an end", { paymentDiscounts: [{ percent: 2 }] }],
    ["a discount with two ends", { paymentDiscounts: [{ percent: 2, days: 7, until: "2026-12-31" }] }],
    ["a charge without a reason", { charges: [{ amount: 10, vat: line.vat }] }],
    ["an amount and only a percentage", { charges: [{ reason: "x", amount: 10, percent: 5, vat: line.vat }] }],
    ["an amount and only a base amount", { charges: [{ reason: "x", amount: 10, baseAmount: 5, vat: line.vat }] }],
    ["a percentage without its base amount", { charges: [{ reason: "x", percent: 5, vat: line.vat }] }],
    ["an amount and a percentage", { lines: [{ ...line, charges: [{ reason: "x", amount: 10, percent: 5, baseAmount: 5 }] }] }],
  ])("rejects %s in an invoice, but not in a draft", async (_, change) => {
    // What the client sees must say the same as the check here.
    const { tools } = await client.listTools()
    const published = (name: string) => new AjvJsonSchemaValidator().getValidator(tools.find((t) => t.name === name)!.inputSchema as never)
    const create = published("create_invoice")
    expect(create({ invoice }).valid).toBe(true)
    expect(create({ invoice: { ...invoice, ...change } }).valid).toBe(false)
    expect(invoiceSchema.safeParse({ ...invoice, ...change }).success).toBe(false)
    expect(draftSchema.safeParse({ ...invoice, ...change }).success).toBe(true)
  })
})

describe("preview", () => {
  it("adds up the complete lines of an incomplete invoice", () => {
    const { lines, totals } = preview({ lines: [{ quantity: "2", unitPrice: "10.00", vat: { category: "S", rate: "19" } }, { name: "x" }] })
    expect(lines).toEqual(["20.00", null])
    expect(totals).toMatchObject({ net: "20.00", vat: "3.80", due: "23.80" })
  })
  it.each(["Z", "E", "AE", "K", "G", "O"])("works with VAT category %s", (category) => {
    expect(preview({ lines: [{ quantity: "1", unitPrice: "5", vat: { category } }] }).totals?.due).toBe("5.00")
  })
  it.each([["L", "5.50"], ["M", "5.50"], ["B", "5.00"]])("works with VAT category %s, which has a rate", (category, due) => {
    expect(preview({ lines: [{ quantity: "1", unitPrice: "5", vat: { category, rate: "10" } }] }).totals?.due).toBe(due)
  })
  it("needs no exemption reasons, and none that agree", () => {
    const line = (vat: object) => ({ quantity: "1", unitPrice: "5", vat: { category: "E", ...vat } })
    const lines = [line({ exemptionCode: "VATEX-EU-132" }), line({ exemptionReason: "x" }), line({ exemptionReason: "y" }), line({})]
    expect(preview({ lines, charges: [{ reason: "x", amount: "1", vat: { category: "E" } }] }).totals?.due).toBe("21.00")
  })
  it("counts split payment of an allowance", () => {
    const vat = { category: "B", rate: "22" }
    expect(preview({ lines: [{ quantity: "1", unitPrice: "5", vat: { category: "Z" } }], charges: [{ reason: "x", amount: "1", vat }] }).totals).toMatchObject({ gross: "6.22", due: "6.00" })
  })
  it("ignores fields without an influence on the amounts, however incomplete", () => {
    expect(preview({ lines: [{ quantity: "1", unitPrice: "5", vat: { category: "Z" }, period: {}, classifications: [{}], originCountry: "C" }] }).totals?.due).toBe("5.00")
  })
  it("gives the totals of the invoice itself", async () => {
    const created = await work.create(invoice, "cii")
    expect(created.status).toBe("created")
    expect(preview(invoice).totals).toMatchObject({ net: "1140.00", vat: "216.60", due: "1356.60" })
  })
  it("survives anything", () => {
    for (const draft of [{}, { lines: "x" }, { lines: [null, 1, []] }]) expect(preview(draft as Draft).totals).toBeNull()
  })
})
