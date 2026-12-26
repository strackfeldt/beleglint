// What the panel at the top may state as certain: who owes whom, how much, until when, to whom and how.
// The reader reports whatever it did not understand or found twice. Here it is sorted by what it is about.
import type { ReadResult, UnmappedContent } from "beleglint/read"
import { iban, isNegative, isPositive, sameNumber } from "./format.ts"

export type Topic = "kind" | "amount" | "due" | "payee" | "account"
/** Values about one topic that are not in the invoice as it was read. */
export interface Doubt {
  readonly entries: ReadonlyArray<UnmappedContent>
  /** `also`: nothing contradicts what was read; there is only more than it has room for. */
  readonly kind: "conflict" | "invalid" | "also"
}
export type Direction = "invoice" | "credit"

/** As createInvoice sorts them; scripts/check-viewer.ts compares the two. */
export const CREDIT_NOTE_CODES = ["81", "83", "261", "262", "296", "308", "381", "396", "420", "458", "502", "503", "532"]
export const INVOICE_CODES = [
  "71", "80", "82", "84", "102", "130", "202", "203", "204", "211", "218", "219", "295", "325", "326", "331", "380", "382",
  "383", "384", "385", "386", "387", "388", "389", "390", "393", "394", "395", "456", "457", "471", "472", "473", "500", "501",
  "527", "553", "575", "623", "633", "751", "780", "817", "870", "875", "876", "877", "935",
]

/**
 * Types that claim no payment, such as a pro forma invoice, a valuation or a document for customs, or that do not say
 * clearly who pays, such as a commission note or the reversal of a debit. This list and the next one are the same as in
 * packages/core/src/pdf/claims.ts, so that the viewer and a PDF of the same invoice agree; scripts/check-viewer.ts compares them.
 */
export const WITHOUT_CLAIM = ["102", "130", "202", "203", "204", "325", "382", "456", "457", "458", "553", "751", "817", "870", "935"]
/** Types whose claim was sold to someone else, who is named as the payee. */
export const FACTORED = ["393", "396", "472", "473", "501", "502"]

/** The names of the elements on the way to an entry, without the ones that hold everything else. */
export const placeOf = (location: string) =>
  location
    .replace(/Q\{[^}]*\}/g, "?") // a namespace beleglint does not know, so the name means nothing
    .split("/")
    .slice(2)
    .map((step) => step.replace(/\[\d+\]$/, "").replace(/^(@?)\w+:/, "$1"))
    .filter((name) => name !== "SupplyChainTradeTransaction" && !name.startsWith("ApplicableHeaderTrade"))
    .join("/")

const PAYMENT_TERMS = ["BT-82", "BT-84", "BT-85", "BT-86", "BT-87", "BT-88", "BT-89", "BT-90", "BT-91"]
/** The first that fits counts. */
const PLACES: ReadonlyArray<readonly [Topic, RegExp]> = [
  ["kind", /^(InvoiceTypeCode|CreditNoteTypeCode|ExchangedDocument\/TypeCode)(\/|$)/],
  ["amount", /^(LegalMonetaryTotal\/Payable(Alternative)?Amount|SpecifiedTradeSettlementHeaderMonetarySummation\/DuePayableAmount|DocumentCurrencyCode|InvoiceCurrencyCode|Payment(Alternative)?CurrencyCode)(\/|$)/],
  ["due", /^(DueDate|PaymentMeans\/PaymentDueDate|PaymentTerms\/(PaymentDueDate|InstallmentDueDate|Amount)|SpecifiedTradePaymentTerms\/(DueDateDateTime|PartialPaymentAmount))(\/|$)/],
  ["payee", /^(PayeeParty|(SpecifiedTradePaymentTerms\/)?PayeeTradeParty)(\/|$)/],
  ["account", /^(PaymentMeans|SpecifiedTradeSettlementPaymentMeans|CreditorReferenceID|PaymentReference|SpecifiedTradePaymentTerms\/DirectDebitMandateID)(\/|$)/],
]
/** Without a payee, it is the seller. */
const SELLER = /^(AccountingSupplierParty\/Party\/PartyLegalEntity\/RegistrationName|SellerTradeParty\/Name)$/
/** Says more about a payee, but not who it is. */
const DETAILS = /Address|Contact|Communication|Tax/

