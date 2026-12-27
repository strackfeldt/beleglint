// Public contracts of beleglint/read. The fields are those of beleglint/create; only what a received
// document can do differently is defined here.
import type { Adjustment, Attachment, BankAccount, CoreBuyer, CoreInvoiceInput, CorePayment, CoreSeller, InvoiceTotals, Line, PaymentDiscount, Vat } from "../create/types.ts"
import type { Syntax } from "../types.ts"

/** They say which fields an object has, so an object without one does not exist. */
type Discriminator = "category" | "method"
/** Received documents may use other codes than createInvoice accepts. */
type Code = "typeCode" | "code"

/**
 * T as a received document may state it: every field can be missing, and decimals are exact strings.
 * Derived from the input of createInvoice, so both always have the same fields.
 */
export type Received<T> = T extends number
  ? string
  : T extends string | Uint8Array
    ? T
    : T extends ReadonlyArray<infer Item>
      ? ReadonlyArray<Received<Item>>
      : { readonly [K in keyof T as K extends Discriminator ? K : never]: T[K] } & {
          readonly [K in keyof T as K extends Discriminator ? never : K]?: K extends Code ? string : Received<Exclude<T[K], undefined>>
        }

export type ReceivedSeller = Received<CoreSeller>
export type ReceivedBuyer = Received<CoreBuyer>
export type ReceivedVat = Received<Vat>
export type ReceivedPayment = Received<CorePayment>
export type ReceivedBankAccount = Received<BankAccount>
/** Without the distinction between a file and a reference, because a document can lack any part. */
export type ReceivedAttachment = Received<Attachment>
export type ReceivedAdjustment = Received<Adjustment>
/** Always with `days` or `until`, as the document has it, if it says when the discount ends. */
export type ReceivedDiscount = Received<PaymentDiscount>
export type ReceivedLine = Received<Line>

/** The input of createInvoice, for any profile, as far as the document states it. */
export type ReceivedInvoice = Omit<Received<CoreInvoiceInput>, "lines" | "expectedTotals"> & {
  /** Empty if the document has none. */
  readonly lines: ReadonlyArray<ReceivedLine>
}

/** The amounts written in the document, digit for digit. Nothing is calculated, checked or filled in. */
export interface StatedTotals extends Received<Omit<InvoiceTotals, "lines" | "vatBreakdown">> {
  /** One entry for each of `invoice.lines`, in the same order. */
  readonly lines: ReadonlyArray<{ readonly id?: string; readonly net?: string }>
  /** `category` is the code as stated, also one that createInvoice does not know. */
  readonly vatBreakdown: ReadonlyArray<{
    readonly category?: string
    readonly rate?: string
    readonly taxable?: string
    readonly tax?: string
    readonly exemptionReason?: string
    readonly exemptionCode?: string
  }>
}

/**
 * - `no-field`: the object has no field for this content.
 * - `repeated`: the field holds one value, and the document has more; the others are reported.
 * - `unsupported-value`: the field cannot hold the value, e.g. a malformed date or number, or an
 *   unknown VAT category.
 * - `conflict`: it contradicts a value next to it, e.g. an amount in another currency than the
 *   invoice, or a percentage that does not give the stated amount.
 */
export type UnmappedReason = "no-field" | "repeated" | "unsupported-value" | "conflict"

/** Content of the document that is not in `invoice`, `totals` or `document`. */
export interface UnmappedContent {
  /** XPath of the element or attribute, written like the `location` of a finding. "…" stands for parts that are unusually long, or if there are very many. */
  readonly location: string
  /** The text as it is in the document. */
  readonly value: string
  /** Attributes of the element, e.g. `{ currencyID: "USD" }`. */
  readonly attributes?: Readonly<Record<string, string>>
  readonly reason: UnmappedReason
  /** EN 16931 term such as "BT-84", if it is one whose content does not always fit a field. */
  readonly term?: string
}

export interface ReadDocument {
  readonly source: "xml" | "pdf"
  readonly syntax: Syntax
  /** Name of the invoice file in the PDF. */
  readonly attachment?: string
  /** Names of the other files embedded in the PDF. They are not read. */
  readonly otherFiles?: ReadonlyArray<string>
  /** BT-24, which says which rules the invoice claims to follow. */
  readonly specificationId?: string
}

export interface ReadOptions {
  /** How many tags and attributes the invoice may have, default 1,500,000. More need more memory, around 1 GB for each million. */
  readonly maxTags?: number
}

export interface ReadResult {
  readonly document: ReadDocument
  readonly invoice: ReceivedInvoice
  readonly totals: StatedTotals
  /** Everything else the document says, in document order. Empty: all it says is in the other fields. */
  readonly unmapped: ReadonlyArray<UnmappedContent>
}
