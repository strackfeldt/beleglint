// Whether two documents state the same invoice. Used after a conversion: createInvoice calculates the
// totals itself and has defaults for some missing fields, so an empty `unmapped` is not enough.
import { normalise } from "../create/decimal.ts"
import type { ReadResult } from "./types.ts"

export interface Difference {
  /** Where in the ReadResult, e.g. `["invoice", "lines", 0, "unitPrice"]`. */
  readonly path: ReadonlyArray<string | number>
  /** Value in the first and in the second document; missing if it has none. */
  readonly before?: unknown
  readonly after?: unknown
}

const DECIMALS = new Set("quantity unitPrice priceBaseQuantity rate percent amount baseAmount prepaidAmount roundingAmount net taxable tax lineTotal allowances charges vat gross prepaid rounding due".split(" "))
const IBANS = new Set(["iban", "debtorIban"])

/** The same text for values that mean the same. No amount means the same as 0. */
const meaning = (key: string | number | undefined, value: unknown): unknown => {
  if (value !== undefined && typeof value !== "string") return value
  if (IBANS.has(String(key))) return value?.replace(/\s+/g, "")
  if (!DECIMALS.has(String(key))) return value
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

/** The order of the VAT breakdown says nothing. */
const inOrder = ({ invoice, totals }: ReadResult) => {
  const key = ({ category = "", rate = "0" }: ReadResult["totals"]["vatBreakdown"][number]) => `${category} ${normalise(rate)}`
  return { invoice, totals: { ...totals, vatBreakdown: [...totals.vatBreakdown].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)) } }
}

/**
 * Everything in which two documents differ, after reading both; empty if they state the same invoice.
 * Compares `invoice` and `totals`. Content in `unmapped` always counts as a difference, because it
 * cannot be compared. `document` is not compared: another syntax or specification is the purpose of
 * a conversion.
 */
export const compareInvoices = (before: ReadResult, after: ReadResult): ReadonlyArray<Difference> => {
  const found: Difference[] = []
  compare(inOrder(before), inOrder(after), [], found)
  before.unmapped.forEach((content, i) => found.push({ path: ["unmapped", i], before: content }))
  after.unmapped.forEach((content, i) => found.push({ path: ["unmapped", i], after: content }))
  return found
}
