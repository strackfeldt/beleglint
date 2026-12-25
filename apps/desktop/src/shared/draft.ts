// Editing an invoice that is still incomplete. The form changes single fields by path and leaves
// the rest alone, so fields without an input, for example from an assistant, are not lost.
import type { Draft } from "./types.ts"

export type Path = ReadonlyArray<string | number>
type Container = Record<string | number, unknown>

/** `["lines", 1, "unit"]` → `lines[1].unit`, like formatPath of beleglint/create. */
export const formatPath = (path: Path): string => path.map((p, i) => (typeof p === "number" ? `[${p}]` : i ? `.${p}` : p)).join("")

const isContainer = (value: unknown): value is Container => typeof value === "object" && value !== null
const isEmpty = (value: unknown) => value === undefined || value === "" || (isContainer(value) && Object.keys(value).length === 0)

export const getAt = (value: unknown, path: Path): unknown => path.reduce<unknown>((v, key) => (isContainer(v) ? v[key] : undefined), value)

const put = (container: unknown, [key, ...rest]: Path, value: unknown, keepItems: boolean): unknown => {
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
export const setAt = (draft: Draft, path: Path, value: unknown): Draft => {
  if (path[0] !== "lines") return put(draft, path, value, false) as Draft
  // A line stays when its last field is cleared: the user is still writing it.
  const lines = put(draft.lines, path.slice(1), value, true)
  return { ...draft, lines }
}

/** The VAT categories that have a rate; the others may need a reason. */
export const hasRate = (category: unknown): boolean => ["S", "L", "M", "B"].includes(String(category))

export const newLine = () => ({ unit: "C62", vat: { category: "S", rate: "19" } })

/** The payment fields that can belong to the seller, for each method the form can edit. */
const SELLER_PAYMENT: Record<string, ReadonlyArray<string> | undefined> = {
  transfer: ["code", "iban", "accountId", "bic", "accountName", "furtherAccounts"],
  "sepa-direct-debit": ["code", "creditorId"],
  other: ["code"],
}

/**
 * The payment details that belong to the seller. The debtor's account, the mandate and references belong to one
 * customer or invoice. So does a card, which the form cannot edit either; a transfer takes its place.
 */
const sellerPayment = ({ payment, payee }: Draft): Container => {
  // An assistant may leave the method out; the form then uses a transfer.
  const method = String(getAt(payment, ["method"]) ?? "transfer")
  const fields = SELLER_PAYMENT[method]
  if (!fields) return { method: "transfer" }
  // With a payee, such as a factoring company, accounts and identifiers are theirs unless the seller is named. The payee is not kept.
  const owner = getAt(payment, ["creditorIdOwner"])
  const isOwn = (field: string) => (field === "creditorId" && owner !== undefined ? owner === "seller" : isEmpty(payee))
  // Without its account, a transfer also starts with its default code.
  const kept = fields.filter((field) => (field === "code" && method !== "transfer") || isOwn(field))
  return { method, ...Object.fromEntries(kept.map((field) => [field, getAt(payment, [field])] as const).filter(([, value]) => value !== undefined)) }
}

/** A new invoice for the same seller; nothing about the previous customer stays. */
export const newDraft = (today: string, previous: Draft = {}): Draft => ({
  typeCode: "380",
  issueDate: today,
  seller: previous.seller ?? { address: { country: "DE" }, electronicAddress: { scheme: "EM" } },
  buyer: { address: { country: "DE" }, electronicAddress: { scheme: "EM" } },
  payment: sellerPayment(previous),
  lines: [newLine()],
})

/**
 * The draft an assistant offers. The user's own company and payment details stay unless it has others. If it names
 * a payee, the user's account would be the wrong one, so the account stays empty.
 */
export const offeredDraft = (today: string, previous: Draft, offer: Draft): Draft => ({
  ...newDraft(today, previous),
  ...(isEmpty(offer.payee) ? {} : { payment: { method: "transfer" } }),
  ...offer,
})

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
/** The other fields that have an input. `*` is any line. */
const inForm = new Set([
  ...["number", "typeCode", "issueDate", "dueDate", "buyerReference", "orderReference", "paymentTerms", "prepaidAmount", "notes.0"],
  ...["precedingInvoices.0.number", "precedingInvoices.0.issueDate", "delivery.date", "delivery.name", "delivery.address.line1", "delivery.address.postalCode", "delivery.address.city", "delivery.address.country"],
  ...party("seller"),
  ...["taxNumber", "contact.name", "contact.phone", "contact.email"].map((f) => `seller.${f}`),
  ...party("buyer"),
  "payment.method",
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
  const name = path.map((p, i) => (path[0] === "lines" && i === 1 ? "*" : p)).join(".")
  if (inForm.has(name)) return []
  if (!groups.has(name) || !isContainer(value)) return [{ path, value }]
  return Object.entries(value).flatMap(([key, child]) => hidden(child, [...path, Array.isArray(value) ? Number(key) : key]))
}
