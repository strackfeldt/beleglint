// Input checks: everything that would make the XML impossible to write, silently wrong, or rejected
// by a rule whose finding would not say which field to change. The official rules check the rest.
import { exact, format, minus, normalise, parseDecimal } from "./decimal.ts"
import { CREDIT_NOTE_CODES, INVOICE_CODES, isCreditNote, PEPPOL_CODES, TRANSFER_CODES, XRECHNUNG_CODES } from "./codes.ts"
import { InvoiceInputError } from "./errors.ts"
import { hasRule, nameOf, type ProfileDefinition } from "./profiles.ts"
import { daysBetween } from "./discounts.ts"
import { paymentCode, paymentParts } from "./shared.ts"
import { lines as linesOf } from "./tree.ts"
import type { Adjustment, Attachment, AttachmentReference, BankAccount, Classification, Contact, CoreAddress, CoreBuyer, CoreInvoiceInput, CorePayment, CoreSeller, DocumentReference, Identifier, InvoiceIssue, InvoiceNote, Line, Payee, PaymentDiscount, Period, TaxCurrency, TaxRepresentative, Vat } from "./types.ts"

export type Path = ReadonlyArray<string | number>

/** One rule, or several that say the same in different profiles. */
type RuleIds = string | ReadonlyArray<string>

/** Enough for one in each of 10,000 lines. Input from others can have millions, which would take up more memory than the input. */
export const MAX_ISSUES = 10_000

/** Counts all input issues, and collects the first ones. */
export class Issues {
  readonly list: InvoiceIssue[] = []
  count = 0
  readonly profile: ProfileDefinition
  constructor(profile: ProfileDefinition) {
    this.profile = profile
  }
  /** The first of the rules that the profile has. */
  rule(ruleIds: RuleIds | undefined): string | undefined {
    const ruleId = (typeof ruleIds === "string" ? [ruleIds] : ruleIds)?.find((id) => hasRule(this.profile, id))
    return ruleId === undefined ? undefined : nameOf(this.profile, ruleId)
  }
  add(path: Path, message: string, ruleIds?: RuleIds, source: "input" | "totals" = "input") {
    if (++this.count > MAX_ISSUES) return
    const ruleId = this.rule(ruleIds)
    this.list.push({ path, exact: true, source, severity: "error", ...(ruleId ? { ruleId } : {}), message })
  }
  throwIfAny() {
    if (this.count) throw new InvoiceInputError(this.list, this.count - this.list.length)
  }
}

// ---------------------------------------------------------------------------------------------
// Shape: types, required fields, unknown fields

type Check = (value: unknown, path: Path, issues: Issues) => void
interface Field {
  readonly check: Check
  /** What to call the field when it is missing; undefined: optional. */
  readonly missing?: string
  readonly ruleId?: RuleIds
  /** Only required in profiles that have the rule. */
  readonly byRule?: true
  /** Not required if this field is there. */
  readonly unless?: string
}

const optional = (check: Check): Field => ({ check })
const required = (missing: string, check: Check, ruleId?: RuleIds): Field => ({ check, missing, ...(ruleId ? { ruleId } : {}) })
const requiredUnless = (other: string, field: Field): Field => ({ ...field, unless: other })
/** Required by a rule that not every profile has. */
const requiredBy = (ruleId: string, missing: string, check: Check): Field => ({ check, missing, ruleId, byRule: true })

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
    const before = issues.count
    for (const [key, field] of Object.entries(known)) {
      if (record[key] !== undefined) field.check(record[key], [...path, key], issues)
      else if (field.missing && (!field.byRule || issues.rule(field.ruleId)) && (!field.unless || record[field.unless] === undefined)) issues.add([...path, key], `Missing ${field.missing}.`, field.ruleId)
    }
    if (nonEmpty && !present.length && issues.count === before) issues.add(path, nonEmpty.message, nonEmpty.ruleId)
  }

const array =
  (check: Check): Check =>
  (value, path, issues) => {
    if (!Array.isArray(value)) return issues.add(path, `Expected an array, got ${show(value)}.`)
    // Not forEach, which skips the holes of a sparse array.
    Array.from(value).forEach((item, i) => check(item, [...path, i], issues))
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
  const before = issues.count
  decimal(value, path, issues)
  if (issues.count > before || exact(normalise(value as string | number)).scale <= 2) return
  issues.add(path, `Amounts have at most two decimals, got ${value}. Round it first.`)
}

const sign =
  (check: Check, test: (units: bigint) => boolean, message: string, ruleId?: string): Check =>
  (value, path, issues) => {
    const before = issues.count
    check(value, path, issues)
    if (issues.count === before && !test(exact(value as string | number).units)) issues.add(path, message, ruleId)
  }
