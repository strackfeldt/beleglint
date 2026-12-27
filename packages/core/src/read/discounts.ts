// Early payment discounts from both places where a document can state them: the text of the payment terms, and
// the fields of ZUGFeRD EXTENDED.
import { addDays, type AnyDiscount, discountCents, discountMeaning, discountSentence, readTerms, skontoLine, usesSkontoLines } from "../create/discounts.ts"
import { cents, exact } from "../create/decimal.ts"
import type { At } from "./cursor.ts"
import type { ReceivedDiscount, ReceivedInvoice } from "./types.ts"
import { decimal, fields, isoDate, list, type ReadAmount } from "./values.ts"

/** What the meaning of a discount depends on. */
export interface TermsContext {
  readonly specificationId: string | undefined
  readonly issueDate: string | undefined
  readonly currency: string | undefined
  readonly due: string | undefined
  /** Country codes. */
  readonly seller: string | undefined
  readonly buyer: string | undefined
}
type Terms = Pick<ReceivedInvoice, "paymentTerms" | "paymentDiscounts">

/** Where the form for Skonto does not apply, a text in it is a text like any other. */
const fromText = (text: string | undefined, { specificationId, seller, buyer }: TermsContext) =>
  text !== undefined && usesSkontoLines(/:xrechnung_/.test(specificationId ?? ""), seller, buyer) ? readTerms(text) : { text, discounts: [] }

export const termsOf = (text: string | undefined, context: TermsContext, structured: ReadonlyArray<ReceivedDiscount> = []): Terms => {
  const read = fromText(text, context)
  const known = new Set(structured.map((d) => discountMeaning(d, context.issueDate, context.due)))
  const discounts = [...structured, ...read.discounts.filter((d) => !known.has(discountMeaning(d, context.issueDate, context.due)))]
  // White space at the end only separates the text from the discounts.
  const paymentTerms = discounts.length ? read.text?.trimEnd() || undefined : read.text
  return { ...(paymentTerms === undefined ? {} : { paymentTerms }), ...(discounts.length ? { paymentDiscounts: discounts } : {}) }
}

/** The day of a CII date without taking it. */
const dayAt = (at: At) => {
  const text = at.look("udt:DateTimeString")
  const [, year, month, day] = /^(\d{4})(\d{2})(\d{2})$/.exec(text.isClear && (text.look("@format").peek ?? "102") === "102" ? text.peek! : "") ?? []
  return year === undefined ? undefined : isoDate(`${year}-${month}-${day}`)
}

/**
 * All payment terms of a CII document. EXTENDED can have several: usually one for each discount, whose due date is then
 * the end of the discount, and one for the full amount.
 * @param date reads a date
 */
export const ciiTerms = (settlement: At, context: TermsContext, amount: ReadAmount, date: (at: At) => string | undefined): Terms & { readonly dueDate: string | undefined; readonly mandateId: At } => {
  const terms = settlement.all("ram:SpecifiedTradePaymentTerms")
  const texts: At[] = []
  const dueDates: At[] = []
  const discounts = terms.flatMap((term): ReceivedDiscount[] => {
    const text = term.enter().one("ram:Description")
    const due = term.look("ram:DueDateDateTime")
    const at = term.one("ram:ApplicableTradePaymentDiscountTerms")
    const [percentAt, amountAt, periodAt, basisAt] = [at.one("ram:CalculationPercent"), at.one("ram:ActualDiscountAmount"), at.one("ram:BasisPeriodMeasure"), at.one("ram:BasisDateTime")]
    const percent = percentAt.as(decimal)
    const only = percent === undefined ? amount(amountAt) : undefined
    // Without a percentage or an amount it is no discount. What else it says is then reported.
    if (percent === undefined && only === undefined) {
      texts.push(text)
      dueDates.push(...term.all("ram:DueDateDateTime"))
      return []
    }
    const baseAmount = amount(at.one("ram:BasisAmount"))
    // An amount that the percentage does not give would be another discount.
    const stated = decimal(amountAt.peek ?? "")
    const calculated = percent === undefined ? undefined : discountCents({ percent, baseAmount }, context.due)
    const isWrong = stated !== undefined && calculated !== undefined && cents(exact(stated)) !== calculated
    if (isWrong) amountAt.note("conflict")
    const discountAmount = isWrong ? undefined : (only ?? amount(amountAt))

    const unit = periodAt.one("@unitCode")
    const days = periodAt.as((value) => (unit.peek === "DAY" ? /^(\d{1,4})(?:\.0+)?$/.exec(value)?.[1] : undefined))
    if (days !== undefined) unit.token()
    // Without a period, it does not say when the discount ends.
    const from = days === undefined ? undefined : date(basisAt)
    const end: Pick<AnyDiscount, "days" | "until"> = days === undefined ? {} : from === undefined || from === context.issueDate ? { days } : { until: addDays(from, days) }
    const last = end.until ?? (days !== undefined && context.issueDate !== undefined ? addDays(context.issueDate, days) : undefined)
    let until = end.until
    if (days === undefined) until = date(term.one("ram:DueDateDateTime"))
    else if (last !== undefined && dayAt(due) === last) date(due.enter())
    else dueDates.push(...term.all("ram:DueDateDateTime"))
    const discount = fields<ReceivedDiscount>({ percent, baseAmount, amount: discountAmount, days: end.days as string | undefined, until } as never)!

    // The text that createInvoice writes only repeats the fields.
    const { issueDate } = context
    const isCopy = percent !== undefined && issueDate !== undefined && (discount.days !== undefined || discount.until !== undefined) &&
      [skontoLine(discount, issueDate, context.due), discountSentence(discount, issueDate, context.due, context.currency ?? "")].includes(text.peek ?? "")
    if (isCopy) text.token()
    else texts.push(text)
    return [discount]
  })
  const text = list(texts.map((at) => at.text()).filter((value, i, all) => all.indexOf(value) === i))?.join("\n")
  return {
    ...termsOf(text, context, discounts),
    dueDate: date(settlement.oneOf(dueDates)),
    mandateId: settlement.oneOf(terms.flatMap((term) => term.all("ram:DirectDebitMandateID"))),
  }
}
