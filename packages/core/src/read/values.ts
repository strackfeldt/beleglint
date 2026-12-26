// What both syntaxes have in common: values and the parts of an invoice that need more than copying.
import { inParts } from "../fast/text.ts"
import { TRANSFER_CODES } from "../create/codes.ts"
import { cents, exact, format, formatCents, fromCents, minus, normalise } from "../create/decimal.ts"
import type { Adjustment, TaxCurrency, Vat } from "../create/types.ts"
import type { At } from "./cursor.ts"
import type { Received, ReceivedBankAccount, ReceivedPayment, ReceivedVat, StatedTotals } from "./types.ts"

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
 * Which totals of a tax are in the currency of the invoice, and which in that of the tax declaration
 * (BT-111). Without a currency, a total only counts if it cannot be the other one.
 */
export const totalsIn = (currency: string | undefined, accounting: string | undefined, totals: ReadonlyArray<At>, amountOf: (total: At) => At): { readonly own: ReadonlyArray<At>; readonly converted: ReadonlyArray<At> } => {
  const unit = (total: At) => amountOf(total).look("@currencyID").peek
  const isForeign = (total: At) => currency !== undefined && unit(total) !== undefined && unit(total) !== currency
  const converted = totals.filter((total) => isForeign(total) && unit(total) === accounting)
  const isConverted = new Set(converted)
  for (const total of totals) if (isForeign(total) && !isConverted.has(total)) amountOf(total).note("conflict", "BT-111")
  const stated = totals.filter((total) => unit(total) !== undefined && !isForeign(total))
  const silent = totals.filter((total) => unit(total) === undefined)
  if (currency !== undefined && stated.length) return { own: stated, converted }
  const isClear = currency !== undefined ? silent.length === 1 && (totals.length > 1 || accounting === undefined || accounting === currency) : totals.length === 1 && (accounting === undefined || (stated.length === 1 && unit(stated[0]!) !== accounting))
  if (isClear) return { own: currency !== undefined ? silent : totals, converted }
  for (const total of [...stated, ...silent]) amountOf(total).note("conflict")
  return { own: [], converted }
}
export type ReadAmount = ReturnType<typeof amountIn>

/** The VAT total in the currency of the tax declaration. If that is the currency of the invoice, there is no other total and no field. */
export const taxCurrency = (code: At, currency: string | undefined, total: At): Received<TaxCurrency> | undefined => {
  if (code.isClear && code.peek === currency) {
    code.note("unsupported-value")
    return undefined
  }
  const accounting = code.token()
  return fields<Received<TaxCurrency>>({ currency: accounting, vat: accounting === undefined ? undefined : amountIn(accounting, total)(total) })
}

export interface PriceAt {
  readonly net: At
  readonly baseQuantity: At
  readonly gross: At
  /** CII states the quantity for both prices. */
  readonly grossBaseQuantity?: At
  readonly discount: At
  /** Says that the discount is one, and no surcharge. */
  readonly indicator: At
}

/**
 * The prices of a line and the quantity they are for. If that is not clear or in another unit than
 * the billed one, a price would be misread, so it is reported.
 */
export const priceOf = (at: PriceAt, unit: string | undefined, amount: ReadAmount) => {
  const unitOf = (quantity: At) => quantity.one("@unitCode")
  const isSameUnit = (quantity: At) => [undefined, unit].includes(unitOf(quantity).peek)
  const isClear = (quantity: At) => isSameUnit(quantity) && (quantity.peek === undefined || decimal(quantity.peek) !== undefined)
  const report = (quantity: At) => {
    if (isSameUnit(quantity) && !isClear(quantity)) quantity.as(decimal)
    else for (const part of [quantity, unitOf(quantity)]) part.note("conflict")
  }
  const { net, baseQuantity, gross, grossBaseQuantity, discount, indicator } = at
  if (!isClear(baseQuantity)) {
    for (const price of [net, gross, discount]) price.note("conflict")
    report(baseQuantity)
    if (grossBaseQuantity) report(grossBaseQuantity)
    return { unitPrice: undefined, priceBaseQuantity: undefined, grossPrice: undefined, priceDiscount: undefined }
  }
  const result = { unitPrice: amount(net), priceBaseQuantity: baseQuantity.as(decimal) }
  unitOf(baseQuantity).token()

  const valueOf = (quantity: At) => normalise(decimal(quantity.peek ?? "") ?? "1")
  const isForSame = !grossBaseQuantity || (isClear(grossBaseQuantity) && valueOf(grossBaseQuantity) === valueOf(baseQuantity))
  const isDiscount = boolean(indicator.peek ?? "") === false
  if (!isForSame || (!isDiscount && (discount.peek !== undefined || indicator.peek !== undefined))) {
    for (const part of [gross, discount]) part.note("conflict")
    grossBaseQuantity?.note("conflict")
    return { ...result, grossPrice: undefined, priceDiscount: undefined }
  }
  const [grossPrice, priceDiscount] = [amount(gross), amount(discount)]
  if (grossPrice !== undefined && grossBaseQuantity) {
    grossBaseQuantity.as(decimal)
    unitOf(grossBaseQuantity).token()
  }
  if (grossPrice !== undefined || priceDiscount !== undefined) indicator.token()
  return { ...result, grossPrice, priceDiscount }
}