const notNegative = (message: string, ruleId?: string) => sign(decimal, (u) => u >= 0n, message, ruleId)
const positive = (message: string, ruleId?: string) => sign(decimal, (u) => u > 0n, message, ruleId)

// ---------------------------------------------------------------------------------------------
// The input, field by field

const code = (expected: string) => matching(/^[A-Z0-9]+$/, expected)
const country = matching(/^[A-Z]{2}$/, 'a two-letter country code such as "DE"')

const address = (ids: { city?: string; postalCode?: string; country: string }) =>
  object<CoreAddress>({
    line1: optional(text),
    line2: optional(text),
    line3: optional(text),
    postalCode: ids.postalCode ? requiredBy(ids.postalCode, "post code", text) : optional(text),
    city: ids.city ? requiredBy(ids.city, "city", text) : optional(text),
    subdivision: optional(text),
    country: required("country code", country, ids.country),
  })

/** The rules check the country prefix, but the UBL rule accepts a single letter beside a space. A space before a whole prefix is left to `checkSyntax`. */
const vatId: Check = (value, path, issues) => {
  if (typeof value === "string" && /^\s*(\S\s|\S{1,2}\s*$)|^\s+(?!1A|[A-Z]{2})\S/.test(value)) issues.add(path, `Expected a VAT ID with country prefix, such as "DE123456789"; got ${show(value)}.`, "BR-CO-09")
  else text(value, path, issues)
}

const identifier = object<Identifier>({ value: required("identifier", text), scheme: optional(text) })

/** An object or document the invoice is about; the scheme is a UNTDID 1153 code. */
const invoicedObject = object<Identifier>({ value: required("identifier", text), scheme: optional(code('a UNTDID 1153 code such as "MG"')) })

const emptyContact = { message: "Give a name, phone or email, or leave the contact out." }
const contact = object<Contact>({ name: optional(text), phone: optional(text), email: optional(text) }, emptyContact)

const electronicAddress = (ruleId: string) =>
  object<NonNullable<CoreSeller["electronicAddress"]>>({ scheme: required('scheme, e.g. "0088" for a GLN or "9930" for a German VAT ID', text, ruleId), value: required("electronic address", text) })

const seller = object<CoreSeller>({
  name: required("seller name (BT-27)", text, "BR-06"),
  tradingName: optional(text),
  address: required("seller address (BG-5)", address({ city: "BR-DE-3", postalCode: "BR-DE-4", country: "BR-09" }), "BR-08"),
  vatId: optional(vatId),
  taxNumber: optional(text),
  registrationId: optional(identifier),
  identifiers: optional(array(identifier)),
  legalInfo: optional(text),
  electronicAddress: requiredBy("PEPPOL-EN16931-R020", "seller electronic address (BT-34)", electronicAddress("BR-62")),
  contact: requiredBy(
    "BR-DE-2",
    "seller contact (BG-6)",
    object<Contact>(
      {
        name: requiredBy("BR-DE-5", "contact name (BT-41)", text),
        phone: requiredBy("BR-DE-6", "contact phone (BT-42)", text),
        email: requiredBy("BR-DE-7", "contact email (BT-43)", text),
      },
      emptyContact,
    ),
  ),
})

const buyer = object<CoreBuyer>({
  name: required("buyer name (BT-44)", text, "BR-07"),
  tradingName: optional(text),
  address: required("buyer address (BG-8)", address({ city: "BR-DE-8", postalCode: "BR-DE-9", country: "BR-11" }), "BR-10"),
  vatId: optional(vatId),
  registrationId: optional(identifier),
  identifier: optional(identifier),
  electronicAddress: requiredBy("PEPPOL-EN16931-R010", "buyer electronic address (BT-49)", electronicAddress("BR-63")),
  contact: optional(contact),
})

const payee = object<Payee>({
  name: required("payee name (BT-59)", text, "BR-17"),
  identifier: optional(identifier),
  registrationId: optional(identifier),
})

const taxRepresentative = object<TaxRepresentative>({
  name: required("name of the tax representative (BT-62)", text, "BR-18"),
  vatId: required("VAT ID of the tax representative (BT-63)", vatId, "BR-56"),
  address: required("address of the tax representative (BG-12)", address({ country: "BR-20" }), "BR-19"),
})

type VatPlace = "lines" | "allowances" | "charges"
/**
 * How the names of the rules for a VAT category start, in the rule sets that `validate` uses by default. EN 16931
 * 1.3.17 renames BR-AF and BR-AG; a test compares the names, so it fails when that version becomes the default.
 */
