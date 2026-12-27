// Early payment discounts (Skonto): structured in ZUGFeRD EXTENDED, a line of text everywhere else. The
// fields follow EARLY PAYMENT DISCOUNT (BG-35) in the preview of XRechnung 4.0 from September 2026.
import { cents, exact, formatCents, money, normalise, parseDecimal } from "./decimal.ts"
import type { ProfileDefinition } from "./profiles.ts"
import { lines } from "./tree.ts"
import type { CoreInvoiceInput, Decimal, IsoDate } from "./types.ts"

const DAY = 86_400_000
const utc = (date: IsoDate) => Date.parse(`${date}T00:00:00Z`)
export const daysBetween = (from: IsoDate, to: IsoDate): number => (utc(to) - utc(from)) / DAY
export const addDays = (date: IsoDate, days: Decimal): IsoDate => new Date(utc(date) + Number(days) * DAY).toISOString().slice(0, 10)

/** What a discount says, as input or as a document states it. */
export interface AnyDiscount {
  readonly percent?: Decimal | undefined
  readonly days?: Decimal | undefined
  readonly until?: IsoDate | undefined
  readonly baseAmount?: Decimal | undefined
  readonly amount?: Decimal | undefined
}

/** The amount a discount comes to, in cents. Without a base, it is on the amount due. */
export const discountCents = ({ percent, baseAmount }: AnyDiscount, due: Decimal | undefined): bigint | undefined => {
  const base = baseAmount ?? due
  return percent === undefined || base === undefined ? undefined : cents(exact(base), exact(percent), { units: 100n, scale: 0 })
}

/** Whether the form for Skonto applies: XRechnung prescribes it, and so does Peppol if both are in Germany. Elsewhere it would be a riddle. */
export const usesSkontoLines = (isXRechnung: boolean, seller: string | undefined, buyer: string | undefined) => isXRechnung || (seller === "DE" && buyer === "DE")

/** The form that XRechnung prescribes in BT-20 (BR-DE-18), and Peppol between Germans (DE-R-018). The base is only given if it is not the amount due. */
export const skontoLine = (discount: AnyDiscount, issueDate: IsoDate, due: Decimal | undefined): string => {
  const { percent, days, until, baseAmount } = discount
  const isPartial = baseAmount !== undefined && (due === undefined || money(baseAmount) !== money(due))
  return `#SKONTO#TAGE=${days === undefined ? daysBetween(issueDate, until!) : Number(days)}#PROZENT=${money(percent!)}${isPartial ? `#BASISBETRAG=${money(baseAmount)}` : ""}#`
}
/** For everyone else. */
export const discountSentence = ({ percent, days, until, baseAmount }: AnyDiscount, issueDate: IsoDate, due: Decimal | undefined, currency: string): string =>
  `${normalise(percent!)} % early payment discount if paid by ${until ?? addDays(issueDate, days!)}${baseAmount !== undefined && (due === undefined || money(baseAmount) !== money(due)) ? `, on ${money(baseAmount)} ${currency}` : ""}`

/** Each discount in words, or in the form for programs that also people in Germany know. */
export const discountTexts = (invoice: CoreInvoiceInput, due: string, profile: ProfileDefinition): ReadonlyArray<string> => {
  const isLine = usesSkontoLines(profile.adds.includes("BR-DE-"), invoice.seller.address.country, invoice.buyer.address.country)
  return (invoice.paymentDiscounts ?? []).map((d) => (isLine ? skontoLine(d, invoice.issueDate, due) : discountSentence(d, invoice.issueDate, due, invoice.currency ?? "EUR")))
}

/** The payment terms (BT-20) with the discounts, where there is only text for both. */
export const termsWithDiscounts = (invoice: CoreInvoiceInput, due: string, profile: ProfileDefinition): string | undefined => {
  const texts = discountTexts(invoice, due, profile)
  if (!texts.length) return invoice.paymentTerms
  // The rule wants a line break after the last one.
  return [...(invoice.paymentTerms === undefined ? [] : [lines(invoice.paymentTerms).trimEnd()]), ...texts].join("\n") + (texts.at(-1)!.startsWith("#") ? "\n" : "")
}

const LINE = /^#SKONTO#TAGE=(\d{1,4})#PROZENT=(\d{1,3}\.\d{2})(?:#BASISBETRAG=(-?\d+\.\d{2}))?#$/

export interface Terms {
  readonly text?: string
  readonly discounts: ReadonlyArray<{ readonly percent: string; readonly days: string; readonly baseAmount?: string }>
}

/** Takes the lines in the prescribed form out of payment terms. If anything in the text is only similar to it, all of it stays text. */
export const readTerms = (text: string): Terms => {
  const all = lines(text).split("\n")
  const discounts: Array<Terms["discounts"][number]> = []
  const rest: string[] = []
  for (const [i, line] of all.entries()) {
    const [, days, percent, baseAmount] = LINE.exec(line) ?? []
    // The line break after it is a part of the form.
    if (days !== undefined && percent !== undefined && Number(percent) <= 100 && i < all.length - 1) discounts.push({ percent, days, ...(baseAmount === undefined ? {} : { baseAmount }) })
    else if (line.trimStart().startsWith("#")) return { text, discounts: [] }
    else rest.push(line)
  }
  if (!discounts.length) return { text, discounts }
  const left = rest.join("\n").replace(/^\n+/, "").trimEnd()
  return { ...(left ? { text: left } : {}), discounts }
}

/** The same text for discounts that mean the same: days or a date, with or without the amounts that follow from the others. */
export const discountMeaning = (discount: AnyDiscount, issueDate: IsoDate | undefined, due: Decimal | undefined): string => {
  const { percent, days, until, baseAmount, amount } = discount
  const isNumber = (value: Decimal | undefined) => value !== undefined && parseDecimal(value) !== undefined
  const base = baseAmount ?? due
  const end = until ?? (days !== undefined && issueDate !== undefined ? addDays(issueDate, days) : undefined)
  const follows = isNumber(percent) && isNumber(base) ? formatCents(discountCents({ percent, baseAmount: base }, undefined)!) : undefined
  return JSON.stringify([percent && normalise(percent), end ?? (days === undefined ? undefined : `${Number(days)} days`), base === undefined ? undefined : normalise(base), amount === undefined ? follows : normalise(amount) === (follows && normalise(follows)) ? follows : amount])
}
