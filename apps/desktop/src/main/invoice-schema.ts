// The input of createInvoice as a schema, so that assistants see its fields. createInvoice checks
// the values and the conditions between them; its messages name the field and the official rule.
// Fields that only XRechnung requires are optional, because the profile en16931 has the same schema.
import { type CoreInvoiceInput, type Line, TRANSFER_CODES } from "beleglint/create"
import { z } from "zod"

const decimal = z.union([z.string(), z.number()]).describe('Exact decimal, preferably a string such as "95.00"')
const date = z.string().describe("YYYY-MM-DD")

/** What only XRechnung requires, for the description of a field. */
const XRECHNUNG = "Required for XRechnung"

/**
 * Requires one of several groups of fields: `oneOf` exactly one, `anyOf` at least one. Written this way and not
 * as a union of objects, because the errors of a union do not say what is wrong.
 */
const needs = <T extends z.ZodObject>(schema: T, kind: "oneOf" | "anyOf", ...groups: ReadonlyArray<ReadonlyArray<string>>): T =>
  schema
    .refine(
      (value) => {
        const has = (key: string) => (value as Record<string, unknown>)[key] !== undefined
        return groups.some((group) => group.every(has)) && (kind === "anyOf" || groups.filter((group) => group.some(has)).length === 1)
      },
      `Needs ${kind === "oneOf" ? "either " : ""}${groups.map((group) => group.join(" with ")).join(" or ")}`,
    )
    .meta(and(schema, { [kind]: groups.map((required) => ({ required, ...(kind === "oneOf" ? { not: { anyOf: groups.filter((g) => g !== required).flat().map((key) => ({ required: [key] })) } } : {}) })) }))

const and = (schema: z.ZodObject, condition: object) => ({ allOf: [...((schema.meta()?.["allOf"] as Array<object> | undefined) ?? []), condition] })

/** A SEPA transfer, which is the default for an IBAN, only has accounts with an IBAN. */
const sepaNeedsIban = <T extends z.ZodObject>(schema: T): T =>
  schema
    .refine((value) => {
      const { code, accountId, furtherAccounts } = value as { code?: string; accountId?: string; furtherAccounts?: ReadonlyArray<{ accountId?: string }> }
      const sepa = code === "58" || (code === undefined && accountId === undefined)
      return !sepa || [value as { accountId?: string }, ...(furtherAccounts ?? [])].every((account) => account.accountId === undefined)
    }, 'A SEPA transfer (code 58, the default for an IBAN) needs an IBAN for every account. Use code "30" for other accounts')
    .meta(
      and(schema, {
        anyOf: [
          { required: ["code"], properties: { code: { not: { const: "58" } } } },
          { required: ["accountId"], not: { required: ["code"] } },
          { required: ["iban"], properties: { furtherAccounts: { items: { required: ["iban"] } } } },
        ],
      }),
    )

/** Whose identifier it is says nothing without the identifier. */
const ownerNeedsId = <T extends z.ZodObject>(schema: T): T =>
  schema
    .refine((value) => value.creditorIdOwner === undefined || value.creditorId !== undefined, { message: "creditorIdOwner needs creditorId", path: ["creditorId"] })
    .meta(and(schema, { anyOf: [{ required: ["creditorId"] }, { not: { required: ["creditorIdOwner"] } }] }))

