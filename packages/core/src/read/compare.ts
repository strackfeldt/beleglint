// Whether two documents state the same invoice. Used after a conversion: createInvoice calculates the
// totals itself and has defaults for some missing fields, so an empty `unmapped` is not enough.
import { normalise } from "../create/decimal.ts"
import type { ReadResult } from "./types.ts"

export interface Difference {
  /** Where in the first ReadResult, e.g. `["invoice", "lines", 0, "unitPrice"]`, or in the second if only that has it. */
  readonly path: ReadonlyArray<string | number>
  /** Value in the first and in the second document; missing if it has none. */
  readonly before?: unknown
  readonly after?: unknown
}

const DECIMALS = new Set("quantity unitPrice grossPrice priceDiscount priceBaseQuantity rate percent amount baseAmount prepaidAmount roundingAmount net taxable tax lineTotal allowances charges vat gross prepaid rounding due".split(" "))
/** createInvoice leaves these out if there is nothing to state, which is the same as stating 0. No other missing value is. */
const ZERO_IF_MISSING = new Set("rate allowances charges prepaid rounding prepaidAmount roundingAmount priceDiscount".split(" "))
const IBANS = new Set(["iban", "debtorIban"])

/** The same text for values that mean the same. */
const meaning = (key: string | number | undefined, value: unknown): unknown => {
  if (value !== undefined && typeof value !== "string") return value
  if (IBANS.has(String(key))) return value?.replace(/\s+/g, "")
  if (!DECIMALS.has(String(key))) return value
  if (value === undefined && !ZERO_IF_MISSING.has(String(key))) return undefined
  const text = normalise(value ?? "0")
  return text === "-0" ? "0" : text
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null

const compare = (before: unknown, after: unknown, path: ReadonlyArray<string | number>, found: Difference[]) => {
  if (before instanceof Uint8Array && after instanceof Uint8Array) {
    if (before.length === after.length && before.every((byte, i) => byte === after[i])) return
  } else if (isObject(before) && isObject(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) compare(before[key], after[key], [...path, Array.isArray(before) ? Number(key) : key], found)
    return
  } else if (meaning(path.at(-1), before) === meaning(path.at(-1), after)) return
  found.push({ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) })
}

type Breakdown = ReadResult["totals"]["vatBreakdown"]

/** The order of the VAT breakdown says nothing, so entries are compared by category and rate. */
const compareBreakdown = (before: Breakdown, after: Breakdown, found: Difference[]) => {
  const keyOf = ({ category = "", rate = "0" }: Breakdown[number]) => `${category} ${normalise(rate)}`
  const rows = new Map<string, number[]>()
  // Reversed, so that `pop` gives the first one.
  for (let i = after.length - 1; i >= 0; i--) {
    const key = keyOf(after[i]!)
    const same = rows.get(key)
    if (same) same.push(i)
    else rows.set(key, [i])
  }
  const path = (i: number) => ["totals", "vatBreakdown", i]
  before.forEach((entry, i) => {
    const row = rows.get(keyOf(entry))?.pop()
    if (row === undefined) found.push({ path: path(i), before: entry })
    else compare(entry, after[row], path(i), found)
  })
  for (const i of [...rows.values()].flat().sort((a, b) => a - b)) found.push({ path: path(i), after: after[i] })
}

/** CII cannot state whose creditor identifier it is. Without a payee, it can only be the seller's. */
const withOwner = (invoice: ReadResult["invoice"]): ReadResult["invoice"] => {
  const { payment, payee } = invoice
  if (payee || payment?.method !== "sepa-direct-debit" || payment.creditorId === undefined || payment.creditorIdOwner !== undefined) return invoice
  return { ...invoice, payment: { ...payment, creditorId: payment.creditorId, creditorIdOwner: "seller" } }
}

/**
 * Everything in which two documents differ, after reading both; empty if they state the same invoice.
 * Compares `invoice` and `totals`. Content in `unmapped` always counts as a difference, because it
 * cannot be compared. `document` is not compared: another syntax or specification is the purpose of
 * a conversion.
 */
export const compareInvoices = (before: ReadResult, after: ReadResult): ReadonlyArray<Difference> => {
  const found: Difference[] = []
  const { vatBreakdown, ...totals } = before.totals
  const { vatBreakdown: otherBreakdown, ...otherTotals } = after.totals
  compare({ invoice: withOwner(before.invoice), totals }, { invoice: withOwner(after.invoice), totals: otherTotals }, [], found)
  compareBreakdown(vatBreakdown, otherBreakdown, found)
  before.unmapped.forEach((content, i) => found.push({ path: ["unmapped", i], before: content }))
  after.unmapped.forEach((content, i) => found.push({ path: ["unmapped", i], after: content }))
  return found
}
