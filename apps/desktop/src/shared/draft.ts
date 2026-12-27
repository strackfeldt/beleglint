// Editing an invoice that is still incomplete. The form changes single fields by path and leaves
// the rest alone, so fields without an input, for example from an assistant, are not lost.
import { afterChange, isSameRecipient, methodOf, type RemovedDetails, withoutRecipient } from "./recipient.ts"
import type { Draft } from "./types.ts"

export type Path = ReadonlyArray<string | number>
type Container = Record<string | number, unknown>

/** `["lines", 1, "unit"]` → `lines[1].unit`, like formatPath of beleglint/create. */
export const formatPath = (path: Path): string => path.map((p, i) => (typeof p === "number" ? `[${p}]` : i ? `.${p}` : p)).join("")

const isContainer = (value: unknown): value is Container => typeof value === "object" && value !== null
const isEmpty = (value: unknown) => value === undefined || value === "" || (isContainer(value) && Object.keys(value).length === 0)

export const getAt = (value: unknown, path: Path): unknown => path.reduce<unknown>((v, key) => (isContainer(v) ? v[key] : undefined), value)

export const put = (container: unknown, [key, ...rest]: Path, value: unknown, keepItems: boolean): unknown => {
  if (key === undefined) return value
  const child = put(isContainer(container) ? container[key] : undefined, rest, value, false)
  if (typeof key === "number") {
    const items = Array.isArray(container) ? [...container] : []
    if (isEmpty(child) && !keepItems) return items.filter((_, i) => i !== key)
    items[key] = child
    return items
  }
  const { [key]: _, ...others } = (isContainer(container) ? container : {}) as Container
  return isEmpty(child) ? others : { ...container as Container, [key]: child }
}

/** Sets a field. An empty value removes it and every object that is empty then; an invoice must not hold empty fields. */
export const setAt = (draft: Draft, path: Path, value: unknown): Draft => change(draft, path, value).draft

/** `setAt` that also tells which payment details went with the payee. */
export const change = (draft: Draft, path: Path, value: unknown): { readonly draft: Draft; readonly removed?: RemovedDetails } => {
  if (path[0] === "paymentDiscounts" && path.length > 1) {
    // It stays when its last field is cleared, like a line. A date stays one, too: its input is empty while someone changes it.
    const isDate = path[2] === "until" && value === "" && getAt(draft, [...path.slice(0, 2), "days"]) === undefined
    const discounts = put(draft.paymentDiscounts, path.slice(1), value, true)
    return { draft: { ...draft, paymentDiscounts: isDate ? put(discounts, [path[1]!], { ...(getAt(discounts, [path[1]!]) as Container), until: "" }, true) : discounts } }
  }
  if (path[0] !== "lines") return afterChange(draft, put(draft, path, value, false) as Draft)
  // A line stays when its last field is cleared: the user is still writing it.
  const lines = put(draft.lines, path.slice(1), value, true)
  return { draft: { ...draft, lines } }
}

/** The VAT categories that have a rate; the others may need a reason. */
export const hasRate = (category: unknown): boolean => ["S", "L", "M", "B"].includes(String(category))

export const newLine = () => ({ unit: "C62", vat: { category: "S", rate: "19" } })

/** The first one is the usual Skonto, "2 % within 14 days". */
export const newDiscount = (isFirst: boolean) => (isFirst ? { percent: "2", days: "14" } : {})

/** The payment fields that can belong to the seller, for each method the form can edit. */
const SELLER_PAYMENT: Record<string, ReadonlyArray<string> | undefined> = {
  transfer: ["code", "iban", "accountId", "bic", "accountName", "furtherAccounts"],
  "sepa-direct-debit": ["code", "creditorId"],
  other: ["code"],
}

/**
 * What a new invoice of the same seller keeps of the payment. The debtor's account, the mandate and references belong
 * to one customer or invoice. So does a card, which the form cannot edit either; a transfer takes its place.
 */
const sellerPayment = (payment: unknown): Container => {
  const method = methodOf(payment)
  const kept = (SELLER_PAYMENT[method] ?? []).map((field) => [field, getAt(payment, [field])] as const)
  const isTheirs = (field: string) => field === "creditorId" && getAt(payment, ["creditorIdOwner"]) === "payee"
  return { method: SELLER_PAYMENT[method] ? method : "transfer", ...Object.fromEntries(kept.filter(([field, value]) => value !== undefined && !isTheirs(field))) }
}