/** Longer numbers are not compared; multiplying them could take very long. */
const MAX_DIGITS = 40
const givesAmount = (percent: string, base: string, amount: string) =>
  [percent, base, amount].every((n) => n.length <= MAX_DIGITS) && normalise(formatCents(cents(exact(base), exact(percent), { units: 100n, scale: 0 }))) === normalise(amount)

/**
 * InvoiceInput has either an amount or a percentage, from which createInvoice calculates the amount.
 * The percentage is only used if the document states the amount, too, and it is the same.
 */
export const adjustment = (at: { readonly amount: At; readonly percent: At; readonly base: At; readonly reason: At; readonly reasonCode: At }, amount: ReadAmount): Received<Adjustment> | undefined => {
  const about = { reason: at.reason.text(), reasonCode: at.reasonCode.token() }
  const stated = amount(at.amount)
  const percent = decimal(at.percent.peek ?? "")
  const base = decimal(at.base.peek ?? "")
  if (percent !== undefined && base !== undefined && stated !== undefined && givesAmount(percent, base, stated)) {
    const baseAmount = amount(at.base)
    if (baseAmount !== undefined) return fields({ ...about, percent: at.percent.as(decimal), baseAmount })
  }
  at.percent.note(percent === undefined ? "unsupported-value" : "conflict")
  at.base.note(base === undefined ? "unsupported-value" : "conflict")
  return fields({ ...about, amount: stated })
}

const HAS_RATE = (category: string) => !isCategory(category) || CATEGORIES[category] === "rate"
/** The VAT of an entry, with any code that the document states. */
interface StatedVat {
  readonly category?: string | undefined
  readonly rate?: string | undefined
}
/** What a VAT entry is about; undefined if the document does not say. */
const kindOfVat = ({ category, rate }: StatedVat): string | undefined => {
  if (category === undefined) return undefined
  if (!HAS_RATE(category)) return category
  return rate === undefined || rate.length > MAX_DIGITS ? undefined : `${category} ${normalise(rate)}`
}

/**
 * What was paid before. With split payment (category B), the stated amount includes the VAT that the
 * buyer pays to the tax office, while InvoiceInput has the rest. That is only read if nothing is left
 * open: the VAT breakdown must have one entry for each category and rate of `parts`, which are all
 * lines, allowances and charges, and the VAT total and the amount due must confirm the amounts.
 * Without split payment, the categories must say that there is none. The stated amount is in the
 * totals in any case.
 */
export const prepaidAmount = ({ prepaid, vat: total, gross, rounding, due }: Omit<StatedTotals, "lines" | "vatBreakdown">, breakdown: StatedTotals["vatBreakdown"], parts: ReadonlyArray<{ readonly vat?: StatedVat | undefined }>): string | undefined => {
  if (prepaid === undefined) return undefined
  const split = breakdown.filter((entry) => entry.category === "B")
  if (!split.length) {
    const isKnown = (breakdown.length > 0 && breakdown.every((entry) => entry.category !== undefined)) || parts.every(({ vat }) => vat)
    return isKnown && !parts.some(({ vat }) => vat?.category === "B") ? prepaid : undefined
  }
  const stated = breakdown.map(kindOfVat)
  const used = new Set(parts.map(({ vat }) => vat && kindOfVat(vat)))
  if (stated.includes(undefined) || used.has(undefined) || stated.length !== used.size || stated.some((kind) => !used.has(kind)) || new Set(stated).size !== stated.length) return undefined
  if (gross === undefined || due === undefined || [prepaid, gross, due, rounding ?? ""].some((n) => n.length > MAX_DIGITS)) return undefined
  // An entry that is missing or stated twice would be missing or counted twice here, too.
  if (total === undefined || total.length > MAX_DIGITS || breakdown.some(({ tax }) => tax === undefined || tax.length > MAX_DIGITS)) return undefined
  if (breakdown.reduce((left, { tax }) => minus(left, exact(tax!)), exact(total)).units !== 0n) return undefined
  let rest = exact(prepaid)
  for (const { rate, taxable, tax } of split) {
    if (rate === undefined || taxable === undefined || tax === undefined || !givesAmount(rate, taxable, tax)) return undefined
    rest = minus(rest, exact(tax))
  }
  const expected = minus(minus(exact(gross), exact(prepaid)), minus(fromCents(0n), exact(rounding ?? "0")))
  if (minus(expected, exact(due)).units !== 0n || rest.units === 0n) return undefined
  return rest.scale > 2 ? format(rest) : formatCents(cents(rest))
}

