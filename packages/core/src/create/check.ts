// Input checks: everything that would make the XML impossible to write, silently wrong, or rejected
// by a rule whose finding would not say which field to change. The official rules check the rest.
import { exact, normalise, parseDecimal } from "./decimal.ts"
import type { Address, Adjustment, Attachment, Buyer, Contact, Identifier, InvoiceInput, InvoiceIssue, Line, Payment, Period, Seller, Vat } from "./types.ts"

export type Path = ReadonlyArray<string | number>

/** Collects input issues. */
export class Issues {
  readonly list: InvoiceIssue[] = []
  add(path: Path, message: string, ruleId?: string, source: "input" | "totals" = "input") {
    this.list.push({ path, exact: true, source, severity: "error", ...(ruleId ? { ruleId } : {}), message })
  }
}

// ---------------------------------------------------------------------------------------------
// Shape: types, required fields, unknown fields

type Check = (value: unknown, path: Path, issues: Issues) => void
interface Field {
  readonly check: Check
  /** What to call the field when it is missing; undefined: optional. */
  readonly missing?: string
  readonly ruleId?: string
}

const optional = (check: Check): Field => ({ check })
const required = (missing: string, check: Check, ruleId?: string): Field => ({ check, missing, ...(ruleId ? { ruleId } : {}) })

const show = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "an array" : typeof value === "object" ? (value instanceof Date ? "a Date" : "an object") : JSON.stringify(value) ?? String(value))

/** Every key of a union's members. */
type Keys<T> = T extends unknown ? keyof T : never

/** `fields` must name every field of T, so a field added to the types cannot be forgotten here. */
const object =
  <T>(fields: Record<Keys<T> & string, Field>, nonEmpty?: { readonly message: string; readonly ruleId?: string }): Check =>
  (value, path, issues) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return issues.add(path, `Expected an object, got ${show(value)}.`)
    const record = value as Record<string, unknown>
    const known: Record<string, Field> = fields
    const present = Object.keys(record).filter((key) => record[key] !== undefined)
    for (const key of present) if (!Object.hasOwn(known, key)) issues.add([...path, key], "Unknown field; it would be missing from the invoice.")
    for (const [key, field] of Object.entries(known)) {
      if (record[key] !== undefined) field.check(record[key], [...path, key], issues)
      else if (field.missing) issues.add([...path, key], `Missing ${field.missing}.`, field.ruleId)
    }
    if (nonEmpty && !present.length) issues.add(path, nonEmpty.message, nonEmpty.ruleId)
  }

const array =
  (check: Check): Check =>
  (value, path, issues) => {
    if (!Array.isArray(value)) return issues.add(path, `Expected an array, got ${show(value)}.`)
    value.forEach((item, i) => check(item, [...path, i], issues))
  }

// Characters XML 1.0 cannot hold, not even escaped. The u flag makes lone surrogates match.
const ILLEGAL = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u

const text: Check = (value, path, issues) => {
  if (typeof value !== "string") return issues.add(path, `Expected text, got ${show(value)}.`)
  if (!value.trim()) return issues.add(path, "Must not be empty; leave the field out instead.", "PEPPOL-EN16931-R008")
  const illegal = ILLEGAL.exec(value)
  if (illegal) issues.add(path, `Contains the character U+${illegal[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}, which XML cannot hold.`)
}

const matching =
  (pattern: RegExp, expected: string): Check =>
  (value, path, issues) => {
    if (typeof value !== "string" || !pattern.test(value)) issues.add(path, `Expected ${expected}, got ${show(value)}.`)
  }

const oneOf =
  (values: ReadonlyArray<string>): Check =>
  (value, path, issues) => {
    if (!values.includes(value as string)) issues.add(path, `Expected ${values.map((v) => `"${v}"`).join(", ")}; got ${show(value)}.`)
  }