/** A new invoice for the same seller; nothing about the previous customer stays. */
export const newDraft = (today: string, previous: Draft = {}): Draft => ({
  typeCode: "380",
  issueDate: today,
  seller: previous.seller ?? { address: { country: "DE" }, electronicAddress: { scheme: "EM" } },
  buyer: { address: { country: "DE" }, electronicAddress: { scheme: "EM" } },
  payment: sellerPayment(isSameRecipient(previous, {}) ? previous.payment : withoutRecipient(previous.payment)),
  lines: [newLine()],
})

/**
 * The draft an assistant offers. The user's own company and payment details stay unless it has others. Whole groups
 * are replaced, never single fields, so that nothing of two sellers or two accounts is mixed.
 */
export const offeredDraft = (today: string, previous: Draft, offer: Draft): Draft => {
  const { seller, ...rest } = offer
  const payment = offer.payment
  // Without a method the form would not show the account.
  const named = isContainer(payment) && payment.method === undefined && ["iban", "accountId", "furtherAccounts"].some((key) => payment[key] !== undefined) ? { payment: { method: "transfer", ...payment } } : {}
  const own = newDraft(today, previous)
  // How the user is paid, and their creditor identifier, say nothing about another seller or a payee.
  const start = isSameRecipient({ seller: own.seller }, offer) ? own : { ...own, payment: { method: "transfer" } }
  return { ...start, ...rest, ...(isEmpty(seller) ? {} : { seller }), ...named }
}

/** Adds the objects a missing field belongs to, so that the message is about the field and not the whole group. */
export const withGroups = (draft: Draft): Draft => {
  const object = (value: unknown) => (isContainer(value) ? value : {}) as Container
  const [seller, buyer] = [object(draft.seller), object(draft.buyer)]
  const party = (p: Container) => ({ ...p, address: object(p.address), electronicAddress: object(p.electronicAddress) })
  return {
    ...draft,
    seller: { ...party(seller), contact: object(seller.contact) },
    buyer: party(buyer),
    payment: object(draft.payment),
    ...(Array.isArray(draft.paymentDiscounts) ? { paymentDiscounts: draft.paymentDiscounts.map(object) } : {}),
    lines: (Array.isArray(draft.lines) ? draft.lines : []).map((l) => ({ ...object(l), vat: object(object(l).vat) })),
  }
}

// ---------------------------------------------------------------------------------------------

const party = (name: string) => [
  ...["name", "address.line1", "address.postalCode", "address.city", "address.country", "vatId", "registrationId.value", "electronicAddress.scheme", "electronicAddress.value"].map((f) => `${name}.${f}`),
]
/** The payment fields the form shows for each method. */
const paymentFields: Record<string, ReadonlyArray<string>> = {
  transfer: ["iban", "bic", "accountName"],
  "sepa-direct-debit": ["mandateId", "creditorId", "debtorIban"],
  other: ["code"],
}
/** The other fields that have an input. `*` is any line or discount. */
const inForm = new Set([
  ...["number", "typeCode", "issueDate", "dueDate", "buyerReference", "orderReference", "paymentTerms", "prepaidAmount", "notes.0"],
  ...["precedingInvoices.0.number", "precedingInvoices.0.issueDate", "delivery.date", "delivery.name", "delivery.address.line1", "delivery.address.postalCode", "delivery.address.city", "delivery.address.country"],
  ...party("seller"),
  ...["taxNumber", "contact.name", "contact.phone", "contact.email"].map((f) => `seller.${f}`),
  ...party("buyer"),
  "payment.method",
  ...["percent", "days", "until", "baseAmount", "amount"].map((f) => `paymentDiscounts.*.${f}`),
  ...["name", "description", "quantity", "unit", "unitPrice", "vat.category", "vat.rate", "vat.exemptionReason"].map((f) => `lines.*.${f}`),
])
const groups = new Set([...inForm].flatMap((f) => f.split(".").map((_, i, parts) => parts.slice(0, i).join("."))))

/** What the draft holds and the form does not show. It ends up in the invoice, so the user must see it. */
export const extras = (draft: Draft): ReadonlyArray<Extra> => {
  const shown = paymentFields[String(getAt(draft, ["payment", "method"]))] ?? []
  return hidden(draft, []).filter(({ path }) => !(path[0] === "payment" && path.length === 2 && shown.includes(String(path[1]))))
}

interface Extra {
  readonly path: Path
  readonly value: unknown
}

const hidden = (value: unknown, path: Path): ReadonlyArray<Extra> => {
  const name = path.map((p, i) => ((path[0] === "lines" || path[0] === "paymentDiscounts") && i === 1 ? "*" : p)).join(".")
  if (inForm.has(name)) return []
  if (!groups.has(name) || !isContainer(value)) return [{ path, value }]
  return Object.entries(value).flatMap(([key, child]) => hidden(child, [...path, Array.isArray(value) ? Number(key) : key]))
}