/** The date in an entry as YYYY-MM-DD; CII writes it without hyphens. */
export const dateIn = (value: string) => value.trim().replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3")

/** A second copy of a value that was read breaks a rule, but it says nothing else. */
const isCopy = (topic: Topic, u: UnmappedContent, place: string, { invoice, totals }: ReadResult): boolean => {
  if (u.reason !== "repeated") return false
  const value = u.value.trim()
  const { payee, payment } = invoice
  const same = (...read: ReadonlyArray<string | undefined>) => read.some((r) => r !== undefined && r.trim() === value)
  switch (topic) {
    case "kind":
      return same(invoice.typeCode)
    case "due":
      return /Date/.test(place) && dateIn(value) === invoice.dueDate
    case "amount":
      if (/CurrencyCode$/.test(place)) return same(invoice.currency)
      return totals.due !== undefined && sameNumber(value, totals.due) && (u.attributes?.currencyID ?? invoice.currency) === invoice.currency
    case "payee":
      // If two payees differ, none was read, and each one matters, even if it is the seller.
      if (!payee) return SELLER.test(place) && same(invoice.seller?.name)
      return DETAILS.test(place) || (/Name$/.test(place) ? same(payee.name) : same(payee.identifier?.value, payee.registrationId?.value))
    case "account": {
      if (!payment) return false
      if (/(PaymentMeansCode|PaymentMeans\/TypeCode)$/.test(place)) return same(payment.code)
      if (/(PaymentReference|PaymentID)$/.test(place)) return same(payment.reference)
      if (payment.method === "transfer") {
        if (u.term === "BT-84") return same(payment.accountId) || (payment.iban !== undefined && iban(payment.iban) === iban(value))
        return (u.term === "BT-85" && same(payment.accountName)) || (u.term === "BT-86" && same(payment.bic))
      }
      if (payment.method === "card") return (u.term === "BT-87" && same(payment.cardNumber)) || (u.term === "BT-88" && same(payment.cardholder))
      if (payment.method === "sepa-direct-debit")
        return (u.term === "BT-89" && same(payment.mandateId)) || (u.term === "BT-90" && same(payment.creditorId)) || (u.term === "BT-91" && payment.debtorIban !== undefined && iban(payment.debtorIban) === iban(value))
      return false
    }
  }
}

/** Whether nothing distinguishes the payee from the seller. */
export const isSeller = ({ payee, seller }: ReadResult["invoice"]): boolean => {
  if (!payee || !seller) return false
  const isSame = (a: { readonly value?: string; readonly scheme?: string }, b: typeof a | undefined) => a.value === b?.value && a.scheme === b?.scheme
  if (payee.name !== undefined && payee.name.trim() !== seller.name?.trim()) return false
  if (payee.identifier && !seller.identifiers?.some((id) => isSame(payee.identifier!, id))) return false
  return !payee.registrationId || isSame(payee.registrationId, seller.registrationId)
}

const topicOf = (u: UnmappedContent, place: string, { invoice }: ReadResult): Topic | undefined => {
  const isLoose = u.reason === "no-field"
  if (u.term !== undefined && PAYMENT_TERMS.includes(u.term)) return "account"
  const topic = PLACES.find(([, pattern]) => pattern.test(place))?.[0]
  if (topic === undefined) return !invoice.payee && !isLoose && SELLER.test(place) ? "payee" : undefined
  if (isLoose) {
    // Which list a code is from. The currency matters if the invoice states none.
    if (/\/@/.test(place) && !(topic === "amount" && place.endsWith("/@currencyID"))) return undefined
    if (topic === "due" && dateIn(u.value) === invoice.dueDate) return undefined
    if (topic === "amount" && u.value.trim() === invoice.currency) return undefined
    if (topic === "payee" && invoice.payee && DETAILS.test(place)) return undefined
  }
  return topic
}

