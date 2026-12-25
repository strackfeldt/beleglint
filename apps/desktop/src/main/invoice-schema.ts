// The input of createInvoice as a schema, so that assistants see its fields. createInvoice checks
// the values and the conditions between them; its messages name the field and the official rule.
import type { InvoiceInput, Line } from "beleglint/create"
import { z } from "zod"

const decimal = z.union([z.string(), z.number()]).describe('Exact decimal, preferably a string such as "95.00"')
const date = z.string().describe("YYYY-MM-DD")

const build = (draft: boolean) => {
  /** A field an invoice must have. In a draft the user can still fill it in. */
  const must = <T extends z.ZodType>(schema: T) => (draft ? (schema.optional() as unknown as T) : schema)

  const vat = z
    .strictObject({
      category: must(z.enum(["S", "Z", "E", "AE", "K", "G", "O"])).describe(
        "S standard or reduced rate, Z zero rated, E exempt (needs exemptionReason), AE reverse charge, K intra-community supply, G export outside the EU, O not subject to VAT. A tax decision: ask the user if it is not clear.",
      ),
      rate: decimal.optional().describe("Percent, for category S only, e.g. 19"),
      exemptionReason: z.string().optional(),
      exemptionCode: z.string().optional().describe("VATEX code"),
    })
    .describe("VAT category and rate")
  const address = z.strictObject({
    line1: z.string().optional(),
    line2: z.string().optional(),
    line3: z.string().optional(),
    postalCode: must(z.string()),
    city: must(z.string()),
    subdivision: z.string().optional(),
    country: must(z.string()).describe('ISO 3166-1 alpha-2, e.g. "DE"'),
  })
  const identifier = z.strictObject({ value: must(z.string()), scheme: z.string().optional().describe("ISO 6523 code") })
  const party = {
    name: must(z.string()),
    tradingName: z.string().optional(),
    address: must(address),
    vatId: z.string().optional().describe('With country prefix, e.g. "DE123456789"'),
    registrationId: identifier.optional().describe("Commercial register number"),
    electronicAddress: must(z.strictObject({ scheme: must(z.string()), value: must(z.string()) })).describe('Scheme "EM" is an e-mail address'),
  }
  const contact = { name: must(z.string()), phone: must(z.string()), email: must(z.string()) }
  const adjustment = {
    reason: must(z.string()),
    reasonCode: z.string().optional(),
    amount: decimal.optional().describe("Either this, or percent and baseAmount"),
    percent: decimal.optional(),
    baseAmount: decimal.optional(),
  }
  const period = z.strictObject({ start: date.optional(), end: date.optional() })
  const line = {
    id: z.string().optional(),
    name: must(z.string()),
    description: z.string().optional(),
    quantity: must(decimal).describe("Negative for a correction"),
    unit: must(z.string()).describe('UN/ECE code: "C62" piece, "HUR" hour, "DAY" day, "MON" month, "KGM" kilogram, "LS" lump sum'),
    unitPrice: must(decimal).describe("Net price without VAT, not negative"),
    priceBaseQuantity: decimal.optional(),
    vat: must(vat),
    allowances: z.array(z.strictObject(adjustment)).optional(),
    charges: z.array(z.strictObject(adjustment)).optional(),
    period: period.optional(),
    note: z.string().optional(),
    sellerItemId: z.string().optional(),
    buyerItemId: z.string().optional(),
    orderLineId: z.string().optional(),
  } satisfies Record<keyof Line, z.ZodType>

  return z.strictObject({
    number: must(z.string()),
    issueDate: must(date),
    typeCode: z.enum(["326", "380", "381", "384", "389", "875", "876", "877"]).optional().describe("380 invoice (default), 381 credit note, 384 corrected invoice"),
    currency: z.string().optional().describe('ISO 4217, default "EUR"'),
    buyerReference: must(z.string()).describe("For German authorities the Leitweg-ID"),
    dueDate: date.optional(),
    paymentTerms: z.string().optional(),
    notes: z.array(z.string()).optional(),
    orderReference: z.string().optional(),
    contractReference: z.string().optional(),
    projectReference: z.string().optional(),
    precedingInvoices: z.array(z.strictObject({ number: must(z.string()), issueDate: date.optional() })).optional(),
    seller: must(
      z.strictObject({
        ...party,
        taxNumber: z.string().optional().describe("Steuernummer"),
        legalInfo: z.string().optional(),
        identifiers: z.array(identifier).optional(),
        contact: must(z.strictObject(contact)),
      }),
    ),
    buyer: must(
      z.strictObject({
        ...party,
        identifier: identifier.optional(),
        contact: z.strictObject({ name: z.string().optional(), phone: z.string().optional(), email: z.string().optional() }).optional(),
      }),
    ),
    delivery: z.strictObject({ date: date.optional(), name: z.string().optional(), address: address.optional() }).optional(),
    period: period.optional(),
    payment: must(
      z.strictObject({
        method: must(z.enum(["transfer", "sepa-direct-debit", "other"])),
        code: z.string().optional().describe('transfer: "58" SEPA (default) or "30"; other: UNTDID 4461 code, e.g. "10" for cash'),
        iban: z.string().optional().describe("transfer"),
        bic: z.string().optional().describe("transfer"),
        accountName: z.string().optional().describe("transfer"),
        mandateId: z.string().optional().describe("sepa-direct-debit"),
        creditorId: z.string().optional().describe("sepa-direct-debit"),
        debtorIban: z.string().optional().describe("sepa-direct-debit"),
        text: z.string().optional().describe("other"),
        reference: z.string().optional(),
      }),
    ),
    lines: must(z.array(z.strictObject(line))),
    allowances: z.array(z.strictObject({ ...adjustment, vat: must(vat) })).optional(),
    charges: z.array(z.strictObject({ ...adjustment, vat: must(vat) })).optional(),
    prepaidAmount: decimal.optional(),
    roundingAmount: decimal.optional(),
    expectedTotals: z.strictObject({ net: decimal.optional(), vat: decimal.optional(), gross: decimal.optional(), due: decimal.optional() }).optional().describe("Totals of another system. Any difference is an error."),
    // Attachments are left out: their bytes do not fit into a tool call.
  } satisfies Record<Exclude<keyof InvoiceInput, "attachments">, z.ZodType>)
}

export const invoiceSchema = build(false)
export const draftSchema = build(true)
