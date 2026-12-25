// The description of the API, served as /openapi.json. The HTTP server takes its routes from here,
// the types of beleglint keep the schemas complete (`object` below), and the tests compare both with
// real answers.
import type { Report } from "beleglint"
import { TRANSFER_CODES } from "beleglint/create"
import type {
  Address, Adjustment, Attachment, AttachmentReference, Buyer, Classification, Contact, CoreAddress, CreatedInvoice, Delivery, IbanAccount, IbanTransfer, Identifier, InvoiceInput,
  InvoiceIssue, InvoiceNote, InvoiceTotals, Line, OtherAccount, OtherTransfer, Payee, Payment, Period, Seller, TaxCurrency, TaxRepresentative, Vat,
} from "beleglint/create"
import type { Config } from "./config.ts"
import { errorCodes, type ErrorBody, type ErrorCode } from "./errors.ts"
import { maxHeaderSize } from "node:http"
import manifest from "../package.json" with { type: "json" }

type Schema = Readonly<Record<string, unknown>>
interface Required {
  readonly required: Schema
}
interface Optional {
  readonly optional: Schema
}
type IsNever<T> = [Exclude<T, undefined>] extends [never] ? true : false
/** The fields that can have a value, in any member of a union. */
type Keys<T> = T extends unknown ? { [K in keyof T]-?: IsNever<T[K]> extends true ? never : K }[keyof T] : never
/** Whether each member of a union needs the field. */
type Needs<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? (object extends Pick<T, K> ? false : IsNever<T[K]> extends true ? false : true) : false) : never
type Fields<T> = { readonly [K in Keys<T>]: [Needs<T, K>] extends [true] ? Required : Optional }

const must = (schema: Schema): Required => ({ required: schema })
const may = (schema: Schema): Optional => ({ optional: schema })