/** What an invoice line may say about its VAT category besides the code. */
const CATEGORIES: Readonly<Record<Vat["category"], "rate" | "exemption" | "nothing">> = { S: "rate", Z: "nothing", E: "exemption", AE: "exemption", K: "exemption", G: "exemption", O: "exemption", L: "rate", M: "rate", B: "rate" }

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

/** The countries with IBANs, and how long those are (IBAN registry, ISO 13616). */
const IBAN_LENGTHS: ReadonlyMap<string, number> = new Map(
  "AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30"
    .split(" ")
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
)

/** An IBAN of the right length with correct check digits (ISO 13616), as written. */
export const iban = (value: string): string | undefined => {
  const compact = inParts(value, (part) => part.split(/\s+/).join(""))
  if (!/^[A-Z]{2}(?:0[2-9]|[1-8]\d|9[0-8])[A-Z0-9]{11,30}$/.test(compact) || compact.length !== IBAN_LENGTHS.get(compact.slice(0, 2))) return undefined
  let rest = 0
  for (const c of compact.slice(4) + compact.slice(0, 4)) {
    const n = parseInt(c, 36)
    rest = (rest * (n > 9 ? 100 : 10) + n) % 97
  }
  return rest === 1 ? value : undefined
}

/** ISO 9362 */
export const bic = (value: string): string | undefined => (/^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(value) ? value : undefined)

/** An identifier of this kind. A scheme next to it must say the same. */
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

export interface AccountAt {
  /** In UBL, the number of any account. */
  readonly iban: At
  /** Where CII has the number of an account without an IBAN. */
  readonly proprietary?: At
  readonly bic: At
  /** The document calls it a BIC. Otherwise it only is one next to an account. */
  readonly bicIsNamed: boolean
  readonly name: At
}
export interface MeansAt {
  readonly code: At
  readonly text: At
  readonly reference: At
  readonly account: AccountAt
  readonly cardNumber: At
  readonly cardholder: At
  /** The schema of UBL requires it, so createInvoice writes "NA". */
  readonly cardNetwork?: At
  readonly mandateId: At
  readonly debtorIban: At
}

/**
 * The number of an account that clearly has no IBAN: up to 19 digits, maybe grouped. With a letter it
 * could be a damaged IBAN, and so it could if the country is missing or became digits. Money would go
 * to the wrong account, so such numbers are reported, even if some of them are right.
 */
const domestic = (value: string): string | undefined => {
  if (value.length > MAX_DIGITS || !/^\d(?:[\d\s./-]*\d)?$/.test(value)) return undefined
  const digits = value.replace(/\D/g, "")
  if (digits.length > 19) return undefined
  for (const [country, length] of IBAN_LENGTHS)
    for (const instead of [0, 1, 2]) if (digits.length - instead === length - 2 && iban(country + digits.slice(instead)) !== undefined) return undefined
  return value
}

const isDomestic = (at: At) => at.isClear && domestic(at.peek!) !== undefined

/** What kind of account number the document clearly states. SEPA knows accounts by their IBAN only. */
const kindOf = ({ iban: at, proprietary }: AccountAt, isSepa: boolean): "iban" | "accountId" | undefined => {
  const scheme = at.look("@schemeID").peek
  if (at.isClear && iban(at.peek!) !== undefined && (scheme === undefined || scheme.toUpperCase() === "IBAN")) return "iban"
  if (isSepa) return undefined
  if (proprietary) return at.peek === undefined && isDomestic(proprietary) ? "accountId" : undefined
  return isDomestic(at) && scheme === undefined ? "accountId" : undefined
}

/** Names of Swedish clearing systems, stated in the place of the bank. By their form they could be BICs. */
const CLEARING = ["BANKGIRO", "PLUSGIRO"]

