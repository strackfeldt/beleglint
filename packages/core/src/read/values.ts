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
 * object has one currency for all.
 */
export const amountIn =
  (currency: string | undefined) =>
  (at: At): string | undefined => {
    const unit = at.one("@currencyID")
    if (currency !== undefined && unit.peek !== undefined && unit.peek !== currency) {
      at.note("conflict")
      return undefined
    }
    const value = at.as(decimal)
    if (value !== undefined) unit.expect(equals(currency))
    return value
  }
export type ReadAmount = ReturnType<typeof amountIn>

/** The price of a line and the quantity it is for. A price for another unit than the billed one would be misread, so it is reported. */
export const priceOf = (price: At, baseQuantity: At, unit: string | undefined, amount: ReadAmount) => {
  const baseUnit = baseQuantity.one("@unitCode")
  if (unit !== undefined && baseUnit.peek !== undefined && baseUnit.peek !== unit) {
    for (const at of [price, baseQuantity, baseUnit]) at.note("conflict")
    return { unitPrice: undefined, priceBaseQuantity: undefined }
  }
  baseUnit.expect(equals(unit), "conflict")
  return { unitPrice: amount(price), priceBaseQuantity: baseQuantity.as(decimal) }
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

const isCategory = (code: string): code is Vat["category"] => Object.hasOwn(CATEGORIES, code)

/**
 * Reads the VAT category of lines and document-level adjustments. The reason for an exemption is
 * stated in the VAT breakdown, once for each category.
 */
export const vatWith =
  (breakdown: StatedTotals["vatBreakdown"]) =>
  (at: { readonly category: At; readonly rate: At; readonly reason: At; readonly reasonCode: At }): ReceivedVat | undefined => {
    const category = at.category.as((code) => (isCategory(code) ? code : undefined))
    if (category === undefined) return undefined
    if (CATEGORIES[category] === "rate") return fields({ category, rate: at.rate.as(decimal) }) as ReceivedVat
    // The other categories have no field for the rate, because it is always 0.
    at.rate.expect((rate) => /^[+-]?[0.]+$/.test(rate) && decimal(rate) !== undefined, "conflict")
    if (CATEGORIES[category] === "nothing") return { category } as ReceivedVat
    const entries = breakdown.filter((entry) => entry.category === category)
    const entry = entries.length === 1 ? entries[0] : undefined
    return fields({ category, exemptionReason: at.reason.text() ?? entry?.exemptionReason, exemptionCode: at.reasonCode.token() ?? entry?.exemptionCode }) as ReceivedVat
  }

/** Codes of UNTDID 4461 for payments that do not go to an account: cash, cheques and drafts, cards, bills and promissory notes, clearing. */
const NO_TRANSFER = new Set("10 20 21 22 23 24 25 26 44 48 54 55 60 61 62 63 64 65 66 67 70 74 75 76 77 78 91 92 97".split(" "))

export interface PaymentAt {
  readonly code: At
  readonly text: At
  readonly reference: At
  readonly iban: At
  readonly bic: At
  readonly accountName: At
  readonly mandateId: At
  /** Only a party that collects by direct debit has one. */
  readonly creditorId: At | undefined
  readonly debtorIban: At
}

const creditor = (at: At | undefined) => {
  const id = at?.token()
  if (id !== undefined) at!.one("@schemeID").expect(equals("SEPA"))
  return id
}

export const payment = (at: PaymentAt): ReceivedPayment | undefined => {
  const code = at.code.peek
  if (code === "59" || code === "49" || (code === undefined && at.mandateId.peek !== undefined)) {
    // createInvoice writes 59.
    at.code.expect(equals("59"), "unsupported-value")
    return { method: "sepa-direct-debit", ...fields({ mandateId: at.mandateId.token(), creditorId: creditor(at.creditorId), debtorIban: at.debtorIban.token(), reference: at.reference.token() }) }
  }
  if (code === "30" || code === "58" || (at.iban.peek !== undefined && !NO_TRANSFER.has(code ?? "")))
    return { method: "transfer", ...fields({ code: at.code.token(), iban: at.iban.token(), bic: at.bic.token(), accountName: at.accountName.text(), reference: at.reference.token() }) }
  if (NO_TRANSFER.has(code ?? "")) for (const account of [at.iban, at.bic, at.accountName]) account.note("conflict")
  const other = fields({ code: at.code.token(), text: at.text.text(), reference: at.reference.token() })
  return other && { method: "other", ...other }
}