export interface PaymentFacts {
  readonly doubts: Readonly<Partial<Record<Topic, Doubt>>>
  /** Undefined if the file does not say it, or says both. */
  readonly direction: Direction | undefined
  /** Whether the type of the document claims no payment, or does not say clearly who pays. */
  readonly withoutClaim: boolean
  /** Who owes the amount due, and to whom. Undefined if nothing is due or the file does not clearly say it. */
  readonly debt: { readonly debtor: "buyer" | "seller"; readonly toPayee: boolean } | undefined
  /** Whether someone other than the seller is to be paid, but the file does not say who. */
  readonly lacksPayee: boolean
  /** Whether the buyer has to pay. Undefined if that is not certain. */
  readonly owes: boolean | undefined
  readonly termsUnclear: boolean
}

export const paymentFacts = (result: ReadResult): PaymentFacts => {
  const { document, invoice, totals, unmapped } = result
  const found: Partial<Record<Topic, UnmappedContent[]>> = {}
  let termsUnclear = false
  for (const u of unmapped) {
    const place = placeOf(u.location)
    if (u.reason !== "no-field" && /^(PaymentTerms\/Note|SpecifiedTradePaymentTerms\/Description)$/.test(place) && u.value !== invoice.paymentTerms) termsUnclear = true
    const topic = topicOf(u, place, result)
    if (topic && !isCopy(topic, u, place, result)) (found[topic] ??= []).push(u)
  }
  const doubts: Partial<Record<Topic, Doubt>> = {}
  for (const [topic, entries] of Object.entries(found) as Array<[Topic, UnmappedContent[]]>) {
    const has = (...reasons: ReadonlyArray<string>) => entries.some((u) => reasons.includes(u.reason))
    // A second code for the kind or another date is a contradiction, wherever the file has it.
    const isSecond = topic === "kind" || (topic === "due" && invoice.dueDate !== undefined && entries.some((u) => /Date/.test(placeOf(u.location))))
    doubts[topic] = { entries, kind: isSecond || has("repeated", "conflict") ? "conflict" : has("unsupported-value") ? "invalid" : "also" }
  }

  const { typeCode } = invoice
  const direction = doubts.kind
    ? undefined
    : typeCode !== undefined && CREDIT_NOTE_CODES.includes(typeCode)
      ? "credit"
      : document.syntax === "cii"
        ? typeCode !== undefined && INVOICE_CODES.includes(typeCode) ? "invoice" : undefined
        : document.syntax === "ubl-creditnote" ? "credit" : "invoice"

  const { due } = totals
  const isSure = !doubts.amount || doubts.amount.kind === "also"
  const withoutClaim = typeCode !== undefined && !doubts.kind && WITHOUT_CLAIM.includes(typeCode)
  const buyerPays =
    !isSure || direction === undefined
      ? undefined
      : due === undefined
        ? direction === "invoice" || undefined // the amount is only missing
        : direction === "invoice" ? isPositive(due) : isNegative(due)
  const toPayee = invoice.payee !== undefined || (doubts.payee?.entries.some((u) => !DETAILS.test(placeOf(u.location))) ?? false)
  // There is a payee, but only with an address, for example; or there has to be one.
  const hasUnnamed = !toPayee && doubts.payee?.kind === "also"
  const lacksPayee = !withoutClaim && buyerPays === true && !toPayee && (hasUnnamed || (!doubts.payee && typeCode !== undefined && FACTORED.includes(typeCode)))
  const owes = withoutClaim ? false : lacksPayee ? undefined : buyerPays
  const isDue = due !== undefined && (isPositive(due) || isNegative(due))
  const payeeUnclear = doubts.payee !== undefined && doubts.payee.kind !== "also"
  const debt = withoutClaim || owes === undefined || !isDue || (owes && payeeUnclear) ? undefined : { debtor: owes ? ("buyer" as const) : ("seller" as const), toPayee }
  return { doubts, direction, withoutClaim, debt, lacksPayee, owes, termsUnclear }
}