/** Does not compile if a field of T is missing, unknown, or optional in only one of the two. */
const object = <T>(fields: Fields<T>, more: Schema = {}): Schema => {
  const entries = Object.entries<Required | Optional>(fields)
  const required = entries.filter(([, f]) => "required" in f).map(([name]) => name)
  return {
    type: "object",
    ...more,
    properties: Object.fromEntries(entries.map(([name, f]) => [name, "required" in f ? f.required : f.optional])),
    ...(required.length ? { required } : {}),
  }
}
/** Of a request: fields the server does not know are an error. */
const input = <T>(fields: Fields<T>, more: Schema = {}) => object<T>(fields, { ...more, additionalProperties: false })

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` })
const list = (items: Schema, more: Schema = {}): Schema => ({ type: "array", items, ...more })
const text = (description?: string): Schema => ({ type: "string", ...(description ? { description } : {}) })
const oneOf = (values: ReadonlyArray<string>, description?: string): Schema => ({ ...text(description), enum: values })
const only = (value: string): Schema => ({ type: "string", const: value })
const date = (description?: string): Schema => ({ ...text(description), format: "date" })
const integer = (description?: string): Schema => ({ type: "integer", minimum: 0, ...(description ? { description } : {}) })
const boolean = (description: string): Schema => ({ type: "boolean", description })
const about = (schema: Schema, description: string): Schema => ({ ...schema, description })
const decimal = ref("Decimal")

const syntaxes = ["ubl-invoice", "ubl-creditnote", "cii"]
const severities = ["error", "warning", "information"]

// ---------------------------------------------------------------------------------------------
// Answers

const report = object<Report>(
  {
    valid: must(boolean("Accept the invoice. It was checked completely and there is no finding with severity `error`.")),
    complete: must(boolean("False if a step was skipped or a rule could not be evaluated. The invoice is then not fully checked, and `valid` is false.")),
    ruleSet: may(
      object<NonNullable<Report["ruleSet"]>>({
        id: must(text()),
        version: must(text()),
        title: must(text()),
        selection: must(oneOf(["auto", "manual"])),
        reason: must(text("Why these rules were used.")),
      }),
    ),
    document: must(
      object<Report["document"]>({
        source: must(oneOf(["xml", "pdf"])),
        attachment: may(text("Name of the XML file in a PDF.")),
        syntax: may(oneOf(syntaxes)),
        specificationId: may(text("Specification identifier (BT-24).")),
        issueDate: may(text("Issue date (BT-2).")),
        profile: may(text("ZUGFeRD / Factur-X profile, if recognised.")),
      }),
    ),
    findings: must(
      list(
        object<Report["findings"][number]>({
          ruleId: must(text("For example `BR-CO-16`, or `XSD` for an error of the XML Schema.")),
          severity: must(oneOf(severities, "Only `error` makes an invoice invalid.")),
          declared: must(oneOf(["fatal", ...severities], "Severity in the rule file, before the rule set changes it.")),
          message: must(text("The official text; German for some XRechnung rules.")),
          location: may(text("XPath of the element, for business rules.")),
          line: may(integer("Line number, for XML Schema errors.")),
          step: must(text("The step that found it.")),
        }),
      ),
    ),
    counts: must(about(object<Report["counts"]>({ error: must(integer()), warning: must(integer()), information: must(integer()) }), "Number of all findings by severity.")),
    omittedFindings: may(integer("How many findings are missing in `findings`, only for a report with more than 100,000 or very long ones. Errors are kept before warnings, and `counts` has all.")),
    steps: must(
      list(
        object<Report["steps"][number]>({
          name: must(text()),
          kind: must(oneOf(["xsd", "schematron"])),
          file: must(text()),
          status: must(oneOf(["passed", "failed", "skipped"])),
          reason: may(text("Why the step was skipped.")),
          durationMs: must({ type: "number" }),
        }),
      ),
    ),
    problems: must(
      about(
        list(
          // `ruleId` may be undefined, which JSON leaves out.
          object<Omit<Report["problems"][number], "ruleId"> & { ruleId?: string }>({ step: must(text()), ruleId: may(text()), expr: must(text()), error: must(text()) }),
        ),
        "Rules that could not be evaluated.",
      ),
    ),
    omittedProblems: may(integer("How many problems are missing in `problems`, if there are more than 10,000.")),
    durationMs: must({ type: "number" }),
  },
  { description: "The result of checking an invoice against the official rules." },
)

const totals = object<InvoiceTotals>(
  {
    lines: must(list(object<InvoiceTotals["lines"][number]>({ id: must(text()), net: must(text()) }))),
    vatBreakdown: must(
      list(
        object<InvoiceTotals["vatBreakdown"][number]>({
          category: must(ref("VatCategory")),
          rate: must(text()),
          taxable: must(text()),
          tax: must(text()),
          exemptionReason: may(text()),
          exemptionCode: may(text()),
        }),
      ),
    ),
    lineTotal: must(text("Sum of the net amounts of the lines.")),
    allowances: must(text()),
    charges: must(text()),
    net: must(text()),
    vat: must(text()),
    gross: must(text()),
    prepaid: must(text()),
    rounding: must(text()),
    due: must(text("Amount due (BT-115).")),
  },
  { description: 'Exact amounts with two decimals, such as "1140.00".' },
)

const issue = object<InvoiceIssue>({
  path: must(list({ type: ["string", "integer"] }, { description: 'The field of `invoice`, for example `["lines", 0, "unit"]`. Empty: the invoice as a whole.' })),
  exact: must(boolean("False if `path` is only the nearest known field.")),
  source: must(oneOf(["input", "totals", "rule"], "`input`: the field is wrong. `totals`: `expectedTotals` differs. `rule`: an official rule.")),
  severity: must(oneOf(severities)),
  ruleId: may(text()),
  message: must(text()),
})

const error = object<ErrorBody>({
  error: must(
    object<ErrorBody["error"]>({
      code: must(text(`Use this in programs. Treat a code you do not know like its status: new ones may be added. At present: ${Object.keys(errorCodes).join(", ")}.`)),
      message: must(text("For people. May quote the request, and may change.")),
      issues: may(list(ref("Issue"), { description: "With `invalid-input` and `rejected`." })),
      specificationId: may(text("With `no-matching-rules`, if known.")),
      profile: may(text("With `no-matching-rules`, if known.")),
    }),
  ),
})

// ---------------------------------------------------------------------------------------------
// The input of /v1/create

/** At least one of these fields. */
const anyOf = (...names: string[]) => ({ anyOf: names.map((name) => ({ required: [name] })) })
const country = { ...text('ISO 3166-1 alpha-2, for example "DE".'), pattern: "^[A-Z]{2}$" }
const currency = { ...text("ISO 4217."), pattern: "^[A-Z]{3}$" }

const addressLines = { line1: may(text()), line2: may(text()), line3: may(text()), subdivision: may(text()), country: must(country) }
const address = input<Address>({ ...addressLines, postalCode: must(text()), city: must(text()) })
const identifier = input<Identifier>({ value: must(text()), scheme: may(text('ISO 6523 code, for example "0088" for a GLN.')) })
const party = {
  name: must(text("Legal name (BT-27, BT-44).")),
  tradingName: may(text()),
  address: must(ref("Address")),
  vatId: may(text('With country prefix, for example "DE123456789" (BT-31, BT-48).')),
  registrationId: may(about(ref("Identifier"), "For example the commercial register number (BT-30, BT-47).")),
  electronicAddress: must(input<Seller["electronicAddress"]>({ scheme: must(text('"EM" for an e-mail address.')), value: must(text()) }, { description: "Where the invoice is sent from or to (BT-34, BT-49)." })),
}
const seller = input<Seller>({
  ...party,
  taxNumber: may(text("Steuernummer (BT-32).")),
  legalInfo: may(text("Further legal information (BT-33).")),
  identifiers: may(list(ref("Identifier"))),
  contact: must(input<Seller["contact"]>({ name: must(text()), phone: must(text()), email: must(text()) })),
}, { anyOf: [{ required: ["vatId"] }, { required: ["registrationId"] }, { required: ["identifiers"], properties: { identifiers: { minItems: 1 } } }] })
const buyer = input<Buyer>({
  ...party,
  identifier: may(ref("Identifier")),
  contact: may(input<Contact>({ name: may(text()), phone: may(text()), email: may(text()) }, { minProperties: 1 })),
})

const invoicedObject = input<Identifier>({ value: must(text()), scheme: may(text("UNTDID 1153 code.")) }, { description: "For example a meter or subscription number." })
const payee = input<Payee>(
  { name: must(text("Must differ from the name of the seller (BT-59).")), identifier: may(ref("Identifier")), registrationId: may(ref("Identifier")) },
  { description: "Who receives the payment, if it is not the seller (BG-10)." },
)
const taxRepresentative = input<TaxRepresentative>(
  { name: must(text()), vatId: must(text("With country prefix (BT-63).")), address: must(input<CoreAddress>({ ...addressLines, postalCode: may(text()), city: may(text()) })) },
  { description: "Who pays the VAT for the seller (BG-11)." },
)

type VatOf<C> = Extract<Vat, { category: C }>
const exemption = { exemptionReason: may(text()), exemptionCode: may(text("VATEX code.")) }
const vat: Schema = {
  description: "VAT category and what goes with it. The category is a tax decision; it is never derived.",
  oneOf: [
    input<VatOf<"S">>({ category: must(only("S")), rate: must(about(decimal, "Percent, above 0.")) }, { title: "Standard or reduced rate" }),
    input<VatOf<"L" | "M" | "B">>({ category: must(oneOf(["L", "M", "B"])), rate: must(about(decimal, "Percent.")) }, { title: "IGIC on the Canary Islands (L), IPSI in Ceuta and Melilla (M), Italian split payment (B)" }),
    input<VatOf<"Z">>({ category: must(only("Z")) }, { title: "Zero rated" }),
    input<VatOf<"E">>({ ...exemption, category: must(only("E")) }, { title: "Exempt", ...anyOf("exemptionReason", "exemptionCode") }),
    input<VatOf<"AE" | "K" | "G" | "O">>({ ...exemption, category: must(oneOf(["AE", "K", "G", "O"])) }, { title: "Reverse charge (AE), intra-community supply (K), export (G), not subject to VAT (O)" }),
  ],
}

type AdjustmentOf<K extends string> = Extract<Adjustment, Record<K, unknown>>
const adjustment = { reason: may(text()), reasonCode: may(text("UNTDID 5189 or 7161.")) }
const fixed = { ...adjustment, amount: must(decimal) }
const percentage = { ...adjustment, percent: must(decimal), baseAmount: must(decimal) }
const needsReason = anyOf("reason", "reasonCode")
const ofFixed = { title: "Fixed amount", ...needsReason }
const ofPercentage = { title: "Percentage of a base amount", ...needsReason }
const lineAdjustments = list({ oneOf: [input<AdjustmentOf<"amount">>(fixed, ofFixed), input<AdjustmentOf<"percent">>(percentage, ofPercentage)] })
const withVat = { vat: must(ref("Vat")) }
const documentAdjustments = list({
  oneOf: [input<AdjustmentOf<"amount"> & { vat: Vat }>({ ...fixed, ...withVat }, ofFixed), input<AdjustmentOf<"percent"> & { vat: Vat }>({ ...percentage, ...withVat }, ofPercentage)],
})

type PaymentOf<M> = Extract<Payment, { method: M }>
const anyPayment = { text: may(text("The payment means in words (BT-82).")), reference: may(text("For the bank statement (BT-83).")) }
const bank = { bic: may(text()), accountName: may(text()) }
const accountId = must(text("Number of an account without an IBAN."))
const ibanAccount = input<IbanAccount>({ iban: must(text()), ...bank })
const moreAccounts = { description: "More accounts to choose from." }
const furtherAccounts = may(list({ oneOf: [ibanAccount, input<OtherAccount>({ accountId, ...bank })] }, moreAccounts))
/** SEPA knows accounts by their IBAN only. */
const otherTransferCodes = TRANSFER_CODES.filter((code) => code !== "58")
const ibanTransfer = { method: must(only("transfer")), iban: must(text()), ...bank, ...anyPayment }
const payment: Schema = {
  oneOf: [
    input<IbanTransfer>({ ...ibanTransfer, code: may(only("58")), furtherAccounts: may(list(ibanAccount, moreAccounts)) }, { title: "SEPA credit transfer" }),
    // Here the code is required, although it is optional in the type: without one, it is a SEPA credit transfer.
    { ...input<IbanTransfer>({ ...ibanTransfer, code: may(oneOf(otherTransferCodes, "30 is any credit transfer.")), furtherAccounts }, { title: "Other credit transfer to an IBAN" }), required: ["method", "code", "iban"] },
    input<OtherTransfer>(
      { method: must(only("transfer")), code: may(oneOf(otherTransferCodes, "Default 30, any credit transfer.")), accountId, ...bank, furtherAccounts, ...anyPayment },
      { title: "Credit transfer to another account" },
    ),
    input<PaymentOf<"card">>(
      {
        method: must(only("card")),
        code: may(oneOf(["48", "54", "55"], "48 (default) is any card, 54 a credit card, 55 a debit card.")),
        cardNumber: must({ ...text("Only the last 4 to 6 digits, never the full number (BT-87)."), pattern: "^[0-9]{4,6}$" }),
        cardholder: may(text()),
        ...anyPayment,
      },
      { title: "Card" },
    ),
    input<PaymentOf<"sepa-direct-debit">>(
      {
        method: must(only("sepa-direct-debit")),
        code: may(oneOf(["49", "59"], "59 (default) is a SEPA direct debit, 49 any other.")),
        mandateId: must(text()),
        creditorId: must(text()),
        creditorIdOwner: may(oneOf(["seller", "payee"], "Whose creditor identifier it is, default `seller`. CII has no place for this.")),
        debtorIban: must(text()),
        ...anyPayment,
      },
      { title: "Direct debit" },
    ),
    input<PaymentOf<"other">>({ method: must(only("other")), code: must({ ...text('UNTDID 4461 code, for example "10" for cash. Transfers, cards and direct debits have their own method.'), not: { enum: ["30", "58", "48", "54", "55", "49", "59"] } }), ...anyPayment }, { title: "Other" }),
  ],
}
const period = input<Period>({ start: may(date()), end: may(date()) }, { minProperties: 1 })

const line = input<Line>({
  id: may(text('Default "1", "2", … (BT-126)')),
  name: must(text()),
  description: may(text()),
  quantity: must(about(decimal, "Negative for a correction (BT-129).")),
  unit: must(text('UN/ECE code, for example "HUR" (hour) or "C62" (piece) (BT-130).')),
  unitPrice: must(about(decimal, "Net price without VAT, not negative (BT-146).")),
  grossPrice: may(about(decimal, "Price before `priceDiscount`. `unitPrice` must be exactly the difference (BT-148).")),
  priceDiscount: may(about(decimal, "Discount on the price; needs `grossPrice` (BT-147).")),
  priceBaseQuantity: may(about(decimal, "The price is for this many units, default 1 (BT-149).")),
  vat: must(ref("Vat")),
  allowances: may(lineAdjustments),
  charges: may(lineAdjustments),
  period: may(ref("Period")),
  note: may(text()),
  sellerItemId: may(text()),
  buyerItemId: may(text()),
  standardItemId: may(input<NonNullable<Line["standardItemId"]>>({ value: must(text()), scheme: must(text('For example "0160" for a GTIN.')) }, { description: "Number from a common scheme (BT-157)." })),
  classifications: may(
    list(input<Classification>({ code: must(text()), list: must(text('UNTDID 7143 code, for example "STI" for CPV or "HS" for the customs tariff.')), listVersion: may(text()) }), { description: "BT-158" }),
  ),
  originCountry: may(country),
  attributes: may(list(input<NonNullable<Line["attributes"]>[number]>({ name: must(text()), value: must(text()) }), { description: "Properties of the item, for example its color (BG-32)." })),
  invoicedObject: may(ref("InvoicedObject")),
  accountingReference: may(text("Where the buyer books the line (BT-133).")),
  orderLineId: may(text("Line of the buyer's order (BT-132).")),
}, { dependentRequired: { priceDiscount: ["grossPrice"] } })

const document = { id: must(text()), description: may(text()), url: may(text("Where the document is (BT-124).")) }
const invoice = input<InvoiceInput>({
  number: must(text("BT-1")),
  issueDate: must(date("BT-2")),
  typeCode: may(oneOf(["326", "380", "381", "384", "389", "875", "876", "877"], "380 invoice (default), 381 credit note, 384 corrected invoice (BT-3).")),
  businessProcess: may(text("Has a default (BT-23).")),
  currency: may(about(currency, 'ISO 4217, default "EUR".')),
  taxCurrency: may(
    input<TaxCurrency>(
      { currency: must(currency), vat: must(about(decimal, "Total VAT in this currency. Never calculated: which exchange rate applies is a tax decision.")) },
      { description: "If VAT is declared in another currency than that of the invoice (BT-6, BT-111)." },
    ),
  ),
  buyerReference: must(text("For German authorities the Leitweg-ID (BT-10).")),
  dueDate: may(date()),
  paymentTerms: may(text()),
  notes: may(list({ anyOf: [text(), input<InvoiceNote>({ text: must(text()), subjectCode: may(text('UNTDID 4451 code, for example "REG" (BT-21).')) })] })),
  orderReference: may(text("Number of the buyer's order (BT-13).")),
  salesOrderReference: may(text("Number the seller gave the order (BT-14).")),
  despatchAdviceReference: may(text("BT-16")),
  receivingAdviceReference: may(text("BT-15")),
  tenderReference: may(text("Tender or lot (BT-17).")),
  invoicedObject: may(ref("InvoicedObject")),
  accountingReference: may(text("Where the buyer books the invoice (BT-19).")),
  taxPointDate: may(date("When the VAT becomes due. Give this or `taxPointEvent` (BT-7).")),
  taxPointEvent: may(oneOf(["issue", "delivery", "payment"], "The event that makes the VAT due, if its date is not known yet (BT-8).")),
  contractReference: may(text()),
  projectReference: may(text()),
  precedingInvoices: may(
    about(list(input<NonNullable<InvoiceInput["precedingInvoices"]>[number]>({ number: must(text()), issueDate: may(date()) })), "The invoices this one corrects or credits. CII holds one at most."),
  ),
  seller: must(ref("Seller")),
  buyer: must(ref("Buyer")),
  payee: may(payee),
  taxRepresentative: may(taxRepresentative),
  delivery: may(input<Delivery>({ date: may(date()), name: may(text()), locationId: may(about(ref("Identifier"), "Where the delivery went, for example a GLN (BT-71).")), address: may(ref("Address")) }, { minProperties: 1 })),
  period: may(ref("Period")),
  payment: must(ref("Payment")),
  lines: must(list(ref("Line"), { minItems: 1 })),
  allowances: may(documentAdjustments),
  charges: may(documentAdjustments),
  prepaidAmount: may(about(decimal, "Already paid, including VAT (BT-113). The VAT of category B is added to it.")),
  roundingAmount: may(about(decimal, "BT-114")),
  attachments: may(
    list({
      oneOf: [
        input<Attachment>({ ...document, filename: must(text()), mimeType: must(text()), content: must({ ...text("The file as Base64."), contentEncoding: "base64" }) }, { title: "File in the invoice" }),
        input<AttachmentReference>(document, { title: "Link or reference only" }),
      ],
    }),
  ),
  expectedTotals: may(
    input<NonNullable<InvoiceInput["expectedTotals"]>>(
      { net: may(decimal), vat: may(decimal), gross: may(decimal), due: may(decimal) },
      { description: "Totals of your own system. Any difference, even one cent, rejects the invoice." },
    ),
  ),
}, { not: { required: ["taxPointDate", "taxPointEvent"] } })

// ---------------------------------------------------------------------------------------------

const schemas = {
  Report: report,
  CreatedInvoice: object<WithAll<CreatedInvoice, "report">>({
    xml: must(text("The invoice. Save it as UTF-8.")),
    totals: must(ref("Totals")),
    issues: must(list(ref("Issue"), { description: "Warnings and information; an invoice with errors is not returned." })),
    report: must(ref("Report")),
  }),
  CreateRequest: input<{ syntax: "ubl" | "cii"; invoice: InvoiceInput }>({ syntax: must(oneOf(["ubl", "cii"])), invoice: must(ref("Invoice")) }),
  Error: error,
  Issue: issue,
  Totals: totals,
  Invoice: invoice,
  Seller: seller,
  Buyer: buyer,
  Address: address,
  Identifier: identifier,
  InvoicedObject: invoicedObject,
  Line: line,
  Vat: vat,
  VatCategory: oneOf(["S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B"]),
  Payment: payment,
  Period: period,
  Decimal: { type: ["string", "number"], description: 'An exact decimal, preferably a string such as "95.00". A number with more digits than a double can hold is refused.' },
}
type WithAll<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: NonNullable<T[P]> }

const content = (schema: Schema) => ({ "application/json": { schema } })
/** The limits as the settings of this server have them. */
type Limits = Pick<Config, "maxBody" | "transferMs" | "headersMs" | "timeoutMs">
const errorsWith = ({ maxBody, transferMs, headersMs, timeoutMs }: Limits) => {
  const more: Partial<Record<ErrorCode, string>> = {
    "request-timeout": `sending the address and headers took longer than ${headersMs / 1000} seconds, or the whole request longer than ${transferMs / 1000} seconds`,
    "too-large": `the body is larger than ${maxBody / 1024 / 1024} MB`,
    "headers-too-large": `the address and headers are larger than ${maxHeaderSize / 1024} KB`,
    "limit-exceeded": `processing takes longer than ${timeoutMs / 1000} seconds or needs too much memory`,
    busy: "try again after `Retry-After` seconds",
  }
  return (...codes: ErrorCode[]) => {
    const byStatus = Map.groupBy([...codes, "bad-request", "request-timeout", "headers-too-large"] as ErrorCode[], (code) => errorCodes[code])
    return Object.fromEntries(
      [...byStatus].map(([status, all]) => [
        String(status),
        {
          description: [...new Set(all)].map((code) => `\`${code}\`${more[code] ? `: ${more[code]}` : ""}`).join(", "),
          ...(status === 503 ? { headers: { "Retry-After": { description: "Seconds", schema: integer() } } } : {}),
          content: content(ref("Error")),
        },
      ]),
    )
  }
}
const limited = ["too-large", "unsupported-media-type", "limit-exceeded", "internal", "busy"] as const
const file = { schema: {} }

