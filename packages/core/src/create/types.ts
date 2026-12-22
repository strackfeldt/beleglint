// Public contracts of beleglint/create. Names in the comments (BT-…, BG-…) are the EN 16931 terms.
import type { BeleglintValidator } from "../index.ts"
import type { Report, Severity } from "../types.ts"

/** An exact decimal such as "12.50". A number is read as its shortest decimal text. */
export type Decimal = number | string
/** A calendar date, "YYYY-MM-DD". Not a Date, which would depend on the time zone. */
export type IsoDate = string

export interface Identifier {
  readonly value: string
  /** ISO 6523 code of the identifier scheme, e.g. "0088" for a GLN. */
  readonly scheme?: string
}

/**
 * VAT category and what goes with it. beleglint never derives a category; that is a tax decision.
 *
 * - `S` standard or reduced rate, `Z` zero rated, `E` exempt
 * - `AE` reverse charge, `K` intra-community supply, `G` export outside the EU, `O` not subject to VAT
 */
export type Vat =
  | { readonly category: "S"; readonly rate: Decimal }
  | { readonly category: "Z" }
  | { readonly category: "E"; readonly exemptionReason: string; readonly exemptionCode?: string }
  /** Code (VATEX) and German reason text have defaults. */
  | { readonly category: "AE" | "K" | "G" | "O"; readonly exemptionReason?: string; readonly exemptionCode?: string }

export interface Address {
  readonly line1?: string
  readonly line2?: string
  readonly line3?: string
  readonly postalCode: string
  readonly city: string
  readonly subdivision?: string
  /** ISO 3166-1 alpha-2, e.g. "DE". */
  readonly country: string
}

export interface Contact {
  readonly name?: string
  readonly phone?: string
  readonly email?: string
}

export interface Party {
  /** Legal name (BT-27, BT-44). */
  readonly name: string
  readonly tradingName?: string
  readonly address: Address
  /** VAT identifier with country prefix (BT-31, BT-48). */
  readonly vatId?: string
  /** Legal registration, e.g. the commercial register number (BT-30, BT-47). */
  readonly registrationId?: Identifier
  /** Where the invoice is sent from or to (BT-34, BT-49); scheme "EM" is an e-mail address. */
  readonly electronicAddress: { readonly scheme: string; readonly value: string }
  readonly contact?: Contact
}

export interface Seller extends Party {
  /** Tax number, "Steuernummer" (BT-32). */
  readonly taxNumber?: string
  /** Further legal information (BT-33). */
  readonly legalInfo?: string
  /** BT-29 */
  readonly identifiers?: ReadonlyArray<Identifier>
  /** XRechnung requires all three (BR-DE-5, BR-DE-6, BR-DE-7). */
  readonly contact: Required<Contact>
}

export interface Buyer extends Party {
  /** BT-46 */
  readonly identifier?: Identifier
}

/** An allowance or charge: a fixed amount, or a percentage of a base amount. */
export type Adjustment = { readonly reason: string; /** UNTDID 5189 / 7161 */ readonly reasonCode?: string } & (
  | { readonly amount: Decimal }
  | { readonly percent: Decimal; readonly baseAmount: Decimal }
)

/** Start, end or both. */
export interface Period {
  readonly start?: IsoDate
  readonly end?: IsoDate
}

export interface Line {
  /** BT-126, default "1", "2", … */
  readonly id?: string
  /** BT-153 */
  readonly name: string
  readonly description?: string
  /** BT-129; negative for a correction. */
  readonly quantity: Decimal
  /** BT-130, UN/ECE Recommendation 20/21, e.g. "HUR" (hour) or "C62" (piece). */
  readonly unit: string
  /** Net price without VAT (BT-146). Not negative and never rounded. */
  readonly unitPrice: Decimal
  /** The price is for this many units (BT-149), default 1. */
  readonly priceBaseQuantity?: Decimal
  readonly vat: Vat
  readonly allowances?: ReadonlyArray<Adjustment>
  readonly charges?: ReadonlyArray<Adjustment>
  readonly period?: Period
  readonly note?: string
  readonly sellerItemId?: string
  readonly buyerItemId?: string
  /** Line of the buyer's order (BT-132). */
  readonly orderLineId?: string
}