const VAT_RULES = { S: "BR-S", Z: "BR-Z", E: "BR-E", AE: "BR-AE", K: "BR-IC", G: "BR-G", O: "BR-O", L: "BR-AF", M: "BR-AG", B: "BR-B" } as const
/** The rules about the VAT IDs of the parties, and about the rate: one each for lines, allowances and charges. */
const PARTY_RULE = { lines: "02", allowances: "03", charges: "04" } as const
const RATE_RULE = { lines: "05", allowances: "06", charges: "07" } as const
export const rateRule = (category: "S" | "L" | "M", place: VatPlace) => `${VAT_RULES[category]}-${RATE_RULE[place]}`

const vatWithRate = (ruleId?: string) =>
  object<Extract<Vat, { category: "L" | "M" | "B" }>>({ category: optional(text), rate: required("VAT rate", notNegative("The rate must not be negative.", ruleId)) })
const exemption = { exemptionReason: optional(text), exemptionCode: optional(text) }
const vatShapes = (place: VatPlace): Record<Vat["category"], Check> => ({
  S: object<Extract<Vat, { category: "S" }>>({
    category: optional(text),
    rate: required("VAT rate", positive('The rate of category S must be above 0; use "Z", "E" or another category for 0 %.', rateRule("S", place))),
  }),
  Z: object<Extract<Vat, { category: "Z" }>>({ category: optional(text) }),
  E: object<Extract<Vat, { category: "E" }>>({ category: optional(text), ...exemption, exemptionReason: requiredUnless("exemptionCode", required('reason for the exemption, e.g. "Steuerfrei nach § 19 UStG", or exemptionCode', text, "BR-E-10")) }),
  ...(() => {
    const check = object<Extract<Vat, { category: "AE" | "K" | "G" | "O" }>>({ category: optional(text), ...exemption })
    return { AE: check, K: check, G: check, O: check }
  })(),
  L: vatWithRate(rateRule("L", place)),
  M: vatWithRate(rateRule("M", place)),
  B: vatWithRate(),
})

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
const vat = { lines: union("category", vatShapes("lines")), allowances: union("category", vatShapes("allowances")), charges: union("category", vatShapes("charges")) }

const adjustment =
  (reasonRule: string, vat?: Check): Check =>
  (value, path, issues) => {
    const v = (typeof value === "object" && value !== null ? value : {}) as { amount?: unknown; percent?: unknown; baseAmount?: unknown }
    const byPercent = v.percent !== undefined || v.baseAmount !== undefined
    if (byPercent && v.amount !== undefined)
      return issues.add([...path, "amount"], "Give either amount, or percent and baseAmount; the amount is then calculated.", "PEPPOL-EN16931-R040")
    const missingVat = "VAT category"
    const shared = { reason: requiredUnless("reasonCode", required("reason or reasonCode", text, reasonRule)), reasonCode: optional(text), ...(vat ? { vat: required(missingVat, vat) } : {}) }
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
    const before = issues.count
    shape(value, path, issues)
    if (issues.count > before) return
    const { start, end } = value as Period
    if (start && end && end < start) issues.add([...path, "end"], `Ends before it starts (${start}).`, orderRule)
  }
}

const ORDER = { number: required("number of the order", text), issueDate: optional(date) }
const DELIVERY_NOTE = { number: required("number of the delivery note", text), issueDate: optional(date) }

const line = object<Line>({
  id: optional(text),
  name: required("item name (BT-153)", text, "BR-25"),
  description: optional(text),
  quantity: required("quantity (BT-129)", decimal, "BR-22"),
  unit: required('unit code (BT-130), e.g. "C62" for pieces or "HUR" for hours', text, "BR-23"),
  unitPrice: required("net price (BT-146)", notNegative("Prices must not be negative; use a negative quantity.", "BR-27"), "BR-26"),
  grossPrice: optional(notNegative("Prices must not be negative.", "BR-28")),
  priceDiscount: optional(notNegative("A discount must not be negative; a surcharge belongs in charges or in the price.", "PEPPOL-EN16931-R044")),
  priceBaseQuantity: optional(positive("Must be above 0.", "PEPPOL-EN16931-R121")),
  vat: required("VAT category", vat.lines, "BR-CO-04"),
  allowances: optional(array(adjustment("BR-42"))),
  charges: optional(array(adjustment("BR-44"))),
  period: optional(period("BR-CO-20", "BR-30")),
  note: optional(text),
  sellerItemId: optional(text),
  buyerItemId: optional(text),
  standardItemId: optional(object<Identifier>({ value: required("item number", text), scheme: required('scheme, e.g. "0160" for a GTIN', text, "BR-64") })),
  classifications: optional(
    array(
      object<Classification>({
        code: required("classification code", text),
        list: required('code list (UNTDID 7143), e.g. "STI" for CPV', code('a UNTDID 7143 code such as "STI"'), "BR-65"),
        listVersion: optional(text),
      }),
    ),
  ),
  originCountry: optional(country),
  attributes: optional(
    array(object<NonNullable<Line["attributes"]>[number]>({ name: required("attribute name (BT-160)", text, "BR-54"), value: required("attribute value (BT-161)", text, "BR-54") })),
  ),
  orderLineId: optional(text),
  orderReference: optional(object<DocumentReference>(ORDER)),
  deliveryNoteReference: optional(object<NonNullable<Line["deliveryNoteReference"]>>({ ...DELIVERY_NOTE, lineId: optional(text) })),
  invoicedObject: optional(invoicedObject),
  accountingReference: optional(text),
})