const build = (draft: boolean) => {
  /** A field an invoice must have. In a draft the user can still fill it in. */
  const must = <T extends z.ZodType>(schema: T) => (draft ? (schema.optional() as unknown as T) : schema)

  const category = <const C extends string>(...values: ReadonlyArray<C>) => z.enum(values)
  const rate = decimal.describe("Percent, e.g. 19")
  const reason = { exemptionReason: z.string().optional(), exemptionCode: z.string().optional().describe("VATEX code") }
  const vat = (
    draft
      ? z.strictObject({ category: category("S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B").optional(), rate: rate.optional(), ...reason })
      : z.discriminatedUnion("category", [
          z.strictObject({ category: category("S", "L", "M", "B"), rate }),
          z.strictObject({ category: z.literal("Z") }),
          needs(z.strictObject({ category: z.literal("E"), ...reason }), "anyOf", ["exemptionReason"], ["exemptionCode"]),
          z.strictObject({ category: category("AE", "K", "G", "O"), ...reason }),
        ])
  ).describe(
    "VAT category: S standard or reduced rate, Z zero rated, E exempt (needs exemptionReason or exemptionCode), AE reverse charge, K intra-community supply, G export outside the EU, O not subject to VAT, L IGIC (Canary Islands), M IPSI (Ceuta and Melilla), B split payment (only within Italy). S, L, M and B need a rate. A tax decision: ask the user if it is not clear.",
  )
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
  const bank = { bic: z.string().optional(), accountName: z.string().optional() }
  const accountNumber = { iban: z.string().optional(), accountId: z.string().optional().describe("Account number, only if there is no IBAN"), ...bank }
  /** Where an account must be given: by its IBAN or by another number. */
  const withAccount = <T extends z.ZodObject>(schema: T) => (draft ? schema : needs(schema, "oneOf", ["iban"], ["accountId"]))
  const withEnd = <T extends z.ZodObject>(schema: T) => (draft ? schema : needs(schema, "oneOf", ["days"], ["until"]))
  const furtherAccounts = z.array(withAccount(z.strictObject(accountNumber))).optional().describe("More accounts of the seller to choose from")
  const contact = z.strictObject({ name: z.string().optional(), phone: z.string().optional(), email: z.string().optional() }).optional()
  const adjustment = <T extends z.ZodRawShape>(more: T) => {
    const schema = z.strictObject({
      reason: z.string().optional(),
      reasonCode: z.string().optional().describe("UNTDID 5189 for allowances, 7161 for charges"),
      amount: decimal.optional().describe("Either this, or percent and baseAmount"),
      percent: decimal.optional(),
      baseAmount: decimal.optional(),
      ...more,
    })
    return draft ? schema : needs(needs(schema, "anyOf", ["reason"], ["reasonCode"]), "oneOf", ["amount"], ["percent", "baseAmount"])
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
    allowances: z.array(adjustment({})).optional(),
    charges: z.array(adjustment({})).optional(),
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
    // The app creates no EXTENDED, and nothing else has a field for these.
  } satisfies Record<Exclude<keyof Line, "orderReference" | "deliveryNoteReference">, z.ZodType>

  const anyPayment = { text: z.string().optional().describe("The payment means in words"), reference: z.string().optional().describe("For the bank statement") }
  const transfer = { method: z.literal("transfer"), code: z.enum(TRANSFER_CODES).optional().describe('"58" SEPA (default for an IBAN), "30" any other, or another UNTDID 4461 code of a transfer'), ...accountNumber, furtherAccounts, ...anyPayment }
  const card = {
    method: z.literal("card"),
    code: z.enum(["48", "54", "55"]).optional().describe('"48" any card (default), "54" credit card, "55" debit card'),
    cardNumber: z.string().regex(/^\d{4,6}$/, "Give only the last 4 to 6 digits of the card number").describe("Only the last 4 to 6 digits, never the full number"),
    cardholder: z.string().optional(),
    ...anyPayment,
  }
  const debit = {
    method: z.literal("sepa-direct-debit"),
    code: z.enum(["49", "59"]).optional().describe('"59" SEPA (default) or "49" any other'),
    mandateId: z.string().optional().describe(XRECHNUNG),
    creditorId: z.string().optional().describe(`${XRECHNUNG}. The creditor identifier of the seller`),
    creditorIdOwner: z.enum(["seller", "payee"]).optional().describe('"payee" if the creditor identifier belongs to the payee. Needs creditorId'),
    debtorIban: z.string().optional().describe(`${XRECHNUNG}. The account of the buyer`),
    ...anyPayment,
  }
  const other = { method: z.literal("other"), code: z.string().describe('UNTDID 4461 code, e.g. "10" for cash'), ...anyPayment }
  const payment = draft
    ? z.strictObject({ ...card, ...debit, ...other, ...transfer, method: z.enum(["transfer", "card", "sepa-direct-debit", "other"]), code: z.string() }).partial()
    : z.discriminatedUnion("method", [sepaNeedsIban(withAccount(z.strictObject(transfer))), z.strictObject(card), ownerNeedsId(z.strictObject(debit)), z.strictObject(other)])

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
    paymentTerms: z.string().optional().describe("Free text. Discounts for early payment belong in paymentDiscounts"),
    paymentDiscounts: z
      .array(withEnd(z.strictObject({
        percent: must(decimal).describe("At most two decimals"),
        days: decimal.optional().describe("Whole days after the issue date. Either this or until"),
        until: date.optional().describe("The last day"),
        baseAmount: decimal.optional().describe("What the percentage applies to, including VAT, only if it is not the amount due"),
        amount: decimal.optional().describe("Only to check the discount against the percentage"),
      })))
      .optional()
      .describe("Discounts for early payment (Skonto). They do not change the amount due"),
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
    payment: payment.optional().describe(XRECHNUNG),
    lines: must(z.array(z.strictObject(line))),
    allowances: z.array(adjustment({ vat: must(vat) })).optional(),
    charges: z.array(adjustment({ vat: must(vat) })).optional(),
    prepaidAmount: decimal.optional().describe("Already paid by the buyer. Not the VAT of category B, which is added to it"),
    roundingAmount: decimal.optional(),
    expectedTotals: z.strictObject({ net: decimal.optional(), vat: decimal.optional(), gross: decimal.optional(), due: decimal.optional() }).optional().describe("Totals of another system. Any difference is an error."),
    attachments: z
      .array(z.strictObject({ id: must(z.string()), description: z.string().optional(), url: z.string().optional() }))
      .optional()
      .describe("Supporting documents by reference or link. Files cannot be embedded with this tool"),
  } satisfies Record<Exclude<keyof CoreInvoiceInput, "deliveryNoteReference">, z.ZodType>)
}

export const invoiceSchema = build(false)
export const draftSchema = build(true)