/** The account with its bank and owner. What is not clear is reported. */
const account = (at: AccountAt, isSepa: boolean): ReceivedBankAccount | undefined => {
  const kind = kindOf(at, isSepa)
  const id = kind === "iban" ? { iban: ofKind(at.iban, "IBAN") } : kind === "accountId" ? { accountId: (at.proprietary ?? at.iban).token() } : undefined
  if (!id) {
    ofKind(at.iban, "IBAN")
    if (at.proprietary) at.proprietary.note(isSepa ? "conflict" : at.proprietary.isClear && !isDomestic(at.proprietary) ? "unsupported-value" : "no-field")
  }
  const isBic = kind === "iban" || at.bicIsNamed || at.bic.look("@schemeID").peek !== undefined || (kind === "accountId" && !CLEARING.includes(at.bic.peek ?? ""))
  if (!isBic) at.bic.note("unsupported-value")
  return fields({ ...id, bic: isBic ? ofKind(at.bic, "BIC") : undefined, accountName: at.name.text() }) as ReceivedBankAccount | undefined
}

// Codes of UNTDID 4461.
const TRANSFER: ReadonlySet<string> = new Set(TRANSFER_CODES)
const CARD = new Set(["48", "54", "55"])
/** Cash, cheques and drafts, cards, bills and promissory notes, clearing: an account contradicts them. */
const NO_ACCOUNT = new Set("10 20 21 22 23 24 25 26 44 48 54 55 60 61 62 63 64 65 66 67 70 74 75 76 77 78 91 92 97".split(" "))

const creditor = (at: At) => {
  const id = at.token()
  if (id !== undefined) at.one("@schemeID").expect(equals("SEPA"))
  return id
}

/** Only the last digits may be on an invoice; anything else is not what the field is for. */
const cardNumber = (value: string) => (/^\d{4,6}$/.test(value) ? value : undefined)

/**
 * The method is what the code says, never what the details suggest. The details only decide between a
 * method with fields for them and "other", which says the same without details.
 *
 * The first payment means count; `others` only add accounts to a transfer. `creditorIds` are those of the seller and the payee, or one whose owner the document does not state.
 */
export const payment = (first: At, others: ReadonlyArray<At>, read: (means: At) => MeansAt, creditorIds: { readonly seller?: At; readonly payee?: At; readonly unknown?: At }): ReceivedPayment | undefined => {
  const at = read(first)
  const { code, text, reference } = at
  const stated = code.peek ?? ""
  const shared = () => ({ code: code.token(), text: text.text(), reference: reference.token() })
  const noAccount = () => {
    if (NO_ACCOUNT.has(stated)) for (const detail of [at.account.iban, at.account.proprietary, at.account.bic, at.account.name]) detail?.note("conflict")
  }

  const owners = (["seller", "payee", "unknown"] as const).filter((owner) => creditorIds[owner]?.peek !== undefined)
  if (stated === "59" || (stated === "49" && (owners.length || at.mandateId.peek !== undefined || at.debtorIban.peek !== undefined))) {
    // Two identifiers do not say which one is used.
    const owner = owners.length === 1 ? owners[0]! : undefined
    const creditorId = owner && creditor(creditorIds[owner]!)
    const creditorIdOwner = creditorId === undefined || owner === "unknown" ? undefined : owner
    return { method: "sepa-direct-debit", ...fields({ ...shared(), mandateId: at.mandateId.token(), creditorId, creditorIdOwner, debtorIban: ofKind(at.debtorIban, "IBAN") }) } as ReceivedPayment
  }

  if (CARD.has(stated) && (at.cardNumber.peek !== undefined || at.cardholder.peek !== undefined)) {
    noAccount()
    at.cardNetwork?.expect(equals("NA"))
    return { method: "card", ...fields({ ...shared(), cardNumber: at.cardNumber.as(cardNumber), cardholder: at.cardholder.text() }) }
  }

  const isSepa = stated === "58"
  const kind = TRANSFER.has(stated) ? kindOf(at.account, isSepa) : undefined
  if (stated === "30" || isSepa || kind) {
    const further = kind && others.flatMap((means) => {
      const next = read(means)
      // Another code or reference is another way to pay, not another account. Two unclear references are not the same.
      const isSameReference = next.reference.peek === reference.peek && (reference.peek === undefined || reference.isClear)
      if (next.code.peek !== stated || !isSameReference || !kindOf(next.account, isSepa)) return []
      means.enter()
      next.code.token()
      next.reference.token()
      return [account(next.account, isSepa)]
    })
    return { method: "transfer", ...fields({ ...shared(), ...account(at.account, isSepa), furtherAccounts: list(further ?? []) }) } as ReceivedPayment
  }
  if (TRANSFER.has(stated)) ofKind(at.account.iban, "IBAN")
  noAccount()
  const other = fields(shared())
  return other && { method: "other", ...other }
}