const CARD = ["48", "54", "55"]
const DEBIT = ["49", "59"]
const paymentMeansCode = matching(/^([1-9]\d?|ZZZ)$/, 'a UNTDID 4461 code such as "10"')
/** Never repeats the value: it may be a full card number, and messages end up in logs. */
const cardNumber: Check = (value, path, issues) => {
  if (typeof value !== "string") return issues.add(path, "Expected the last 4 to 6 digits of the card number as text.")
  if (value.trim().length > 10) return issues.add(path, "An invoice must not contain a full card number. Give only its last 4 to 6 digits.", "BR-51")
  if (!/^\d{4,6}$/.test(value)) issues.add(path, "Expected only the last 4 to 6 digits of the card number.")
}
/** Require what a direct debit has. */
const DEBIT_RULES = ["BR-DE-25-a", "PEPPOL-EN16931-R061"]
/** Codes that say more than the method "other" can hold. EN 16931 accepts cards and direct debits without details. */
const otherCode: Check = (value, path, issues) => {
  if (value === "30" || value === "58") issues.add(path, `Code ${value} is a credit transfer; use method "transfer".`, ["BR-DE-23-a", "BR-61"])
  else if ((value === "49" || value === "59") && issues.rule(DEBIT_RULES)) issues.add(path, `Code ${value} is a direct debit; use method "sepa-direct-debit".`, DEBIT_RULES)
  else if (CARD.includes(value as string) && issues.rule("BR-DE-24-a")) issues.add(path, `Code ${value} is a card payment; use method "card".`, "BR-DE-24-a")
  else paymentMeansCode(value, path, issues)
}
const transferCode: Check = (value, path, issues) => {
  if (DEBIT.includes(value as string)) issues.add(path, `Code ${value} is a direct debit; use method "sepa-direct-debit".`, "BR-DE-25-b")
  else if (CARD.includes(value as string)) issues.add(path, `Code ${value} is a card payment; use method "card".`, "BR-DE-24-b")
  else if (!(TRANSFER_CODES as ReadonlyArray<unknown>).includes(value)) issues.add(path, `Expected the UNTDID 4461 code of a transfer, such as "30" or "58"; got ${show(value)}. For other payments use method "other".`)
}

const either: Check = (_, path, issues) => issues.add(path, "Give either iban or accountId.")
const accountFields = (value: unknown): Record<"iban" | "accountId" | "bic" | "accountName", Field> => {
  const byId = typeof value === "object" && value !== null && (value as { accountId?: unknown }).accountId !== undefined
  return {
    iban: byId ? optional(either) : required("IBAN (BT-84), or accountId for an account without one", text, ["BR-DE-23-a", "BR-61"]),
    accountId: optional(text),
    bic: optional(text),
    accountName: optional(text),
  }
}
const bankAccount: Check = (value, path, issues) => object<BankAccount>(accountFields(value))(value, path, issues)
const anyPayment = { method: optional(text), text: optional(text), reference: optional(text) }
const payment = union("method", {
  transfer: (value, path, issues) =>
    object<Extract<CorePayment, { method: "transfer" }>>({ ...anyPayment, ...accountFields(value), code: optional(transferCode), furtherAccounts: optional(array(bankAccount)) })(value, path, issues),
  card: object<Extract<CorePayment, { method: "card" }>>({
    ...anyPayment,
    code: optional(oneOf(CARD)),
    cardNumber: required("last 4 to 6 digits of the card number (BT-87)", cardNumber, "BR-51"),
    cardholder: optional(text),
  }),
  "sepa-direct-debit": (value, path, issues) => {
    // Without the identifier, the XML would silently miss whose it is.
    const owned = (value as { creditorIdOwner?: unknown }).creditorIdOwner !== undefined
    object<Extract<CorePayment, { method: "sepa-direct-debit" }>>({
      ...anyPayment,
      code: optional(oneOf(DEBIT)),
      mandateId: requiredBy("PEPPOL-EN16931-R061", "mandate reference (BT-89)", text),
      creditorId: (owned ? required : (missing: string, check: Check, rule: string) => requiredBy(rule, missing, check))("creditor identifier (BT-90)", text, "BR-DE-30"),
      creditorIdOwner: optional(oneOf(["seller", "payee"])),
      debtorIban: requiredBy("BR-DE-31", "IBAN of the debited account (BT-91)", text),
    })(value, path, issues)
  },
  other: object<Extract<CorePayment, { method: "other" }>>({ ...anyPayment, code: required("payment means code (BT-81)", otherCode, "BR-49") }),
})

