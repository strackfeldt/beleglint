// Whether two documents state the same invoice. Used after a conversion: createInvoice calculates the
// totals itself and has defaults for some missing fields, so an empty `unmapped` is not enough.
import { inParts } from "../fast/text.ts"
import { normalise } from "../create/decimal.ts"
import { discountMeaning, discountSentence } from "../create/discounts.ts"
import { lines } from "../create/tree.ts"
import type { ReadResult } from "./types.ts"

export interface Difference {
  /** Where in the first ReadResult, e.g. `["invoice", "lines", 0, "unitPrice"]`, or in the second if only that has it. */
  readonly path: ReadonlyArray<string | number>
  /** Value in the first and in the second document; missing if it has none. */
  readonly before?: unknown
  readonly after?: unknown
}

const DECIMALS = new Set("quantity unitPrice grossPrice priceDiscount priceBaseQuantity rate percent amount baseAmount days prepaidAmount roundingAmount net taxable tax lineTotal allowances charges vat gross prepaid rounding due".split(" "))
/** createInvoice leaves these out if there is nothing to state, which is the same as stating 0. No other missing value is, except for the rate of `RATELESS`. */
const ZERO_IF_MISSING = new Set("allowances charges prepaid rounding prepaidAmount roundingAmount priceDiscount".split(" "))
/** VAT categories that always have the rate 0. */
const RATELESS = new Set(["Z", "E", "AE", "K", "G", "O"])
const IBANS = new Set(["iban", "debtorIban"])

