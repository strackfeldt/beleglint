// Totals while the form is still incomplete. calculateTotals wants a whole invoice, so everything
// that has no influence on the amounts is filled in here. Nothing of this reaches a real invoice.
import { calculateTotals, type InvoiceInput, type InvoiceTotals, type Line } from "beleglint/create"
import type { Draft, Preview } from "../shared/types.ts"

const party = { name: "-", electronicAddress: { scheme: "EM", value: "-" }, registrationId: { value: "-" } }
/** The fields of a line that decide its amount and VAT. */
const AMOUNT_FIELDS: ReadonlyArray<string> = ["quantity", "unitPrice", "grossPrice", "priceDiscount", "priceBaseQuantity", "vat", "allowances", "charges"] satisfies ReadonlyArray<keyof Line>

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

/** Exemption reasons do not change an amount either, whether they are missing or differ. */
const withoutReason = (item: unknown) => {
  if (!isObject(item) || !isObject(item.vat)) return item
  const { exemptionReason: _, exemptionCode: __, ...vat } = item.vat
  return { ...item, vat: vat.category === "E" ? { ...vat, exemptionReason: "-" } : vat }
}

const total = (draft: Draft, lines: ReadonlyArray<Record<string, unknown>>): InvoiceTotals | null => {
  const has = (category: string) => [...lines, ...list(draft.allowances), ...list(draft.charges)].some((item) => isObject(item) && isObject(item.vat) && item.vat.category === category)
  // VAT categories K and G need VAT IDs, O forbids them. B needs Italian addresses.
  const vatId = has("O") ? {} : { vatId: "DE1" }
  const address = { postalCode: "1", city: "-", country: has("B") ? "IT" : "DE" }
  const { currency, prepaidAmount, roundingAmount } = draft
  const input = {
    number: "-",
    issueDate: "2000-01-01",
    buyerReference: "-",
    seller: { ...party, address, ...vatId, contact: { name: "-", phone: "-", email: "-" } },
    buyer: { ...party, address, ...vatId },
    delivery: { date: "2000-01-01", address },
    payment: { method: "other", code: "10" },
    lines: lines.map(withoutReason),
    ...(currency === undefined ? {} : { currency }),
    ...(prepaidAmount === undefined ? {} : { prepaidAmount }),
    ...(roundingAmount === undefined ? {} : { roundingAmount }),
    ...(draft.allowances === undefined ? {} : { allowances: list(draft.allowances).map(withoutReason) }),
    ...(draft.charges === undefined ? {} : { charges: list(draft.charges).map(withoutReason) }),
  }
  try {
    return calculateTotals(input as unknown as InvoiceInput)
  } catch {
    return null
  }
}

export const preview = (draft: Draft): Preview => {
  const lines = list(draft.lines).map((value, index) => {
    if (!isObject(value)) return null
    const line = Object.fromEntries(Object.entries(value).filter(([field]) => AMOUNT_FIELDS.includes(field)))
    const stub = { ...line, name: "-", unit: "C62", id: String(index) }
    const net = total({}, [stub])?.lines[0]?.net
    return net === undefined ? null : { stub, net }
  })
  const complete = lines.filter((l) => l !== null)
  return { lines: lines.map((l) => l?.net ?? null), totals: complete.length ? total(draft, complete.map((l) => l.stub)) : null }
}