/** A file needs all three of its fields; without any of them the document is a link or a reference. */
const attachment: Check = (value, path, issues) => {
  const v = (typeof value === "object" && value !== null ? value : {}) as { filename?: unknown; mimeType?: unknown; content?: unknown }
  const part = v.filename !== undefined || v.mimeType !== undefined || v.content !== undefined ? required : (_: string, check: Check) => optional(check)
  object<Attachment | AttachmentReference>({
    id: required("reference (BT-122)", text, "BR-52"),
    description: optional(text),
    url: optional(text),
    filename: part("file name", text),
    mimeType: part("MIME type", text),
    content: part("content", (content, at, list) => {
      if (!(content instanceof Uint8Array)) list.add(at, `Expected a Uint8Array, got ${show(content)}.`)
      else if (!content.length) list.add(at, "The file is empty.", "PEPPOL-EN16931-R008")
    }),
  })(value, path, issues)
}

const discountPercent: Check = (value, path, issues) => {
  const before = issues.count
  decimal(value, path, issues)
  if (issues.count > before) return
  const { units, scale } = exact(normalise(value as string | number))
  if (units < 0n || units > 100n * 10n ** BigInt(scale)) issues.add(path, `Expected a percentage from 0 to 100, got ${value}.`)
  else if (scale > 2) issues.add(path, `The percentage has at most two decimals, got ${value}.`)
}
const paymentDiscount: Check = (value, path, issues) => {
  const byDate = typeof value === "object" && value !== null && (value as { until?: unknown }).until !== undefined
  object<PaymentDiscount>({
    percent: required("percentage of the discount", discountPercent),
    days: byDate
      ? optional((_, at, list) => list.add(at, "Give either days or until."))
      : required("days, or until for a date", (days, at, list) => {
          if (!(typeof days === "number" || typeof days === "string") || !/^\d{1,4}$/.test(String(days))) list.add(at, `Expected a whole number of days after the issue date, at most 9999; got ${show(days)}.`)
        }),
    until: optional(date),
    baseAmount: optional(amount),
    amount: optional(amount),
  })(value, path, issues)
}

const noteObject = object<InvoiceNote>({ text: required("text of the note (BT-22)", text), subjectCode: optional(matching(/^[A-Z0-9]{3}$/, 'a UNTDID 4451 code such as "REG"')) })
const note: Check = (value, path, issues) => (typeof value === "object" && value !== null ? noteObject : text)(value, path, issues)

/** All codes of EN 16931 are too many to list in a message. */
const typeCode: Check = (value, path, issues) => {
  if (issues.rule("BR-DE-17")) return oneOf(XRECHNUNG_CODES)(value, path, issues)
  if (issues.profile.isPeppol) {
    if (value === "389") return issues.add(path, "Peppol has a specification of its own for self-billed invoices, which beleglint cannot create.")
    if (!PEPPOL_CODES.includes(value as never))
      issues.add(path, `Expected a UNTDID 1001 code that Peppol accepts, such as "380" or "381"; got ${show(value)}.`, isCreditNote(value as string) ? "PEPPOL-EN16931-P0101" : "PEPPOL-EN16931-P0100")
    return
  }
  if (![...INVOICE_CODES, ...CREDIT_NOTE_CODES].includes(value as never)) issues.add(path, `Expected a UNTDID 1001 code that EN 16931 accepts, such as "380" or "381"; got ${show(value)}.`, "BR-CL-01")
}

const currency = matching(/^[A-Z]{3}$/, 'a currency code such as "EUR"')

