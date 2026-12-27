// Order and delivery note of each line, and the delivery note of the invoice: only ZUGFeRD EXTENDED has fields for them.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { type CoreInvoiceInput, createInvoice, type InvoiceInputError, type Profile } from "../src/create.ts"
import { compareInvoices, readInvoice } from "../src/read.ts"
import { core, peppol, randomExtendedInvoice } from "./helpers/invoices.ts"
import { lost, write } from "./helpers/read.ts"

const line = core.lines[0]!
const invoice: CoreInvoiceInput = {
  ...core,
  delivery: { date: "2026-12-18" },
  deliveryNoteReference: { number: "LS-7", issueDate: "2026-12-18" },
  lines: [
    { ...line, orderLineId: "10", orderReference: { number: "PO-1", issueDate: "2026-12-01" }, deliveryNoteReference: { number: "LS-7", lineId: "3", issueDate: "2026-12-18" } },
    { ...line, orderReference: { number: "PO-2" }, deliveryNoteReference: { number: "LS-7" } },
    { ...line, orderLineId: "30" },
  ],
}
const extended = (input: CoreInvoiceInput) => createInvoice<"extended">(input, { syntax: "cii", profile: "extended" })
const problems = (input: unknown, profile: Profile = "extended", syntax: "ubl" | "cii" = "cii") =>
  createInvoice<"en16931">(input as CoreInvoiceInput, { syntax, validate: false, profile: profile as "en16931" }).then(
    () => [],
    (e: InvoiceInputError) => e.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  )

describe("order and delivery note", () => {
  it("are written where EXTENDED has them, and come back", async () => {
    const { xml, issues, report } = await extended(invoice)
    expect({ rules: report!.ruleSet!.id, valid: report!.valid, issues }).toEqual({ rules: "zugferd-extended", valid: true, issues: [] })
    const flat = xml.replace(/>\s+</g, "><")
    const day = (value: string) => `<ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${value}</qdt:DateTimeString></ram:FormattedIssueDateTime>`
    expect(flat).toContain(`<ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>PO-1</ram:IssuerAssignedID><ram:LineID>10</ram:LineID>${day("20261201")}</ram:BuyerOrderReferencedDocument>`)
    expect(flat).toContain(`</ram:BilledQuantity><ram:DeliveryNoteReferencedDocument><ram:IssuerAssignedID>LS-7</ram:IssuerAssignedID><ram:LineID>3</ram:LineID>${day("20261218")}</ram:DeliveryNoteReferencedDocument></ram:SpecifiedLineTradeDelivery>`)
    expect(flat).toContain(`<ram:DeliveryNoteReferencedDocument><ram:IssuerAssignedID>LS-7</ram:IssuerAssignedID>${day("20261218")}</ram:DeliveryNoteReferencedDocument></ram:ApplicableHeaderTradeDelivery>`)
    const read = await readInvoice(xml)
    expect(read.unmapped).toEqual([])
    expect(read.invoice.deliveryNoteReference).toEqual(invoice.deliveryNoteReference)
    for (const field of ["orderLineId", "orderReference", "deliveryNoteReference"] as const) expect(read.invoice.lines.map((l) => l[field])).toEqual(invoice.lines.map((l) => l[field]))
  })

  it("come back from random invoices", async () => {
    for (let seed = 1; seed <= 200; seed++) {
      const input = randomExtendedInvoice(seed)
      const xml = await write(input, "cii", "extended")
      const read = await readInvoice(xml)
      expect(read.unmapped).toEqual([])
      expect(read.invoice.lines.map((l) => [l.orderReference, l.deliveryNoteReference])).toEqual(input.lines.map((l) => [l.orderReference, l.deliveryNoteReference]))
      expect(await write(read.invoice, "cii", "extended")).toBe(xml)
    }
  })

  it("need the profile extended, each of them", async () => {
    const { deliveryNoteReference, ...rest } = core as CoreInvoiceInput
    for (const more of [{ deliveryNoteReference: { number: "1" } }, { lines: [{ ...line, orderReference: { number: "1" } }] }, { lines: [{ ...line, deliveryNoteReference: { number: "1" } }] }]) {
      expect((await extended({ ...rest, delivery: { date: "2026-12-18" }, ...more })).issues).toEqual([])
      const path = "lines" in more ? `lines.0.${Object.keys(more.lines![0]!).at(-1)}` : "deliveryNoteReference"
      for (const [input, profile, syntax] of [[core, "en16931", "cii"], [core, "en16931", "ubl"], [peppol, "peppol", "ubl"]] as const)
        expect(await problems({ ...input, ...more }, profile, syntax)).toEqual([`${path}: Only ZUGFeRD EXTENDED, the profile "extended", has a field for this.`])
    }
  })

  it("can be in the invoice and on its lines if they are the same", async () => {
    const [one] = invoice.lines
    expect(await problems({ ...invoice, orderReference: "PO-1", lines: [one, { ...line }] })).toEqual([])
    expect(await problems({ ...invoice, orderReference: "PO-9", deliveryNoteReference: { number: "LS-9" }, lines: [one] })).toEqual([
      'lines.0.orderReference.number: The invoice names another order, "PO-9". If the lines have different ones, leave orderReference of the invoice out.',
      'lines.0.deliveryNoteReference.number: The invoice names another delivery note, "LS-9". If the lines have different ones, leave deliveryNoteReference of the invoice out.',
    ])
  })

  it.each<[string, object, string]>([
    ["text", { orderReference: "PO-1" }, 'orderReference: Expected an object, got "PO-1".'],
    ["no number", { orderReference: { issueDate: "2026-12-01" } }, "orderReference.number: Missing number of the order."],
    ["an unknown field", { orderReference: { number: "1", lineId: "2" } }, "orderReference.lineId: Unknown field; it would be missing from the invoice."],
    ["no number of the delivery note", { deliveryNoteReference: { lineId: "1" } }, "deliveryNoteReference.number: Missing number of the delivery note."],
  ])("refuses %s", async (_, more, expected) => expect(await problems({ ...core, lines: [{ ...line, ...more }] })).toEqual([`lines.0.${expected}`]))
})

