// What both syntaxes have in common: values and the parts of an invoice that need more than copying.
import { cents, exact, formatCents, normalise } from "../create/decimal.ts"
import type { Adjustment, Vat } from "../create/types.ts"
import type { At } from "./cursor.ts"
import type { Received, ReceivedPayment, ReceivedVat, StatedTotals } from "./types.ts"

/**
 * The object without its missing fields, or undefined if all are missing. Every field of T has to be
 * given, so a field added to InvoiceInput cannot be forgotten here.
 */
export const fields = <T extends object>(values: { readonly [K in keyof Required<T>]: T[K] | undefined }): T | undefined => {
  const present = Object.entries(values).filter(([, value]) => value !== undefined)
  return present.length ? (Object.fromEntries(present) as T) : undefined
}

/** The items that say something; undefined if there are none. */
export const list = <A>(items: ReadonlyArray<A | undefined>): ReadonlyArray<A> | undefined => {
  const present = items.filter((item) => item !== undefined)
  return present.length ? present : undefined
}

/** An xs:decimal in the notation of InvoiceInput; the digits stay as they are. */
export const decimal = (value: string): string | undefined => {
  const [, sign, whole, fraction] = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(value) ?? []
  if (!whole && !fraction) return undefined
  return `${sign === "-" ? "-" : ""}${whole || "0"}${fraction ? `.${fraction}` : ""}`
}

/** A calendar date that exists. */
export const isoDate = (value: string): string | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : undefined
}

export const boolean = (value: string): boolean | undefined => (value === "true" || value === "1" ? true : value === "false" || value === "0" ? false : undefined)