const input = object<CoreInvoiceInput>({
  number: required("invoice number (BT-1)", text, "BR-02"),
  issueDate: required("issue date (BT-2)", date, "BR-03"),
  typeCode: optional(typeCode),
  businessProcess: optional(text),
  currency: optional(currency),
  taxCurrency: optional(object<TaxCurrency>({ currency: required("currency of the VAT total (BT-6)", currency), vat: required("VAT total in this currency (BT-111)", amount, "BR-53") })),
  buyerReference: requiredBy("BR-DE-15", "buyer reference (BT-10), for German authorities the Leitweg-ID", text),
  dueDate: optional(date),
  paymentTerms: optional(text),
  paymentDiscounts: optional(array(paymentDiscount)),
  notes: optional(array(note)),
  orderReference: optional(text),
  salesOrderReference: optional(text),
  despatchAdviceReference: optional(text),
  receivingAdviceReference: optional(text),
  deliveryNoteReference: optional(object<DocumentReference>(DELIVERY_NOTE)),
  tenderReference: optional(text),
  contractReference: optional(text),
  projectReference: optional(text),
  invoicedObject: optional(invoicedObject),
  accountingReference: optional(text),
  taxPointDate: optional(date),
  taxPointEvent: optional(oneOf(["issue", "delivery", "payment"])),
  precedingInvoices: optional(
    array(object<NonNullable<CoreInvoiceInput["precedingInvoices"]>[number]>({ number: required("number of the preceding invoice (BT-25)", text, "BR-55"), issueDate: optional(date) })),
  ),
  seller: required("seller (BG-4)", seller, "BR-06"),
  buyer: required("buyer (BG-7)", buyer, "BR-07"),
  payee: optional(payee),
  taxRepresentative: optional(taxRepresentative),
  delivery: optional(
    object<NonNullable<CoreInvoiceInput["delivery"]>>(
      { date: optional(date), name: optional(text), locationId: optional(identifier), address: optional(address({ city: "BR-DE-10", postalCode: "BR-DE-11", country: "BR-57" })) },
      { message: "Give a date, name, location or address, or leave the delivery out." },
    ),
  ),
  period: optional(period("BR-CO-19", "BR-29")),
  payment: requiredBy("BR-DE-1", "payment instructions (BG-16)", payment),
  lines: required(
    "invoice lines (BG-25)",
    (value, path, issues) => {
      if (Array.isArray(value) && !value.length) return issues.add(path, "An invoice needs at least one line.", "BR-16")
      array(line)(value, path, issues)
    },
    "BR-16",
  ),
  allowances: optional(array(adjustment("BR-33", vat.allowances))),
  charges: optional(array(adjustment("BR-38", vat.charges))),
  prepaidAmount: optional(amount),
  roundingAmount: optional(amount),
  attachments: optional(array(attachment)),
  expectedTotals: optional(object<NonNullable<CoreInvoiceInput["expectedTotals"]>>({ net: optional(amount), vat: optional(amount), gross: optional(amount), due: optional(amount) })),
})

// ---------------------------------------------------------------------------------------------
// Conditions between fields

export interface VatEntry {
  readonly vat: Vat
  readonly path: readonly [VatPlace, number, "vat"]
}
/** Every VAT entry of the invoice with its field. */
export const vatEntries = (invoice: CoreInvoiceInput): VatEntry[] => [
  ...invoice.lines.map((l, i): VatEntry => ({ vat: l.vat, path: ["lines", i, "vat"] })),
  ...(invoice.allowances ?? []).map((a, i): VatEntry => ({ vat: a.vat, path: ["allowances", i, "vat"] })),
  ...(invoice.charges ?? []).map((c, i): VatEntry => ({ vat: c.vat, path: ["charges", i, "vat"] })),
]

const unique = (values: ReadonlyArray<string | undefined>, path: (i: number) => Path, what: string, issues: Issues, ruleId?: string) =>
  values.forEach((value, i) => {
    if (value !== undefined && values.indexOf(value) < i) issues.add(path(i), `The ${what} "${value}" is used twice.`, ruleId)
  })

export const lineId = (l: Line, index: number) => l.id ?? String(index + 1)

const partyRule = ({ vat, path }: VatEntry) => `${VAT_RULES[vat.category]}-${PARTY_RULE[path[0]]}`

const checkPrice = (l: Line, path: Path, issues: Issues) => {
  if (l.grossPrice === undefined) {
    if (l.priceDiscount !== undefined) issues.add([...path, "grossPrice"], "A price discount needs the gross price it is taken from.")
    return
  }
  const net = minus(exact(l.grossPrice), exact(l.priceDiscount ?? 0))
  if (minus(net, exact(l.unitPrice)).units !== 0n)
    issues.add([...path, "unitPrice"], `The net price must be grossPrice − priceDiscount = ${format(net)}, got ${l.unitPrice}.`, "PEPPOL-EN16931-R046")
}

export const sameId = (a: Identifier | undefined, b: Identifier | undefined) => a !== undefined && a.value === b?.value && a.scheme === b.scheme