export type Payment =
  /** 58 (default) is a SEPA credit transfer, 30 any other. */
  | { readonly method: "transfer"; readonly code?: "30" | "58"; readonly iban: string; readonly bic?: string; readonly accountName?: string; readonly reference?: string }
  | { readonly method: "sepa-direct-debit"; readonly mandateId: string; readonly creditorId: string; readonly debtorIban: string; readonly reference?: string }
  /** Any other UNTDID 4461 code, e.g. "10" for cash. */
  | { readonly method: "other"; readonly code: string; readonly text?: string; readonly reference?: string }

export interface Attachment {
  readonly id: string
  readonly description?: string
  readonly filename: string
  readonly mimeType: string
  readonly content: Uint8Array
}

export interface InvoiceInput {
  /** BT-1 */
  readonly number: string
  /** BT-2 */
  readonly issueDate: IsoDate
  /** BT-3, default "380" (invoice). "381" is a credit note, "384" a corrected invoice. */
  readonly typeCode?: "326" | "380" | "381" | "384" | "389" | "875" | "876" | "877"
  /** ISO 4217, default "EUR" (BT-5). */
  readonly currency?: string
  /** BT-10; for German authorities the Leitweg-ID. */
  readonly buyerReference: string
  readonly dueDate?: IsoDate
  readonly paymentTerms?: string
  readonly notes?: ReadonlyArray<string>
  readonly orderReference?: string
  readonly contractReference?: string
  readonly projectReference?: string
  /** The invoices this one corrects or credits (BG-3). CII holds one at most. */
  readonly precedingInvoices?: ReadonlyArray<{ readonly number: string; readonly issueDate?: IsoDate }>
  readonly seller: Seller
  readonly buyer: Buyer
  readonly delivery?: { readonly date?: IsoDate; readonly name?: string; readonly address?: Address }
  readonly period?: Period
  readonly payment: Payment
  /** At least one. */
  readonly lines: ReadonlyArray<Line>
  readonly allowances?: ReadonlyArray<Adjustment & { readonly vat: Vat }>
  readonly charges?: ReadonlyArray<Adjustment & { readonly vat: Vat }>
  /** Already paid, including VAT (BT-113). Only reduces the amount due. */
  readonly prepaidAmount?: Decimal
  /** BT-114 */
  readonly roundingAmount?: Decimal
  readonly attachments?: ReadonlyArray<Attachment>
  /** Totals of your own system. Any difference, even one cent, rejects the invoice. Never written to it. */
  readonly expectedTotals?: { readonly net?: Decimal; readonly vat?: Decimal; readonly gross?: Decimal; readonly due?: Decimal }
}

/** Exact amounts with two decimals. */
export interface InvoiceTotals {
  readonly lines: ReadonlyArray<{ readonly id: string; readonly net: string }>
  readonly vatBreakdown: ReadonlyArray<{
    readonly category: Vat["category"]
    readonly rate: string
    readonly taxable: string
    readonly tax: string
    readonly exemptionReason?: string
    readonly exemptionCode?: string
  }>
  /** Sum of the line nets. */
  readonly lineTotal: string
  /** Sums of the document-level adjustments. */
  readonly allowances: string
  readonly charges: string
  readonly net: string
  readonly vat: string
  readonly gross: string
  readonly prepaid: string
  readonly rounding: string
  readonly due: string
}

export interface InvoiceIssue {
  /** Input field, e.g. `["lines", 1, "unit"]`. Empty: the invoice as a whole. */
  readonly path: ReadonlyArray<string | number>
  /** False if `path` is only the nearest known field. */
  readonly exact: boolean
  /** `input`: a field is wrong. `totals`: `expectedTotals` differs. `rule`: an official rule. */
  readonly source: "input" | "totals" | "rule"
  readonly severity: Severity
  readonly ruleId?: string
  readonly message: string
}

export interface CreateOptions {
  readonly syntax: "ubl" | "cii"
  /** Check the result with the official rules. Default true. Input checks always run. */
  readonly validate?: boolean
  /** Validator to use. Needed in browsers and Workers, which must say where the rules come from. */
  readonly validator?: Pick<BeleglintValidator, "validate">
}

export interface CreatedInvoice {
  readonly xml: string
  readonly totals: InvoiceTotals
  /** Warnings and information; errors reject. */
  readonly issues: ReadonlyArray<InvoiceIssue>
  /** Missing with `validate: false`. */
  readonly report?: Report
}