/** More connections are closed at once. */
export const maxConnections = 1000

export const describe = (limits: Limits) => {
  const errors = errorsWith(limits)
  return {
    openapi: "3.1.0",
    info: {
      title: "beleglint",
      version: manifest.version,
      description:
        [
          "Check e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules, and create XRechnung invoices. Nothing is stored. New properties may be added to answers; ignore those you do not know.",
          `Every error the server can still answer has the schema \`Error\`, also 404 and 405 for a wrong address or method. The connection is closed without an answer if there are more than ${maxConnections} at once, if an answer is not received within ${limits.transferMs / 1000} seconds, and if a request breaks off or fails after its answer has begun.`,
          `A request waits for its turn for ${limits.timeoutMs / 1000} seconds at most.`,
        ].join("\n\n"),
      license: { name: "MIT", identifier: "MIT" },
    },
    // Relative to the address of this description, wherever the server is.
    servers: [{ url: "." }],
    paths: {
      "/v1/validate": {
        post: {
          operationId: "validate",
          summary: "Check an invoice",
          description: "An invalid invoice is a normal answer with status 200 and `valid: false`.",
          parameters: [
            { name: "ruleSet", in: "query", description: "Use this rule set, `id` or `id@version`, instead of choosing by invoice.", schema: { type: "string", minLength: 1 } },
            { name: "date", in: "query", description: "Use the rules in force on this day. Default: the issue date of the invoice.", schema: date() },
          ],
          requestBody: {
            required: true,
            description: "The file itself: XML, or a ZUGFeRD / Factur-X PDF. The server recognises which by its content, not by its type.",
            content: { "application/xml": file, "application/pdf": file, "application/octet-stream": file },
          },
          responses: {
            "200": { description: "The invoice was checked. See `valid`.", content: content(ref("Report")) },
            ...errors("unknown-rule-set", "not-an-invoice", "no-matching-rules", ...limited),
          },
        },
      },
      "/v1/create": {
        post: {
          operationId: "create",
          summary: "Create an XRechnung invoice",
          description: "Calculates the totals and checks the invoice with the official rules before returning it.",
          requestBody: { required: true, content: content(ref("CreateRequest")) },
          responses: {
            "200": { description: "The invoice was created and is valid.", content: content(ref("CreatedInvoice")) },
            ...errors("invalid-input", "rejected", ...limited),
          },
        },
      },
      "/health": {
        get: {
          operationId: "health",
          summary: "Whether the server can check invoices",
          responses: {
            "200": { description: "It can.", content: content(object<{ status: "ok"; version: string }>({ status: must(only("ok")), version: must(text("Version of the server.")) })) },
            ...errors("busy"),
          },
        },
      },
      "/openapi.json": {
        get: { operationId: "openapi", summary: "This description", responses: { "200": { description: "OpenAPI 3.1", content: content({ type: "object" }) }, ...errors() } },
      },
    },
    components: { schemas },
  }
}
