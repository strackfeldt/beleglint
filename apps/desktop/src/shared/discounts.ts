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
const isAmount = (value: string) => /^-?\d+(\.\d{1,2})?$/.test(value)
const inCents = (amount: string) => {
  const [whole = "", fraction = ""] = amount.replace("-", "").split(".")
  return BigInt(whole + fraction.padEnd(2, "0")) * (amount.startsWith("-") ? -1n : 1n)
}
const fromCents = (cents: bigint) => {
  const digits = String(cents < 0n ? -cents : cents).padStart(3, "0")
  return `${cents < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

/** Undefined while the discount is unfinished or wrong. */
export const meaningOf = (discount: unknown, issueDate: unknown, due: string | undefined): DiscountMeaning | undefined => {
  const [percent, days, until, base] = ["percent", "days", "until", "baseAmount"].map((field) => String(getAt(discount, [field]) ?? ""))
  const start = String(issueDate)
  if (!/^\d+(\.\d{1,2})?$/.test(percent!) || Number(percent) > 100 || !isDate(start) || (base && !isAmount(base))) return undefined
  if (days && until) return undefined
  if (until ? !isDate(until) || until < start : !/^\d{1,4}$/.test(days!)) return undefined
  const last = until || daysAfter(start, Number(days))
  if (due === undefined) return { until: last }
  const amount = percentage(percent!, base || due)
  const isPartial = base && inCents(base) !== inCents(due)
  return { until: last, amounts: { discount: amount, payable: fromCents(inCents(due) - inCents(amount)), ...(isPartial ? { base } : {}) } }
}