const date: Check = (value, path, issues) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00Z`)
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)) return
  }
  issues.add(path, `Expected a date as "YYYY-MM-DD", got ${show(value)}.`)
}

const decimal: Check = (value, path, issues) => {
  if ((typeof value === "number" || typeof value === "string") && parseDecimal(value)) return
  issues.add(path, `Expected a decimal such as "12.50", got ${typeof value === "number" ? value : show(value)}.`)
}

/** An amount of money. Rounding is the caller's decision, so more than two decimals are an error. */
const amount: Check = (value, path, issues) => {
  const before = issues.list.length
  decimal(value, path, issues)
  if (issues.list.length > before || exact(normalise(value as string | number)).scale <= 2) return
  issues.add(path, `Amounts have at most two decimals, got ${value}. Round it first.`)
}

const sign =
  (check: Check, test: (units: bigint) => boolean, message: string, ruleId?: string): Check =>
  (value, path, issues) => {
    const before = issues.list.length
    check(value, path, issues)
    if (issues.list.length === before && !test(exact(value as string | number).units)) issues.add(path, message, ruleId)
  }
const positive = (message: string, ruleId?: string) => sign(decimal, (u) => u > 0n, message, ruleId)

// ---------------------------------------------------------------------------------------------
// The input, field by field

const country = matching(/^[A-Z]{2}$/, 'a two-letter country code such as "DE"')

const address = (ids: { city: string; postalCode: string; country: string }) =>
  object<Address>({
    line1: optional(text),
    line2: optional(text),
    line3: optional(text),
    postalCode: required("post code", text, ids.postalCode),
    city: required("city", text, ids.city),
    subdivision: optional(text),
    country: required("country code", country, ids.country),
  })

const identifier = object<Identifier>({ value: required("identifier", text), scheme: optional(text) })

const contact = object<Contact>({ name: optional(text), phone: optional(text), email: optional(text) }, { message: "Give a name, phone or email, or leave the contact out." })

const electronicAddress = (ruleId: string) =>
  object<Seller["electronicAddress"]>({ scheme: required('scheme, e.g. "EM" for an e-mail address', text, ruleId), value: required("electronic address", text) })

const seller = object<Seller>({
  name: required("seller name (BT-27)", text, "BR-06"),
  tradingName: optional(text),
  address: required("seller address (BG-5)", address({ city: "BR-DE-3", postalCode: "BR-DE-4", country: "BR-09" }), "BR-08"),
  vatId: optional(text),
  taxNumber: optional(text),
  registrationId: optional(identifier),
  identifiers: optional(array(identifier)),
  legalInfo: optional(text),
  electronicAddress: required("seller electronic address (BT-34)", electronicAddress("BR-62"), "PEPPOL-EN16931-R020"),
  contact: required(
    "seller contact (BG-6)",
    object<Contact>({
      name: required("contact name (BT-41)", text, "BR-DE-5"),
      phone: required("contact phone (BT-42)", text, "BR-DE-6"),
      email: required("contact email (BT-43)", text, "BR-DE-7"),
    }),
    "BR-DE-2",
  ),
})

const buyer = object<Buyer>({
  name: required("buyer name (BT-44)", text, "BR-07"),
  tradingName: optional(text),
  address: required("buyer address (BG-8)", address({ city: "BR-DE-8", postalCode: "BR-DE-9", country: "BR-11" }), "BR-10"),
  vatId: optional(text),
  registrationId: optional(identifier),
  identifier: optional(identifier),
  electronicAddress: required("buyer electronic address (BT-49)", electronicAddress("BR-63"), "PEPPOL-EN16931-R010"),
  contact: optional(contact),
})

const exemption = { exemptionReason: optional(text), exemptionCode: optional(text) }
const vatShapes: Record<Vat["category"], Check> = {
  S: object<Extract<Vat, { category: "S" }>>({
    category: optional(text),
    rate: required("VAT rate", positive('The rate of category S must be above 0; use "Z", "E" or another category for 0 %.', "BR-S-05")),
  }),
  Z: object<Extract<Vat, { category: "Z" }>>({ category: optional(text) }),
  E: object<Extract<Vat, { category: "E" }>>({ category: optional(text), ...exemption, exemptionReason: required('reason for the exemption, e.g. "Steuerfrei nach § 19 UStG"', text, "BR-E-10") }),
  ...(() => {
    const check = object<Extract<Vat, { category: "O" }>>({ category: optional(text), ...exemption })
    return { AE: check, K: check, G: check, O: check }
  })(),
}

/** Pick the shape of a union member by its discriminating field. */
const union =
  (key: string, shapes: Record<string, Check>): Check =>
  (value, path, issues) => {
    const tag = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined
    const shape = typeof tag === "string" && Object.hasOwn(shapes, tag) ? shapes[tag] : undefined
    if (shape) return shape(value, path, issues)
    if (typeof value !== "object" || value === null) return issues.add(path, `Expected an object, got ${show(value)}.`)
    issues.add([...path, key], `Expected ${Object.keys(shapes).map((s) => `"${s}"`).join(", ")}; got ${tag === undefined ? "nothing" : show(tag)}.`)
  }
const vat = union("category", vatShapes)

const adjustment =
  (reasonRule: string, withVat: boolean): Check =>
  (value, path, issues) => {
    const v = (typeof value === "object" && value !== null ? value : {}) as { amount?: unknown; percent?: unknown; baseAmount?: unknown }
    const byPercent = v.percent !== undefined || v.baseAmount !== undefined
    if (byPercent && v.amount !== undefined)
      return issues.add([...path, "amount"], "Give either amount, or percent and baseAmount; the amount is then calculated.", "PEPPOL-EN16931-R040")
    const missingVat = "VAT category"
    const shared = { reason: required("reason", text, reasonRule), reasonCode: optional(text), ...(withVat ? { vat: required(missingVat, vat) } : {}) }
    const check = byPercent
      ? object<Extract<Adjustment, { percent: unknown }>>({
          ...shared,
          percent: required("percent", decimal, "PEPPOL-EN16931-R042"),
          baseAmount: required("base amount for the percentage", amount, "PEPPOL-EN16931-R041"),
        })
      : object<Extract<Adjustment, { amount: unknown }>>({ ...shared, amount: required("amount, or percent and baseAmount", amount) })
    check(value, path, issues)
  }

const period = (emptyRule: string, orderRule: string): Check => {
  const shape = object<Period>({ start: optional(date), end: optional(date) }, { message: "Give a start or an end, or leave the period out.", ruleId: emptyRule })
  return (value, path, issues) => {
    const before = issues.list.length
    shape(value, path, issues)
    if (issues.list.length > before) return
    const { start, end } = value as Period
    if (start && end && end < start) issues.add([...path, "end"], `Ends before it starts (${start}).`, orderRule)
  }
}

const line = object<Line>({
  id: optional(text),
  name: required("item name (BT-153)", text, "BR-25"),
  description: optional(text),
  quantity: required("quantity (BT-129)", decimal, "BR-22"),
  unit: required('unit code (BT-130), e.g. "C62" for pieces or "HUR" for hours', text, "BR-23"),
  unitPrice: required("net price (BT-146)", sign(decimal, (u) => u >= 0n, "Prices must not be negative; use a negative quantity.", "BR-27"), "BR-26"),
  priceBaseQuantity: optional(positive("Must be above 0.", "PEPPOL-EN16931-R121")),
  vat: required("VAT category", vat, "BR-CO-04"),
  allowances: optional(array(adjustment("BR-42", false))),
  charges: optional(array(adjustment("BR-44", false))),
  period: optional(period("BR-CO-20", "BR-30")),
  note: optional(text),
  sellerItemId: optional(text),
  buyerItemId: optional(text),
  orderLineId: optional(text),
})

const CARD = ["48", "54", "55"]
const otherCode: Check = (value, path, issues) => {
  if (value === "30" || value === "58") issues.add(path, `Code ${value} is a credit transfer; use method "transfer".`, "BR-DE-23-a")
  else if (value === "49" || value === "59") issues.add(path, `Code ${value} is a direct debit; use method "sepa-direct-debit".`, "BR-DE-25-a")
  else if (CARD.includes(value as string)) issues.add(path, `Code ${value} is a card payment, which needs card details createInvoice cannot write yet.`, "BR-DE-24-a")
  else matching(/^([1-9]\d?|ZZZ)$/, 'a UNTDID 4461 code such as "10"')(value, path, issues)
}
const payment = union("method", {
  transfer: object<Extract<Payment, { method: "transfer" }>>({
    method: optional(text),
    code: optional(oneOf(["30", "58"])),
    iban: required("IBAN (BT-84)", text, "BR-DE-23-a"),
    bic: optional(text),
    accountName: optional(text),
    reference: optional(text),
  }),
  "sepa-direct-debit": object<Extract<Payment, { method: "sepa-direct-debit" }>>({
    method: optional(text),
    mandateId: required("mandate reference (BT-89)", text, "PEPPOL-EN16931-R061"),
    creditorId: required("creditor identifier (BT-90)", text, "BR-DE-30"),
    debtorIban: required("IBAN of the debited account (BT-91)", text, "BR-DE-31"),
    reference: optional(text),
  }),
  other: object<Extract<Payment, { method: "other" }>>({ method: optional(text), code: required("payment means code (BT-81)", otherCode, "BR-49"), text: optional(text), reference: optional(text) }),
})

const attachment = object<Attachment>({
  id: required("reference (BT-122)", text, "BR-52"),
  description: optional(text),
  filename: required("file name", text),
  mimeType: required("MIME type", text),
  content: required("content", (value, path, issues) => {
    if (!(value instanceof Uint8Array)) issues.add(path, `Expected a Uint8Array, got ${show(value)}.`)
    else if (!value.length) issues.add(path, "The file is empty.", "PEPPOL-EN16931-R008")
  }),
})

const input = object<InvoiceInput>({
  number: required("invoice number (BT-1)", text, "BR-02"),
  issueDate: required("issue date (BT-2)", date, "BR-03"),
  typeCode: optional(oneOf(["326", "380", "381", "384", "389", "875", "876", "877"])),
  currency: optional(matching(/^[A-Z]{3}$/, 'a currency code such as "EUR"')),
  buyerReference: required("buyer reference (BT-10), for German authorities the Leitweg-ID", text, "BR-DE-15"),
  dueDate: optional(date),
  paymentTerms: optional(text),
  notes: optional(array(text)),
  orderReference: optional(text),
  contractReference: optional(text),
  projectReference: optional(text),
  precedingInvoices: optional(
    array(object<NonNullable<InvoiceInput["precedingInvoices"]>[number]>({ number: required("number of the preceding invoice (BT-25)", text, "BR-55"), issueDate: optional(date) })),
  ),
  seller: required("seller (BG-4)", seller, "BR-06"),
  buyer: required("buyer (BG-7)", buyer, "BR-07"),
  delivery: optional(
    object<NonNullable<InvoiceInput["delivery"]>>(
      { date: optional(date), name: optional(text), address: optional(address({ city: "BR-DE-10", postalCode: "BR-DE-11", country: "BR-57" })) },
      { message: "Give a date, name or address, or leave the delivery out." },
    ),
  ),
  period: optional(period("BR-CO-19", "BR-29")),
  payment: required("payment instructions (BG-16)", payment, "BR-DE-1"),
  lines: required(
    "invoice lines (BG-25)",
    (value, path, issues) => {
      if (Array.isArray(value) && !value.length) return issues.add(path, "An invoice needs at least one line.", "BR-16")
      array(line)(value, path, issues)
    },
    "BR-16",
  ),
  allowances: optional(array(adjustment("BR-33", true))),
  charges: optional(array(adjustment("BR-38", true))),
  prepaidAmount: optional(amount),
  roundingAmount: optional(amount),
  attachments: optional(array(attachment)),
  expectedTotals: optional(object<NonNullable<InvoiceInput["expectedTotals"]>>({ net: optional(amount), vat: optional(amount), gross: optional(amount), due: optional(amount) })),
})

// ---------------------------------------------------------------------------------------------
// Conditions between fields

/** Every VAT entry of the invoice with its field. */
export const vatEntries = (invoice: InvoiceInput): Array<{ readonly vat: Vat; readonly path: Path }> => [
  ...invoice.lines.map((l, i) => ({ vat: l.vat, path: ["lines", i, "vat"] })),
  ...(invoice.allowances ?? []).map((a, i) => ({ vat: a.vat, path: ["allowances", i, "vat"] })),
  ...(invoice.charges ?? []).map((c, i) => ({ vat: c.vat, path: ["charges", i, "vat"] })),
]

const unique = (values: ReadonlyArray<string>, path: (i: number) => Path, what: string, issues: Issues, ruleId?: string) =>
  values.forEach((value, i) => {
    if (values.indexOf(value) < i) issues.add(path(i), `The ${what} "${value}" is used twice.`, ruleId)
  })

export const lineId = (l: Line, index: number) => l.id ?? String(index + 1)

const checkConditions = (invoice: InvoiceInput, issues: Issues) => {
  const { seller, buyer, delivery, period, lines } = invoice
  const entries = vatEntries(invoice)
  const first = (...categories: Array<Vat["category"]>) => entries.find((e) => categories.includes(e.vat.category))?.vat.category
  const needs = (path: Path, what: string, category: string, ruleId: string) => issues.add(path, `VAT category ${category} needs ${what}.`, ruleId)

  if (!seller.vatId && !seller.registrationId && !seller.identifiers?.length)
    issues.add(["seller", "vatId"], "The seller needs a VAT ID, a registration ID or another identifier. A tax number alone is not enough.", "BR-CO-26")
  seller.identifiers?.forEach((id, i) => {
    if (id.scheme === "SEPA") issues.add(["seller", "identifiers", i], "Give the SEPA creditor identifier as payment.creditorId.")
  })

  const taxed = first("S", "Z", "E", "AE")
  if (taxed && !seller.vatId && !seller.taxNumber) needs(["seller", "vatId"], "the seller's VAT ID or tax number", taxed, "BR-DE-16")
  const vatIdOnly = first("K", "G")
  if (vatIdOnly && !seller.vatId) needs(["seller", "vatId"], "the seller's VAT ID", vatIdOnly, vatIdOnly === "K" ? "BR-IC-02" : "BR-G-02")
  if (first("AE") && !buyer.vatId && !buyer.registrationId) needs(["buyer", "vatId"], "the buyer's VAT ID or registration ID", "AE", "BR-AE-02")
  if (first("K")) {
    if (!buyer.vatId) needs(["buyer", "vatId"], "the buyer's VAT ID", "K", "BR-IC-02")
    if (!delivery?.date && !period) needs(["delivery", "date"], "a delivery date or an invoicing period", "K", "BR-IC-11")
    if (!delivery?.address) needs(["delivery", "address"], "the delivery address", "K", "BR-IC-12")
  }
  if (first("O")) {
    if (seller.vatId) issues.add(["seller", "vatId"], "With VAT category O the invoice must not contain VAT IDs. Identify the seller by registrationId or identifiers.", "BR-O-02")
    if (buyer.vatId) issues.add(["buyer", "vatId"], "With VAT category O the invoice must not contain VAT IDs.", "BR-O-02")
    const other = entries.find((e) => e.vat.category !== "O")
    if (other) issues.add([...other.path, "category"], `VAT category O cannot be combined with other categories, here ${other.vat.category}.`, "BR-O-11")
  }

  lines.forEach((l, i) => {
    if (period?.start && l.period?.start && l.period.start < period.start) issues.add(["lines", i, "period", "start"], `Before the invoicing period, which starts ${period.start}.`, "PEPPOL-EN16931-R110")
    if (period?.end && l.period?.end && l.period.end > period.end) issues.add(["lines", i, "period", "end"], `After the invoicing period, which ends ${period.end}.`, "PEPPOL-EN16931-R111")
  })
  unique(lines.map(lineId), (i) => ["lines", i, "id"], "line ID", issues)
  unique((invoice.attachments ?? []).map((a) => a.filename), (i) => ["attachments", i, "filename"], "file name", issues, "BR-DE-22")
}

/** Conditions are only checked once every field has the right shape. */
export const checkInput = (value: unknown): Issues => {
  const issues = new Issues()
  input(value, [], issues)
  if (!issues.list.length) checkConditions(value as InvoiceInput, issues)
  return issues
}
