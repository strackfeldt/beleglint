// Calls as users of the package write them. check-package.mjs compiles this against the packed types;
// it never runs.
import { type Attachment, type BankAccount, calculateTotals, type CreateOptions, createInvoice, type InvoiceInput, type CoreInvoiceInput, type CorePayment, CREDIT_NOTE_CODES, INVOICE_CODES, type Payment, type PeppolInvoiceInput, type TRANSFER_CODES, type Vat } from "beleglint/create"
import { createValidator, InputError, NoMatchingRuleSet } from "beleglint"
import { OutputProfileError, PdfInputError } from "beleglint/pdf"
import { readPeppolRules } from "beleglint/peppol"

declare const invoices: InvoiceInput[]
declare const invoice: InvoiceInput
declare const plain: CoreInvoiceInput
declare const peppol: PeppolInvoiceInput

export const dues: string[] = invoices.map(calculateTotals).map((totals) => totals.due)
calculateTotals(invoice)
calculateTotals(plain, { profile: "en16931" })
// @ts-expect-error XRechnung needs more fields.
calculateTotals(plain)

await createInvoice(invoice, { syntax: "ubl" })
await createInvoice(plain, { syntax: "cii", profile: "en16931" })
// @ts-expect-error The profile must be named.
await createInvoice(plain, { syntax: "cii" })

await createInvoice(plain, { syntax: "cii", profile: "extended" })
await createInvoice({ ...plain, paymentDiscounts: [{ percent: 2, days: 14 }, { percent: "1.5", until: "2027-01-31", baseAmount: "100.00" }] }, { syntax: "cii", profile: "extended" })
await createInvoice({ ...plain, deliveryNoteReference: { number: "LS-1" }, lines: plain.lines.map((l) => ({ ...l, orderReference: { number: "PO-1", issueDate: "2026-12-01" }, deliveryNoteReference: { number: "LS-1", lineId: "1" } })) }, { syntax: "cii", profile: "extended" })
// @ts-expect-error EXTENDED only exists in CII.
await createInvoice(plain, { syntax: "ubl", profile: "extended" })
// @ts-expect-error A discount ends after some days or on a date.
await createInvoice({ ...plain, paymentDiscounts: [{ percent: 2 }] }, { syntax: "cii", profile: "extended" })
const options: CreateOptions = { syntax: "cii", profile: "en16931" }
await createInvoice(invoice, options)
const plainOptions: CreateOptions<"en16931"> = { syntax: "cii", profile: "en16931" }
await createInvoice(plain, plainOptions)
export interface MyOptions extends CreateOptions {
  readonly tenant: string
}

export interface MyAttachment extends Attachment {
  readonly label: string
}
export const size = (attachment: Attachment): number => attachment.content.byteLength
export const embedded = (invoice.attachments ?? []).flatMap((a) => (a.content ? [a.filename.trim()] : []))

export const account = (payment: Payment): string | undefined => {
  if (payment.method !== "transfer") return undefined
  if (payment.iban !== undefined) return payment.iban.trim()
  // @ts-expect-error SEPA needs an IBAN.
  if (payment.code === "58") return undefined
  return payment.accountId.trim()
}
// @ts-expect-error The owner of the creditor identifier needs the identifier.
export const owner: CorePayment = { method: "sepa-direct-debit", creditorIdOwner: "payee" }
export const debit: CorePayment = { method: "sepa-direct-debit", creditorId: "DE98ZZZ09999999999", creditorIdOwner: "payee" }
export const transferCode: (typeof TRANSFER_CODES)[number] = "30"

export const accounts: BankAccount[] = [{ iban: "DE02120300000000202051" }, { accountId: "0532013000" }]
// @ts-expect-error One or the other.
export const both: BankAccount = { iban: "DE02120300000000202051", accountId: "0532013000" }

export const categories: Array<Extract<Vat, { category: "L" }> | Extract<Vat, { category: "O" }>> = [{ category: "L", rate: 7 }, { category: "O" }]
export const rateOf = (vat: Extract<Vat, { category: "S" }>) => vat.rate

export const typeCodes: ReadonlyArray<NonNullable<CoreInvoiceInput["typeCode"]>> = [...INVOICE_CODES, ...CREDIT_NOTE_CODES]

export const withPeppol = createValidator({ customRuleSets: await readPeppolRules("peppol-rules") })
await createInvoice(peppol, { syntax: "ubl", profile: "peppol", validator: withPeppol })
await createInvoice(peppol, { syntax: "ubl", profile: "peppol", validate: false })
calculateTotals(peppol, { profile: "peppol" })
const peppolOptions: CreateOptions<"peppol"> = { syntax: "ubl", profile: "peppol", validator: withPeppol }
await createInvoice(peppol, peppolOptions)
// @ts-expect-error The rules of OpenPeppol are needed.
await createInvoice(peppol, { syntax: "ubl", profile: "peppol" })
// @ts-expect-error Peppol is only UBL.
await createInvoice(peppol, { syntax: "cii", profile: "peppol", validator: withPeppol })
// @ts-expect-error Peppol needs more fields.
await createInvoice(plain, { syntax: "ubl", profile: "peppol", validator: withPeppol })
export const problemOf = (error: unknown): string => {
  if (error instanceof InputError || error instanceof NoMatchingRuleSet || error instanceof PdfInputError) return error.advice?.code === "peppol-rules" ? "Ask for the rules." : (error.advice?.problem ?? error.message)
  return error instanceof OutputProfileError ? error.message : "unknown"
}