describe("compareInvoices", () => {
  it("finds each of them if it is missing or different", async () => {
    const before = await readInvoice(await write(invoice, "cii", "extended"))
    const [one, ...others] = invoice.lines
    const changes: ReadonlyArray<readonly [string, Partial<CoreInvoiceInput>]> = [
      ["deliveryNoteReference", { deliveryNoteReference: { number: "LS-7" } }],
      ["lines.0.orderReference", { lines: [{ ...one!, orderReference: { number: "PO-3", issueDate: "2026-12-01" } }, ...others] }],
      ["lines.0.deliveryNoteReference", { lines: [{ ...one!, deliveryNoteReference: { number: "LS-7", lineId: "4", issueDate: "2026-12-18" } }, ...others] }],
    ]
    for (const [path, change] of changes) {
      const differences = compareInvoices(before, await readInvoice(await write({ ...invoice, ...change }, "cii", "extended")))
      expect(differences).toHaveLength(1)
      expect(differences[0]!.path.join(".")).toMatch(new RegExp(`^invoice\\.${path}`))
    }
  })
})

describe("documents of others", () => {
  it("leaves a date or a line without a number in unmapped", async () => {
    const xml = (await write(invoice, "cii", "extended")).replace(/<ram:IssuerAssignedID>(PO-1|LS-7)<\/ram:IssuerAssignedID>/g, "")
    const { invoice: read, unmapped } = await readInvoice(xml)
    expect(read.deliveryNoteReference).toBeUndefined()
    expect(read.lines[0]).toMatchObject({ orderLineId: "10" })
    expect(read.lines[0]).not.toHaveProperty("orderReference")
    expect(read.lines[0]).not.toHaveProperty("deliveryNoteReference")
    expect(unmapped.map((u) => u.value).sort()).toEqual(["20261201", "20261218", "20261218", "3"])
  })

  /** Not in the repository: node packages/rules/scripts/sync.ts --corpus */
  const samples = join(import.meta.dirname, "../../conformance/corpus/zugferd")
  it.skipIf(!existsSync(samples))("reads every one of the official samples, and what is in the invoice and on lines is the same", async () => {
    const count = { lines: 0, notes: 0 }
    for (const name of readdirSync(samples, { recursive: true, encoding: "utf8" }).filter((n) => n.toLowerCase().endsWith(".xml"))) {
      const xml = readFileSync(join(samples, name), "utf8")
      const result = await readInvoice(xml)
      expect(lost(xml, result), name).toEqual([])
      const { orderReference, deliveryNoteReference, lines } = result.invoice
      for (const l of lines) {
        if (l.orderReference) count.lines++
        if (l.deliveryNoteReference) count.notes++
        if (orderReference && l.orderReference) expect(l.orderReference.number, name).toBe(orderReference)
        if (deliveryNoteReference && l.deliveryNoteReference) expect(l.deliveryNoteReference.number, name).toBe(deliveryNoteReference.number)
      }
      expect(result.unmapped.filter((u) => /DeliveryNoteReferencedDocument.*IssuerAssignedID/.test(u.location)), name).toEqual([])
    }
    expect(count.lines).toBeGreaterThan(10)
    expect(count.notes).toBeGreaterThan(10)
  })
})
