// What a discount for early payment (Skonto) comes to. The invoice only says it as a percentage and a number of days.
import { daysAfter, percentage } from "@beleglint/docs/src/components/viewer/format.ts"
import { getAt } from "./draft.ts"

export interface DiscountMeaning {
  /** The last day. */
  readonly until: string
  /** Missing while the invoice has no amount due. */
  readonly amounts?: { readonly discount: string; readonly payable: string; /** What the percentage applies to, if not the amount due. */ readonly base?: string }
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && daysAfter(value, 0) === value
/** Trailing zeros do not count as decimals, as in createInvoice. */
const plain = (value: string) => (/^-?\d+\.\d+$/.test(value) ? value.replace(/\.?0+$/, "") : value)
const isAmount = (value: string) => /^-?\d+(\.\d{1,2})?$/.test(value)
const MAX_DAYS = 9999
const inCents = (amount: string) => {
  const [whole = "", fraction = ""] = amount.replace("-", "").split(".")
  return BigInt(whole + fraction.padEnd(2, "0")) * (amount.startsWith("-") ? -1n : 1n)
}
const fromCents = (cents: bigint) => {
  const digits = String(cents < 0n ? -cents : cents).padStart(3, "0")
  return `${cents < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

/** Undefined while the discount is unfinished or wrong: it says nothing about a discount that createInvoice refuses. */
export const meaningOf = (discount: unknown, issueDate: unknown, due: string | undefined): DiscountMeaning | undefined => {
  const field = (name: string) => String(getAt(discount, [name]) ?? "")
  const [days, until] = [field("days"), field("until")]
  const [percent, base, stated] = [plain(field("percent")), plain(field("baseAmount")), plain(field("amount"))]
  const start = String(issueDate)
  if (!isAmount(percent) || Number(percent) < 0 || Number(percent) > 100 || !isDate(start) || (base && !isAmount(base)) || (stated && !isAmount(stated))) return undefined
  if (days && until) return undefined
  if (until ? !isDate(until) || until < start || until > daysAfter(start, MAX_DAYS) : !/^\d{1,4}$/.test(days)) return undefined
  const last = until || daysAfter(start, Number(days))
  if (due === undefined) return { until: last }
  const amount = percentage(percent, base || due)
  if (stated && inCents(stated) !== inCents(amount)) return undefined
  const isPartial = base && inCents(base) !== inCents(due)
  return { until: last, amounts: { discount: amount, payable: fromCents(inCents(due) - inCents(amount)), ...(isPartial ? { base } : {}) } }
}
