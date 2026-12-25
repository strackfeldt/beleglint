// The description of the API, served as /openapi.json. The HTTP server takes its routes from here,
// the types of beleglint keep the schemas complete (`object` below), and the tests compare both with
// real answers.
import type { Report } from "beleglint"
import type { Address, Adjustment, Attachment, Buyer, Contact, CreatedInvoice, Identifier, InvoiceInput, InvoiceIssue, InvoiceTotals, Line, Payment, Period, Seller, Vat } from "beleglint/create"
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
type Fields<T> = { readonly [K in keyof T]-?: object extends Pick<T, K> ? Optional : Required }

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
    counts: must(about(object<Report["counts"]>({ error: must(integer()), warning: must(integer()), information: must(integer()) }), "Number of findings by severity.")),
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

const address = input<Address>({
  line1: may(text()),
  line2: may(text()),
  line3: may(text()),
  postalCode: must(text()),
  city: must(text()),
  subdivision: may(text()),
  country: must({ ...text('ISO 3166-1 alpha-2, for example "DE".'), pattern: "^[A-Z]{2}$" }),
})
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
})
const buyer = input<Buyer>({
  ...party,
  identifier: may(ref("Identifier")),
  contact: may(input<Contact>({ name: may(text()), phone: may(text()), email: may(text()) }, { minProperties: 1 })),
})

type VatOf<C> = Extract<Vat, { category: C }>
const exemption = { exemptionReason: may(text()), exemptionCode: may(text("VATEX code.")) }
const vat: Schema = {
  description: "VAT category and what goes with it. The category is a tax decision; it is never derived.",
  oneOf: [
    input<VatOf<"S">>({ category: must(only("S")), rate: must(about(decimal, "Percent, above 0.")) }, { title: "Standard or reduced rate" }),
    input<VatOf<"Z">>({ category: must(only("Z")) }, { title: "Zero rated" }),
    input<VatOf<"E">>({ ...exemption, category: must(only("E")), exemptionReason: must(text()) }, { title: "Exempt" }),
    input<VatOf<"AE" | "K" | "G" | "O">>({ ...exemption, category: must(oneOf(["AE", "K", "G", "O"])) }, { title: "Reverse charge (AE), intra-community supply (K), export (G), not subject to VAT (O)" }),
  ],
}

type AdjustmentOf<K extends string> = Extract<Adjustment, Record<K, unknown>>
const adjustment = { reason: must(text()), reasonCode: may(text("UNTDID 5189 or 7161.")) }
const fixed = { ...adjustment, amount: must(decimal) }
const percentage = { ...adjustment, percent: must(decimal), baseAmount: must(decimal) }
const ofFixed = { title: "Fixed amount" }
const ofPercentage = { title: "Percentage of a base amount" }
const lineAdjustments = list({ oneOf: [input<AdjustmentOf<"amount">>(fixed, ofFixed), input<AdjustmentOf<"percent">>(percentage, ofPercentage)] })
const withVat = { vat: must(ref("Vat")) }
const documentAdjustments = list({
  oneOf: [input<AdjustmentOf<"amount"> & { vat: Vat }>({ ...fixed, ...withVat }, ofFixed), input<AdjustmentOf<"percent"> & { vat: Vat }>({ ...percentage, ...withVat }, ofPercentage)],
})

type PaymentOf<M> = Extract<Payment, { method: M }>
const payment: Schema = {
  oneOf: [
    input<PaymentOf<"transfer">>(
      { method: must(only("transfer")), code: may(oneOf(["30", "58"], "58 (default) is a SEPA credit transfer, 30 any other.")), iban: must(text()), bic: may(text()), accountName: may(text()), reference: may(text()) },
      { title: "Credit transfer" },
    ),
    input<PaymentOf<"sepa-direct-debit">>(
      { method: must(only("sepa-direct-debit")), mandateId: must(text()), creditorId: must(text()), debtorIban: must(text()), reference: may(text()) },
      { title: "SEPA direct debit" },
    ),
    input<PaymentOf<"other">>({ method: must(only("other")), code: must(text('UNTDID 4461 code, for example "10" for cash.')), text: may(text()), reference: may(text()) }, { title: "Other" }),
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
  priceBaseQuantity: may(about(decimal, "The price is for this many units, default 1 (BT-149).")),
  vat: must(ref("Vat")),
  allowances: may(lineAdjustments),
  charges: may(lineAdjustments),
  period: may(ref("Period")),
  note: may(text()),
  sellerItemId: may(text()),
  buyerItemId: may(text()),
  orderLineId: may(text("Line of the buyer's order (BT-132).")),
})

const invoice = input<InvoiceInput>({
  number: must(text("BT-1")),
  issueDate: must(date("BT-2")),
  typeCode: may(oneOf(["326", "380", "381", "384", "389", "875", "876", "877"], "380 invoice (default), 381 credit note, 384 corrected invoice (BT-3).")),
  currency: may({ ...text('ISO 4217, default "EUR".'), pattern: "^[A-Z]{3}$" }),
  buyerReference: must(text("For German authorities the Leitweg-ID (BT-10).")),
  dueDate: may(date()),
  paymentTerms: may(text()),
  notes: may(list(text())),
  orderReference: may(text()),
  contractReference: may(text()),
  projectReference: may(text()),
  precedingInvoices: may(
    about(list(input<NonNullable<InvoiceInput["precedingInvoices"]>[number]>({ number: must(text()), issueDate: may(date()) })), "The invoices this one corrects or credits. CII holds one at most."),
  ),
  seller: must(ref("Seller")),
  buyer: must(ref("Buyer")),
  delivery: may(input<NonNullable<InvoiceInput["delivery"]>>({ date: may(date()), name: may(text()), address: may(ref("Address")) }, { minProperties: 1 })),
  period: may(ref("Period")),
  payment: must(ref("Payment")),
  lines: must(list(ref("Line"), { minItems: 1 })),
  allowances: may(documentAdjustments),
  charges: may(documentAdjustments),
  prepaidAmount: may(about(decimal, "Already paid, including VAT (BT-113).")),
  roundingAmount: may(about(decimal, "BT-114")),
  attachments: may(
    list(
      input<Attachment>({ id: must(text()), description: may(text()), filename: must(text()), mimeType: must(text()), content: must({ ...text("The file as Base64."), contentEncoding: "base64" }) }),
    ),
  ),
  expectedTotals: may(
    input<NonNullable<InvoiceInput["expectedTotals"]>>(
      { net: may(decimal), vat: may(decimal), gross: may(decimal), due: may(decimal) },
      { description: "Totals of your own system. Any difference, even one cent, rejects the invoice." },
    ),
  ),
})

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
  Line: line,
  Vat: vat,
  VatCategory: oneOf(["S", "Z", "E", "AE", "K", "G", "O"]),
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
