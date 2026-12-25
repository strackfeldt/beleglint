import type { XmlNode } from "./tree.ts"
import type { Path } from "./check.ts"
import type { Adjustment, BankAccount, CoreInvoiceInput, CorePayment, InvoiceNote, InvoiceTotals } from "./types.ts"

export interface Document {
  readonly root: XmlNode
  readonly namespaces: Readonly<Record<string, string>>
}

/** IBANs are often stored with spaces for reading. */
export const compactIban = (iban: string) => iban.replace(/\s+/g, "")

const DEFAULT_CODES = { transfer: "58", card: "48", "sepa-direct-debit": "59" } as const
/** Payment means code (BT-81). */
export const paymentCode = (p: CorePayment): string => (p.method === "other" ? p.code : (p.code ?? (p.method === "transfer" && p.accountId !== undefined ? "30" : DEFAULT_CODES[p.method])))

/** The creditor identifier (BT-90) of the seller or the payee. */
export const creditorIdOf = (owner: "seller" | "payee", p: CorePayment | undefined): string | undefined =>
  p?.method === "sepa-direct-debit" && (p.creditorIdOwner ?? "seller") === owner ? p.creditorId : undefined

/** One element for each bank account; a payment without accounts has one element, too. */
export const paymentParts = (p: CorePayment | undefined): ReadonlyArray<{ readonly payment: CorePayment; readonly account?: BankAccount; readonly path: Path; readonly first: boolean }> => {
  if (!p) return []
  if (p.method !== "transfer") return [{ payment: p, path: ["payment"], first: true }]
  return [p, ...(p.furtherAccounts ?? [])].map((account, i) => ({ payment: p, account, path: i ? ["payment", "furtherAccounts", i - 1] : ["payment"], first: i === 0 }))
}

export const noteOf = (note: string | InvoiceNote): InvoiceNote => (typeof note === "string" ? { text: note } : note)

/** Already paid (BT-113); VAT category B always has it, for the VAT that the buyer pays to the tax office. */
export const prepaidOf = (invoice: CoreInvoiceInput, totals: InvoiceTotals): string | undefined =>
  invoice.prepaidAmount !== undefined || totals.vatBreakdown.some((g) => g.category === "B") ? totals.prepaid : undefined

export const percentPart = (a: Adjustment): Extract<Adjustment, { percent: unknown }> | undefined => ("percent" in a && a.percent !== undefined ? a : undefined)

/** btoa takes a binary string; build it in parts because argument lists are limited. */
export const toBase64 = (bytes: Uint8Array): string => {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