/** The same text for values that mean the same. */
const meaning = (key: string | number | undefined, value: unknown): unknown => {
  if (value !== undefined && typeof value !== "string") return value
  if (IBANS.has(String(key))) return value === undefined ? undefined : inParts(value, (part) => part.split(/\s+/).join(""))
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

/** Takes the rows with the same key out of `after`, in their order, one for each of `before`. */
const pairs = (before: ReadonlyMap<number, string>, after: ReadonlyMap<number, string>): ReadonlyArray<readonly [number, number]> => {
  const rows = new Map<string, number[]>()
  // Reversed, so that `pop` gives the first one.
  for (const [i, key] of [...after].reverse()) {
    const same = rows.get(key)
    if (same) same.push(i)
    else rows.set(key, [i])
  }
  return [...before].flatMap(([i, key]) => {
    const row = rows.get(key)?.pop()
    return row === undefined ? [] : [[i, row] as const]
  })
}

/** The order of the VAT breakdown says nothing, so entries are compared by category and rate, after those that are the same in everything. */
const compareBreakdown = (before: Breakdown, after: Breakdown, found: Difference[]) => {
  const complete = (entry: Breakdown[number]) => (entry.rate === undefined && RATELESS.has(entry.category ?? "") ? { ...entry, rate: "0" } : entry)
  const [left, right] = [before.map(complete), after.map(complete)]
  const everything = (entry: Breakdown[number]) => JSON.stringify(Object.entries(entry).map(([key, value]) => [key, meaning(key, value)]).sort(([a], [b]) => (a! < b! ? -1 : 1)))
  const kind = ({ category, rate }: Breakdown[number]) => JSON.stringify([category, meaning("rate", rate)])
  const open = [new Set(left.keys()), new Set(right.keys())] as const
  const path = (i: number) => ["totals", "vatBreakdown", i]
  for (const keyOf of [everything, kind]) {
    const keys = (entries: Breakdown, rows: ReadonlySet<number>) => new Map([...rows].map((i) => [i, keyOf(entries[i]!)] as const))
    for (const [i, row] of pairs(keys(left, open[0]), keys(right, open[1]))) {
      open[0].delete(i)
      open[1].delete(row)
      if (keyOf === kind) compare(left[i], right[row], path(i), found)
    }
  }
  for (const i of open[0]) found.push({ path: path(i), before: before[i] })
  for (const i of open[1]) found.push({ path: path(i), after: after[i] })
}

/** What the root element says about the kind of document. CII has one for all. */
const rootOf = ({ document: { syntax } }: ReadResult) => (syntax === "cii" ? undefined : syntax)

/** CII cannot state whose creditor identifier it is. Without a payee, it can only be the seller's. */
const withOwner = (invoice: ReadResult["invoice"]): ReadResult["invoice"] => {
  const { payment, payee } = invoice
  if (payee || payment?.method !== "sepa-direct-debit" || payment.creditorId === undefined || payment.creditorIdOwner !== undefined) return invoice
  return { ...invoice, payment: { ...payment, creditorId: payment.creditorId, creditorIdOwner: "seller" } }
}

/** An invoice whose text has a discount of the other one in the words of createInvoice, with this discount as a field instead. */
const withSentences = (result: ReadResult, { invoice: { paymentDiscounts, issueDate, currency }, totals: { due } }: ReadResult): ReadResult => {
  const { invoice } = result
  if (!paymentDiscounts?.length || invoice.paymentTerms === undefined || issueDate === undefined) return result
  const rest = lines(invoice.paymentTerms).split("\n")
  const found = paymentDiscounts.filter((d) => {
    if (d.percent === undefined || (d.days === undefined && d.until === undefined)) return false
    const at = rest.lastIndexOf(discountSentence(d, issueDate, due, currency ?? ""))
    if (at >= 0) rest.splice(at, 1)
    return at >= 0
  })
  if (!found.length) return result
  const { paymentTerms: _, ...others } = invoice
  const text = rest.join("\n").trimEnd()
  return { ...result, invoice: { ...others, ...(text ? { paymentTerms: text } : {}), paymentDiscounts: [...(invoice.paymentDiscounts ?? []), ...found] } }
}

/** A discount can end after some days or on a date, and state amounts that follow from the others. If all mean the same, they are left out. */
const withoutSame = (was: ReadResult, is: ReadResult): readonly [ReadResult["invoice"], ReadResult["invoice"]] => {
  const [before, after] = [withSentences(was, is), withSentences(is, was)]
  const meaning = ({ invoice, totals }: ReadResult) => (invoice.paymentDiscounts ?? []).map((d) => discountMeaning(d, invoice.issueDate, totals.due)).sort().join()
  if (meaning(before) !== meaning(after)) return [was.invoice, is.invoice]
  const { paymentDiscounts: _, ...left } = before.invoice
  const { paymentDiscounts: _after, ...right } = after.invoice
  return [left, right]
}

/**
 * Everything in which two documents differ, after reading both; empty if they state the same invoice.
 * Compares `invoice` and `totals`. Content in `unmapped` always counts as a difference, because it
 * cannot be compared. `document` is not compared, because another syntax or specification is the purpose
 * of a conversion; only without a type code, the root element has to be the same.
 */
export const compareInvoices = (before: ReadResult, after: ReadResult): ReadonlyArray<Difference> => {
  const found: Difference[] = []
  const { vatBreakdown, ...totals } = before.totals
  const { vatBreakdown: otherBreakdown, ...otherTotals } = after.totals
  const [invoice, other] = withoutSame(before, after)
  compare({ invoice: withOwner(invoice), totals }, { invoice: withOwner(other), totals: otherTotals }, [], found)
  compareBreakdown(vatBreakdown, otherBreakdown, found)
  // Without a type code, only the root tells an invoice from a credit note.
  if (before.invoice.typeCode === undefined && after.invoice.typeCode === undefined && rootOf(before) !== rootOf(after)) found.push({ path: ["document", "syntax"], before: before.document.syntax, after: after.document.syntax })
  before.unmapped.forEach((content, i) => found.push({ path: ["unmapped", i], before: content }))
  after.unmapped.forEach((content, i) => found.push({ path: ["unmapped", i], after: content }))
  return found
}
