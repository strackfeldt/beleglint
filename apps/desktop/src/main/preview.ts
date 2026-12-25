// Totals while the form is still incomplete. calculateTotals wants a whole invoice, so everything
// that has no influence on the amounts is filled in here. Nothing of this reaches a real invoice.
import { calculateTotals, type InvoiceInput, type InvoiceTotals } from "beleglint/create"
import type { Draft, Preview } from "../shared/types.ts"

const address = { postalCode: "1", city: "-", country: "DE" }
const party = { name: "-", address, electronicAddress: { scheme: "EM", value: "-" }, registrationId: { value: "-" } }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

/** A missing exemption reason does not change an amount either. */
const withReason = (item: Record<string, unknown>) =>
  isObject(item.vat) && item.vat.category === "E" ? { ...item, vat: { exemptionReason: "-", ...item.vat } } : item

const total = (draft: Draft, lines: ReadonlyArray<Record<string, unknown>>): InvoiceTotals | null => {
  // VAT categories K and G need VAT IDs, O forbids them.
  const vatId = lines.some((l) => isObject(l.vat) && l.vat.category === "O") ? {} : { vatId: "DE1" }
  const { currency, prepaidAmount, roundingAmount } = draft
  const input = {
    number: "-",
    issueDate: "2000-01-01",
    buyerReference: "-",
    seller: { ...party, ...vatId, contact: { name: "-", phone: "-", email: "-" } },
    buyer: { ...party, ...vatId },
    delivery: { date: "2000-01-01", address },
    payment: { method: "other", code: "10" },
    lines,
    ...(currency === undefined ? {} : { currency }),
    ...(prepaidAmount === undefined ? {} : { prepaidAmount }),
    ...(roundingAmount === undefined ? {} : { roundingAmount }),
    ...(draft.allowances === undefined ? {} : { allowances: draft.allowances }),
    ...(draft.charges === undefined ? {} : { charges: draft.charges }),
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
    const { period: _, ...line } = value
    const stub = withReason({ ...line, name: "-", unit: "C62", id: String(index) })
    const net = total({}, [stub])?.lines[0]?.net
    return net === undefined ? null : { stub, net }
  })
  const complete = lines.filter((l) => l !== null)
  return { lines: lines.map((l) => l?.net ?? null), totals: complete.length ? total(draft, complete.map((l) => l.stub)) : null }
}