export const base64 = (value: string): Uint8Array | undefined => {
  let binary: string
  try {
    binary = atob(value)
  } catch {
    return undefined
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export const equals =
  (...expected: ReadonlyArray<string | undefined>) =>
  (value: string) =>
    expected.includes(value)
export const isVat = (value: string) => value.toUpperCase() === "VAT"
/** Whether a tax can be VAT, by the code of its kind. Without one it is: EN 16931 knows no other tax. */
export const canBeVat = (code: At) => code.peek === undefined || isVat(code.peek)

/**
 * Reads amounts of an invoice in this currency. An amount in another one is reported instead: the
 * object has one currency for all. If the invoice does not say which, its amounts must agree on one.
 */
export const amountIn = (currency: string | undefined, root: At) => {
  const mixed = currency === undefined && root.everywhere("@currencyID").size > 1
  return (at: At): string | undefined => {
    const unit = at.one("@currencyID")
    if (unit.peek !== undefined && (currency === undefined ? mixed : unit.peek !== currency)) {
      at.note("conflict")
      return undefined
    }
    const value = at.as(decimal)
    if (value !== undefined) unit.expect(equals(currency))
    return value
  }
}

/**
 * Which totals of a tax are in the currency of the invoice; another one may be in the accounting
 * currency (BT-111). Without a currency, a total only counts if it cannot be the other one.
 */
export const totalsIn = (currency: string | undefined, accounting: string | undefined, totals: ReadonlyArray<At>, amountOf: (total: At) => At): ReadonlyArray<At> => {
  const unit = (total: At) => amountOf(total).look("@currencyID").peek
  const isForeign = (total: At) => currency !== undefined && unit(total) !== undefined && unit(total) !== currency
  for (const total of totals)
    if (isForeign(total)) {
      if (accounting === undefined || accounting === unit(total)) amountOf(total).note("no-field", "BT-111")
      else amountOf(total).note("conflict")
    }
  const stated = totals.filter((total) => unit(total) !== undefined && !isForeign(total))
  const silent = totals.filter((total) => unit(total) === undefined)
  if (currency !== undefined && stated.length) return stated
  const isClear = currency !== undefined ? silent.length === 1 && (totals.length > 1 || accounting === undefined || accounting === currency) : totals.length === 1 && (accounting === undefined || (stated.length === 1 && unit(stated[0]!) !== accounting))
  if (isClear) return currency !== undefined ? silent : totals
  for (const total of [...stated, ...silent]) amountOf(total).note("conflict")
  return []
}
export type ReadAmount = ReturnType<typeof amountIn>

/** The price of a line and the quantity it is for. If that is not clear or in another unit than the billed one, the price would be misread, so it is reported. */
export const priceOf = (price: At, baseQuantity: At, unit: string | undefined, amount: ReadAmount) => {
  const baseUnit = baseQuantity.one("@unitCode")
  const isSameUnit = baseUnit.peek === undefined || baseUnit.peek === unit
  if (isSameUnit && (baseQuantity.peek === undefined || decimal(baseQuantity.peek) !== undefined)) {
    baseUnit.token()
    return { unitPrice: amount(price), priceBaseQuantity: baseQuantity.as(decimal) }
  }
  price.note("conflict")
  if (isSameUnit) baseQuantity.as(decimal)
  else for (const at of [baseQuantity, baseUnit]) at.note("conflict")
  return { unitPrice: undefined, priceBaseQuantity: undefined }
}

/** Longer numbers are not compared; multiplying them could take very long. */
const MAX_DIGITS = 40
const givesAmount = (percent: string, base: string, amount: string) =>
  [percent, base, amount].every((n) => n.length <= MAX_DIGITS) && normalise(formatCents(cents(exact(base), exact(percent), { units: 100n, scale: 0 }))) === normalise(amount)

/**
 * InvoiceInput has either an amount or a percentage, from which createInvoice calculates the amount.
 * The percentage is only used if that gives the stated amount.
 */
export const adjustment = (at: { readonly amount: At; readonly percent: At; readonly base: At; readonly reason: At; readonly reasonCode: At }, amount: ReadAmount): Received<Adjustment> | undefined => {
  const about = { reason: at.reason.text(), reasonCode: at.reasonCode.token() }
  const stated = amount(at.amount)
  const percent = decimal(at.percent.peek ?? "")
  const base = decimal(at.base.peek ?? "")
  if (percent !== undefined && base !== undefined && (at.amount.peek === undefined || (stated !== undefined && givesAmount(percent, base, stated)))) {
    const baseAmount = amount(at.base)
    if (baseAmount !== undefined) return fields({ ...about, percent: at.percent.as(decimal), baseAmount })
  }
  at.percent.note(percent === undefined ? "unsupported-value" : "conflict")
  at.base.note(base === undefined ? "unsupported-value" : "conflict")
  return fields({ ...about, amount: stated })
}

/** What an invoice line may say about its VAT category besides the code. */
const CATEGORIES: Readonly<Record<Vat["category"], "rate" | "exemption" | "nothing">> = { S: "rate", Z: "nothing", E: "exemption", AE: "exemption", K: "exemption", G: "exemption", O: "exemption" }

/** The adjustments of one kind. Whether it is a charge is only taken if the rest gives one. */
export const adjustmentsOf = <A>(all: ReadonlyArray<At>, charge: boolean, indicatorOf: (at: At) => At, readOne: (at: At) => A | undefined) =>
  all.map((at) => {
    const indicator = indicatorOf(at.enter())
    const isCharge = boolean(indicator.peek ?? "")
    if (isCharge === undefined) indicator.as(boolean)
    if (isCharge !== charge) return undefined
    const result = readOne(at)
    if (result !== undefined) indicator.token()
    return result
  })

const isCategory = (code: string): code is Vat["category"] => Object.hasOwn(CATEGORIES, code)

/**
 * Reads the VAT category of lines and document-level adjustments. The reason for an exemption is
 * stated in the VAT breakdown, once for each category.
 */
export const vatWith = (breakdown: StatedTotals["vatBreakdown"]) => {
  /** Undefined for a category with several entries. */
  const entries = new Map<string | undefined, StatedTotals["vatBreakdown"][number] | undefined>()
  for (const entry of breakdown) entries.set(entry.category, entries.has(entry.category) ? undefined : entry)
  return (at: { readonly category: At; readonly rate: At; readonly reason: At; readonly reasonCode: At }): ReceivedVat | undefined => {
    const category = at.category.as((code) => (isCategory(code) ? code : undefined))
    if (category === undefined) return undefined
    if (CATEGORIES[category] === "rate") return fields({ category, rate: at.rate.as(decimal) }) as ReceivedVat
    // The other categories have no field for the rate, because it is always 0.
    at.rate.expect((rate) => /^[+-]?[0.]+$/.test(rate) && decimal(rate) !== undefined, "conflict")
    if (CATEGORIES[category] === "nothing") return { category } as ReceivedVat
    const entry = entries.get(category)
    return fields({ category, exemptionReason: at.reason.text() ?? entry?.exemptionReason, exemptionCode: at.reasonCode.token() ?? entry?.exemptionCode }) as ReceivedVat
  }
}

/** An IBAN with correct check digits (ISO 13616), as written. */
export const iban = (value: string): string | undefined => {
  const compact = value.replace(/\s+/g, "")
  if (!/^[A-Z]{2}(?:0[2-9]|[1-8]\d|9[0-8])[A-Z0-9]{11,30}$/.test(compact)) return undefined
  let rest = 0
  for (const c of compact.slice(4) + compact.slice(0, 4)) {
    const n = parseInt(c, 36)
    rest = (rest * (n > 9 ? 100 : 10) + n) % 97
  }
  return rest === 1 ? value : undefined
}

/** ISO 9362 */
export const bic = (value: string): string | undefined => (/^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(value) ? value : undefined)

/** An identifier of this kind. Others have no field. A scheme next to it must say the same. */
const ofKind = (at: At, kind: "IBAN" | "BIC") => {
  const scheme = at.one("@schemeID")
  if (scheme.peek !== undefined && scheme.peek.toUpperCase() !== kind) {
    at.note("conflict")
    return undefined
  }
  const id = at.as(kind === "IBAN" ? iban : bic)
  if (id !== undefined) scheme.token()
  return id
}

// Codes of UNTDID 4461.
/** A credit transfer, or a payment to a bank account if the document has its IBAN. */
const isTransfer = (code: string | undefined, account: At) => code === "30" || code === "58" || (code === "42" && iban(account.peek ?? "") !== undefined)
/** Cash, cheques and drafts, cards, bills and promissory notes, clearing: an account contradicts them. */
const NO_ACCOUNT = new Set("10 20 21 22 23 24 25 26 44 48 54 55 60 61 62 63 64 65 66 67 70 74 75 76 77 78 91 92 97".split(" "))

export interface PaymentAt {
  readonly code: At
  readonly text: At
  readonly reference: At
  readonly iban: At
  readonly bic: At
  /** The document calls it a BIC. Otherwise it only is one next to an IBAN. */
  readonly bicIsNamed: boolean
  readonly accountName: At
  readonly mandateId: At
  /** Only a party that collects by direct debit has one. */
  readonly creditorId: At
  readonly debtorIban: At
}

const creditor = (at: At) => {
  const id = at.token()
  if (id !== undefined) at.one("@schemeID").expect(equals("SEPA"))
  return id
}

/** The method is what the code says, never what the accounts suggest. */
export const payment = (at: PaymentAt): ReceivedPayment | undefined => {
  const code = at.code.peek
  if (code === "59") {
    at.code.token()
    return { method: "sepa-direct-debit", ...fields({ mandateId: at.mandateId.token(), creditorId: creditor(at.creditorId), debtorIban: ofKind(at.debtorIban, "IBAN"), reference: at.reference.token() }) }
  }
  if (isTransfer(code, at.iban)) {
    const account = ofKind(at.iban, "IBAN")
    const isBic = account !== undefined || at.bicIsNamed || at.bic.look("@schemeID").peek !== undefined
    if (!isBic) at.bic.note("unsupported-value")
    return { method: "transfer", ...fields({ code: at.code.token(), iban: account, bic: isBic ? ofKind(at.bic, "BIC") : undefined, accountName: at.accountName.text(), reference: at.reference.token() }) }
  }
  if (code !== undefined && NO_ACCOUNT.has(code)) for (const account of [at.iban, at.bic, at.accountName]) account.note("conflict")
  const other = fields({ code: at.code.token(), text: at.text.text(), reference: at.reference.token() })
  return other && { method: "other", ...other }
}
