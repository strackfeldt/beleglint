// Who gets the money: the payee if the invoice names one, otherwise the seller. The payment details that say
// where it goes belong to this one recipient, and are only carried over while the recipient is unchanged.
import type { Draft } from "./types.ts"

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value)
const fields = (value: unknown): Fields => (isFields(value) ? value : {})
const isEmpty = (value: unknown) => value === undefined || value === null || value === "" || (typeof value === "object" && Object.keys(value).length === 0)

/** The details of `payment` that belong to its recipient. */
const RECIPIENT_FIELDS = ["iban", "accountId", "bic", "accountName", "furtherAccounts", "creditorId"] as const

/** Also a payee without any field counts: somebody else is to get the money. */
const hasPayee = (draft: Draft) => draft.payee !== undefined && draft.payee !== null

const plainText = (value: unknown) => String(value).trim().replace(/\s+/g, " ")
/** Only VAT IDs are known to be the same without spaces and in capitals. In other numbers any character can matter. */
const plainVatId = (value: unknown) => String(value).replace(/\s/g, "").toUpperCase()
const plainIdentifier = (value: unknown) => JSON.stringify([fields(value).scheme ?? "", fields(value).value ?? ""].map(plainText))

/** When in doubt it is another seller: everything that identifies the later one must be known of the earlier one. */
const isSameSeller = (before: unknown, after: unknown): boolean => {
  if (isEmpty(after)) return true
  const [known, given] = [fields(before), fields(after)]
  const same = [
    ...[["name", plainText], ["vatId", plainVatId], ["taxNumber", plainText], ["registrationId", plainIdentifier]].map(([key, plain]) => {
      const [a, b] = [known[key as string], given[key as string]]
      return isEmpty(b) ? undefined : !isEmpty(a) && (plain as (v: unknown) => string)(a) === (plain as (v: unknown) => string)(b)
    }),
    ...(Array.isArray(given.identifiers) ? given.identifiers : []).map((id) => Array.isArray(known.identifiers) && known.identifiers.some((other) => plainIdentifier(other) === plainIdentifier(id))),
  ].filter((result) => result !== undefined)
  return same.length > 0 && same.every(Boolean)
}

/** Whether `after`, as far as it says, pays the same one as `before`. */
export const isSameRecipient = (before: Draft, after: Draft): boolean => !hasPayee(before) && !hasPayee(after) && isSameSeller(before.seller, after.seller)

/** The payment without the details of its recipient. */
export const withoutRecipient = (payment: unknown): Fields => {
  const given = fields(payment)
  const taken = recipientDetails(payment)
  return Object.fromEntries(Object.entries(given).filter(([key]) => !(key in taken) && !(key === "creditorIdOwner" && given.creditorIdOwner !== "seller")))
}

/** The other half of `withoutRecipient`. An identifier that is named as the seller's stays with the seller. */
const recipientDetails = (payment: unknown): Fields => {
  const given = fields(payment)
  const details = Object.fromEntries(RECIPIENT_FIELDS.filter((key) => !isEmpty(given[key]) && !(key === "creditorId" && given.creditorIdOwner === "seller")).map((key) => [key, given[key]]))
  // The code of a transfer says what kind of account it is.
  return Object.keys(details).length && methodOf(payment) === "transfer" && given.code !== undefined ? { ...details, code: given.code } : details
}

/** An assistant may leave the method out; the form then uses a transfer. */
export const methodOf = (payment: unknown): string => String(fields(payment).method ?? "transfer")

/** Whether a new invoice after this draft starts without its payment details. */
export const dropsDetails = (draft: Draft): boolean => hasPayee(draft) && Object.keys(recipientDetails(draft.payment)).length > 0

/** Payment details that were removed together with the payee. */
export interface RemovedDetails {
  readonly method: string
  readonly details: Fields
}

/** For every change of a draft: when the payee is gone, so are the details that said where their money goes. */
export const afterChange = (before: Draft, after: Draft): { readonly draft: Draft; readonly removed?: RemovedDetails } => {
  if (!hasPayee(before) || hasPayee(after)) return { draft: after }
  const [method, details] = [methodOf(after.payment), recipientDetails(after.payment)]
  const payment = { method, ...withoutRecipient(after.payment) }
  return { draft: { ...after, payment }, ...(Object.keys(details).length ? { removed: { method, details } } : {}) }
}

/** Only while nothing else was entered: the details of two recipients must not be mixed. */
export const canPutBack = (draft: Draft, { method }: RemovedDetails): boolean => !hasPayee(draft) && methodOf(draft.payment) === method && !Object.keys(recipientDetails(draft.payment)).length && isEmpty(fields(draft.payment).creditorId)

/** From now on these are the details of the seller. */
export const putBack = (draft: Draft, removed: RemovedDetails): Draft => (canPutBack(draft, removed) ? { ...draft, payment: { ...fields(draft.payment), ...removed.details } } : draft)

/** The numbers among the removed details, so that the user can tell whose they are. */
export const accountNumbers = ({ details }: RemovedDetails): ReadonlyArray<string> =>
  [details, ...(Array.isArray(details.furtherAccounts) ? details.furtherAccounts.map(fields) : [])].flatMap(({ iban, accountId, creditorId }) => [iban, accountId, creditorId]).filter((n) => !isEmpty(n)).map(String)