/** The rules only accept a payee who is not the seller. What only one syntax compares is in syntax.ts. */
const checkPayee = ({ seller, payee, payment }: CoreInvoiceInput, issues: Issues) => {
  if (!payee) {
    if (payment?.method === "sepa-direct-debit" && payment.creditorIdOwner === "payee") issues.add(["payment", "creditorIdOwner"], "The invoice has no payee. Add one, or leave this out if the identifier is the seller's.")
    return
  }
  const isSeller = (field: keyof Payee, what: string) => issues.add(["payee", field], `The seller has the same ${what}. Leave the payee out unless somebody else receives the payment.`, "BR-17")
  if (payee.name === seller.name) isSeller("name", "name")
  if (seller.identifiers?.some((id) => sameId(payee.identifier, id))) isSeller("identifier", "identifier")
  if (sameId(payee.registrationId, seller.registrationId)) isSeller("registrationId", "registration ID")
  if (payee.identifier?.scheme === "SEPA") issues.add(["payee", "identifier"], "Give the SEPA creditor identifier as payment.creditorId.")
}

/** Split payment only exists in Italy: every address must be Italian, and category S is not allowed beside it. */
const checkSplitPayment = (invoice: CoreInvoiceInput, issues: Issues) => {
  const entries = vatEntries(invoice)
  if (!entries.some((e) => e.vat.category === "B")) return
  const standard = entries.find((e) => e.vat.category === "S")
  if (standard) issues.add([...standard.path, "category"], "VAT category B cannot be combined with category S.", "BR-B-02")
  for (const party of ["seller", "buyer", "taxRepresentative", "delivery"] as const) {
    const country = invoice[party]?.address?.country
    if (country !== undefined && country !== "IT") issues.add([party, "address", "country"], `VAT category B is only for invoices within Italy, got "${country}".`, "BR-B-01")
  }
}

