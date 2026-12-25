// The input of createInvoice as a schema, so that assistants see its fields. createInvoice checks
// the values and the conditions between them; its messages name the field and the official rule.
// Fields that only XRechnung requires are optional, because the profile en16931 has the same schema.
import type { CoreInvoiceInput, Line } from "beleglint/create"
import { z } from "zod"

const decimal = z.union([z.string(), z.number()]).describe('Exact decimal, preferably a string such as "95.00"')
const date = z.string().describe("YYYY-MM-DD")

/** What only XRechnung requires, for the description of a field. */
const XRECHNUNG = "Required for XRechnung"

const build = (draft: boolean) => {
  /** A field an invoice must have. In a draft the user can still fill it in. */
  const must = <T extends z.ZodType>(schema: T) => (draft ? (schema.optional() as unknown as T) : schema)

  const vat = z
    .strictObject({
      category: must(z.enum(["S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B"])).describe(
        "S standard or reduced rate, Z zero rated, E exempt (needs exemptionReason or exemptionCode), AE reverse charge, K intra-community supply, G export outside the EU, O not subject to VAT, L IGIC (Canary Islands), M IPSI (Ceuta and Melilla), B split payment (only within Italy). A tax decision: ask the user if it is not clear.",
      ),
      rate: decimal.optional().describe("Percent, for categories S, L, M and B only, e.g. 19"),
      exemptionReason: z.string().optional(),
      exemptionCode: z.string().optional().describe("VATEX code"),
    })
    .describe("VAT category and rate")
  const address = z.strictObject({
    line1: z.string().optional(),
    line2: z.string().optional(),
    line3: z.string().optional(),
    postalCode: z.string().optional().describe(XRECHNUNG),
    city: z.string().optional().describe(XRECHNUNG),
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
    electronicAddress: z.strictObject({ scheme: must(z.string()), value: must(z.string()) }).optional().describe(`${XRECHNUNG}. Scheme "EM" is an e-mail address`),
  }
  const invoicedObject = z.strictObject({ value: must(z.string()), scheme: z.string().optional().describe("UNTDID 1153 code") }).optional().describe("What is invoiced, e.g. a meter or subscription number")
  const account = { iban: z.string().optional(), accountId: z.string().optional().describe("Account number, only if there is no IBAN"), bic: z.string().optional(), accountName: z.string().optional() }
  const contact = z.strictObject({ name: z.string().optional(), phone: z.string().optional(), email: z.string().optional() }).optional()
  const adjustment = {
    reason: z.string().optional().describe("Give this, reasonCode or both"),
    reasonCode: z.string().optional().describe("UNTDID 5189 for allowances, 7161 for charges"),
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
    grossPrice: decimal.optional().describe("Price before priceDiscount, without VAT. unitPrice must be exactly grossPrice minus priceDiscount"),
    priceDiscount: decimal.optional().describe("Discount on the price; needs grossPrice"),
    priceBaseQuantity: decimal.optional(),
    vat: must(vat),
    allowances: z.array(z.strictObject(adjustment)).optional(),
    charges: z.array(z.strictObject(adjustment)).optional(),
    period: period.optional(),
    note: z.string().optional(),
    sellerItemId: z.string().optional(),
    buyerItemId: z.string().optional(),
    standardItemId: z.strictObject({ value: must(z.string()), scheme: must(z.string()) }).optional().describe('Scheme "0160" is a GTIN'),
    classifications: z
      .array(z.strictObject({ code: must(z.string()), list: must(z.string()).describe('UNTDID 7143 code, e.g. "STI" for CPV, "HS" for the customs tariff'), listVersion: z.string().optional() }))
      .optional(),
    originCountry: z.string().optional().describe("ISO 3166-1 alpha-2"),
    attributes: z.array(z.strictObject({ name: must(z.string()), value: must(z.string()) })).optional().describe("Properties of the item, e.g. its color"),
    orderLineId: z.string().optional(),
    invoicedObject,
    accountingReference: z.string().optional().describe("Where the buyer books the line"),
  } satisfies Record<keyof Line, z.ZodType>

  return z.strictObject({
    number: must(z.string()),
    issueDate: must(date),
    typeCode: z.string().optional().describe("380 invoice (default), 381 credit note, 384 corrected invoice. XRechnung also allows 326, 389, 875, 876 and 877; EN 16931 many more codes of UNTDID 1001"),
    businessProcess: z.string().optional().describe("Only if the recipient asks for it; XRechnung has a default"),
    currency: z.string().optional().describe('ISO 4217, default "EUR"'),
    taxCurrency: z
      .strictObject({ currency: must(z.string()).describe("ISO 4217, not the currency of the invoice"), vat: must(decimal).describe("Total VAT in this currency. Ask the user: it depends on the exchange rate") })
      .optional()
      .describe("Only if VAT is declared in another currency than that of the invoice"),
    buyerReference: z.string().optional().describe(`${XRECHNUNG}; for German authorities the Leitweg-ID`),
    dueDate: date.optional(),
    paymentTerms: z.string().optional(),
    // The form of the app shows notes as text.
    notes: z.array(draft ? z.string() : z.union([z.string(), z.strictObject({ text: z.string(), subjectCode: z.string().optional().describe("UNTDID 4451 code") })])).optional(),
    orderReference: z.string().optional().describe("The buyer's order number"),
    salesOrderReference: z.string().optional().describe("The seller's order number"),
    despatchAdviceReference: z.string().optional(),
    receivingAdviceReference: z.string().optional(),
    tenderReference: z.string().optional().describe("Tender or lot"),
    contractReference: z.string().optional(),
    projectReference: z.string().optional(),
    invoicedObject,
    accountingReference: z.string().optional().describe("Where the buyer books the invoice"),
    taxPointDate: date.optional().describe("When the VAT becomes due, only if it is not the usual date. Either this or taxPointEvent"),
    taxPointEvent: z.enum(["issue", "delivery", "payment"]).optional().describe("The event that makes the VAT due, if its date is not known yet"),
    precedingInvoices: z.array(z.strictObject({ number: must(z.string()), issueDate: date.optional() })).optional(),
    seller: must(
      z.strictObject({
        ...party,
        taxNumber: z.string().optional().describe("Steuernummer"),
        legalInfo: z.string().optional(),
        identifiers: z.array(identifier).optional(),
        contact: contact.describe(`${XRECHNUNG}, with all three fields`),
      }),
    ),
    buyer: must(
      z.strictObject({
        ...party,
        identifier: identifier.optional(),
        contact,
      }),
    ),
    payee: z
      .strictObject({ name: must(z.string()), identifier: identifier.optional(), registrationId: identifier.optional().describe("Commercial register number") })
      .optional()
      .describe("Who receives the payment, only if it is not the seller, e.g. a factoring company"),
    taxRepresentative: z
      .strictObject({ name: must(z.string()), vatId: must(z.string()), address: must(address) })
      .optional()
      .describe("Tax representative of the seller"),
    delivery: z.strictObject({ date: date.optional(), name: z.string().optional(), locationId: identifier.optional(), address: address.optional() }).optional(),
    period: period.optional(),
    payment: z
      .strictObject({
        method: must(z.enum(["transfer", "card", "sepa-direct-debit", "other"])),
        code: z.string().optional().describe('transfer: "58" SEPA (default for an IBAN), "30" any other; card: "48" any (default), "54" credit or "55" debit card; other: UNTDID 4461 code, e.g. "10" for cash'),
        iban: account.iban.describe("transfer"),
        accountId: account.accountId.describe("transfer: account number, only if there is no IBAN"),
        bic: account.bic.describe("transfer"),
        accountName: account.accountName.describe("transfer"),
        furtherAccounts: z.array(z.strictObject(account)).optional().describe("transfer: more accounts of the seller to choose from"),
        cardNumber: z.string().regex(/^\d{4,6}$/, "Give only the last 4 to 6 digits of the card number").optional().describe("card: only the last 4 to 6 digits, never the full number"),
        cardholder: z.string().optional().describe("card"),
        mandateId: z.string().optional().describe("sepa-direct-debit"),
        creditorId: z.string().optional().describe("sepa-direct-debit"),
        debtorIban: z.string().optional().describe("sepa-direct-debit"),
        text: z.string().optional().describe("The payment means in words"),
        reference: z.string().optional().describe("For the bank statement"),
      })
      .optional()
      .describe(XRECHNUNG),
    lines: must(z.array(z.strictObject(line))),
    allowances: z.array(z.strictObject({ ...adjustment, vat: must(vat) })).optional(),
    charges: z.array(z.strictObject({ ...adjustment, vat: must(vat) })).optional(),
    prepaidAmount: decimal.optional().describe("Already paid by the buyer. Not the VAT of category B, which is added to it"),
    roundingAmount: decimal.optional(),
    expectedTotals: z.strictObject({ net: decimal.optional(), vat: decimal.optional(), gross: decimal.optional(), due: decimal.optional() }).optional().describe("Totals of another system. Any difference is an error."),
    attachments: z
      .array(z.strictObject({ id: must(z.string()), description: z.string().optional(), url: z.string().optional() }))
      .optional()
      .describe("Supporting documents by reference or link. Files cannot be embedded with this tool"),
  } satisfies Record<keyof CoreInvoiceInput, z.ZodType>)
}

export const invoiceSchema = build(false)
export const draftSchema = build(true)