const checkDiscounts = ({ issueDate, paymentTerms, paymentDiscounts }: CoreInvoiceInput, issues: Issues) => {
  if (!paymentDiscounts?.length) return
  paymentDiscounts.forEach(({ until }, i) => {
    if (until !== undefined && until < issueDate) issues.add(["paymentDiscounts", i, "until"], `Before the issue date, ${issueDate}.`)
    else if (until !== undefined && daysBetween(issueDate, until) > 9999) issues.add(["paymentDiscounts", i, "until"], `More than 9999 days after the issue date, ${issueDate}.`)
  })
  // It would state a discount twice, or break the rule for the lines that beleglint writes.
  if (/(?:^|\n)\s*#/.test(linesOf(paymentTerms ?? ""))) issues.add(["paymentTerms"], "Beside paymentDiscounts, no line of the text can start with #. Give every discount in paymentDiscounts.", "BR-DE-18")
}

/** XRechnung 4.0 will want a reference either in the invoice or on its lines. Invoices usually repeat it, which contradicts nothing. */
const checkReferences = ({ orderReference, deliveryNoteReference, lines }: CoreInvoiceInput, issues: Issues) => {
  const check = (reference: DocumentReference | undefined, path: Path, ofInvoice: string | undefined, what: string) => {
    if (reference === undefined) return
    if (!issues.profile.isExtended) issues.add(path, 'Only ZUGFeRD EXTENDED, the profile "extended", has a field for this.')
    else if (ofInvoice !== undefined && ofInvoice !== reference.number)
      issues.add([...path, "number"], `The invoice names another ${what}, ${JSON.stringify(ofInvoice)}. If the lines have different ones, leave ${String(path.at(-1))} of the invoice out.`)
  }
  check(deliveryNoteReference, ["deliveryNoteReference"], undefined, "delivery note")
  lines.forEach((l, i) => {
    check(l.orderReference, ["lines", i, "orderReference"], orderReference, "order")
    check(l.deliveryNoteReference, ["lines", i, "deliveryNoteReference"], deliveryNoteReference?.number, "delivery note")
  })
}

const checkConditions = (invoice: CoreInvoiceInput, issues: Issues) => {
  const { seller, buyer, taxRepresentative, delivery, period, lines } = invoice
  const entries = vatEntries(invoice)
  const first = (...categories: Array<Vat["category"]>) => entries.find((e) => categories.includes(e.vat.category))
  const needs = (path: Path, what: string, entry: VatEntry, ruleId: RuleIds = partyRule(entry)) => issues.add(path, `VAT category ${entry.vat.category} needs ${what}.`, ruleId)

  if (!seller.vatId && !seller.registrationId && !seller.identifiers?.length)
    issues.add(["seller", "vatId"], "The seller needs a VAT ID, a registration ID or another identifier. A tax number alone is not enough.", "BR-CO-26")
  seller.identifiers?.forEach((id, i) => {
    if (id.scheme === "SEPA") issues.add(["seller", "identifiers", i], "Give the SEPA creditor identifier as payment.creditorId.")
  })

  const taxed = first("S", "Z", "E", "AE", "L", "M")
  if (taxed && !seller.vatId && !seller.taxNumber && !taxRepresentative) needs(["seller", "vatId"], "the seller's VAT ID or tax number", taxed, ["BR-DE-16", partyRule(taxed)])
  const vatIdOnly = first("K", "G")
  if (vatIdOnly && !seller.vatId && !taxRepresentative) needs(["seller", "vatId"], "the seller's VAT ID", vatIdOnly)
  const [reverse, supply, untaxed] = [first("AE"), first("K"), first("O")]
  if (reverse && !buyer.vatId && !buyer.registrationId) needs(["buyer", "vatId"], "the buyer's VAT ID or registration ID", reverse)
  if (supply) {
    if (!buyer.vatId) needs(["buyer", "vatId"], "the buyer's VAT ID", supply)
    if (!delivery?.date && !period) needs(["delivery", "date"], "a delivery date or an invoicing period", supply, "BR-IC-11")
    if (!delivery?.address) needs(["delivery", "address"], "the delivery address", supply, "BR-IC-12")
  }
  if (untaxed) {
    const rule = partyRule(untaxed)
    if (seller.vatId) issues.add(["seller", "vatId"], "With VAT category O the invoice must not contain VAT IDs. Identify the seller by registrationId or identifiers.", rule)
    if (buyer.vatId) issues.add(["buyer", "vatId"], "With VAT category O the invoice must not contain VAT IDs.", rule)
    if (taxRepresentative) issues.add(["taxRepresentative"], "With VAT category O the invoice must not contain VAT IDs, so it cannot name a tax representative.", rule)
    const other = entries.find((e) => e.vat.category !== "O")
    if (other) issues.add([...other.path, "category"], `VAT category O cannot be combined with other categories, here ${other.vat.category}.`, "BR-O-11")
  }

  // SEPA knows accounts by their IBAN only.
  if (invoice.payment?.method === "transfer" && paymentCode(invoice.payment) === "58")
    for (const { account, path } of paymentParts(invoice.payment))
      if (account?.accountId !== undefined) issues.add([...path, "accountId"], 'A SEPA transfer (code 58) needs an IBAN. Use code "30" for other accounts.')
  if (invoice.taxPointDate !== undefined && invoice.taxPointEvent !== undefined) issues.add(["taxPointEvent"], "Give either taxPointDate or taxPointEvent.", "BR-CO-03")
  checkDiscounts(invoice, issues)
  checkReferences(invoice, issues)
  checkSplitPayment(invoice, issues)
  checkPayee(invoice, issues)
  if (invoice.taxCurrency && invoice.taxCurrency.currency === (invoice.currency ?? "EUR"))
    issues.add(["taxCurrency", "currency"], "This is the currency of the invoice. Leave taxCurrency out unless VAT is declared in another one.", "PEPPOL-EN16931-R005")

  lines.forEach((l, i) => checkPrice(l, ["lines", i], issues))
  if (issues.rule("PEPPOL-EN16931-R110")) lines.forEach((l, i) => {
    if (period?.start && l.period?.start && l.period.start < period.start) issues.add(["lines", i, "period", "start"], `Before the invoicing period, which starts ${period.start}.`, "PEPPOL-EN16931-R110")
    if (period?.end && l.period?.end && l.period.end > period.end) issues.add(["lines", i, "period", "end"], `After the invoicing period, which ends ${period.end}.`, "PEPPOL-EN16931-R111")
  })
  unique(lines.map(lineId), (i) => ["lines", i, "id"], "line ID", issues)
  if (issues.rule("BR-DE-22")) unique((invoice.attachments ?? []).map((a) => a.filename), (i) => ["attachments", i, "filename"], "file name", issues, "BR-DE-22")
}

/** What Peppol requires beyond EN 16931, if it does not depend on one field alone. The rest is up to its rules; peppol-fields.ts says which fields they mean. */
const checkPeppol = (invoice: CoreInvoiceInput, issues: Issues) => {
  const isGerman = invoice.seller.address.country === "DE" && invoice.buyer.address.country === "DE"
  if ((invoice.notes?.length ?? 0) > 1 && !isGerman) issues.add(["notes", 1], "Peppol allows only one note, unless seller and buyer are both in Germany. Combine them.", "PEPPOL-EN16931-R002")
}

/** Conditions are only checked once every field has the right shape. */
export const checkInput = (value: unknown, profile: ProfileDefinition): Issues => {
  const given = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof CoreInvoiceInput, unknown>>
  const issues = new Issues(profile)
  input(value, [], issues)
  if (profile.isPeppol && given.buyerReference === undefined && given.orderReference === undefined)
    issues.add(["buyerReference"], "Missing buyer reference (BT-10) or the number of the buyer's order (BT-13), orderReference.", "PEPPOL-EN16931-R003")
  if (issues.count) return issues
  checkConditions(value as CoreInvoiceInput, issues)
  if (profile.isPeppol) checkPeppol(value as CoreInvoiceInput, issues)
  return issues
}
