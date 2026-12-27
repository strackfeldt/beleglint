// Public contracts of beleglint/create. Names in the comments (BT-…, BG-…) are the EN 16931 terms.
//
// Types that start with Core hold what EN 16931 requires. XRechnung requires more; its types extend
// them under the plain names, because it is the default.
import type { BeleglintValidator } from "../index.ts"
import type { Report, Severity } from "../types.ts"
import type { CREDIT_NOTE_CODES, INVOICE_CODES, PEPPOL_CODES, TRANSFER_CODES, XRECHNUNG_CODES } from "./codes.ts"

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
 * - `L` IGIC (Canary Islands), `M` IPSI (Ceuta and Melilla), `B` Italian split payment
 */
export type Vat =
  | { readonly category: "S"; readonly rate: Decimal }
  | { readonly category: "L"; readonly rate: Decimal }
  | { readonly category: "M"; readonly rate: Decimal }
  | { readonly category: "B"; readonly rate: Decimal }
  | { readonly category: "Z" }
  /** Needs a reason, a code (VATEX) or both. */
  | { readonly category: "E"; readonly exemptionReason: string; readonly exemptionCode?: string }
  | { readonly category: "E"; readonly exemptionReason?: undefined; readonly exemptionCode: string }
  /** Code (VATEX) and German reason text have defaults. */
  | { readonly category: "AE"; readonly exemptionReason?: string; readonly exemptionCode?: string }
  | { readonly category: "K"; readonly exemptionReason?: string; readonly exemptionCode?: string }
  | { readonly category: "G"; readonly exemptionReason?: string; readonly exemptionCode?: string }
  | { readonly category: "O"; readonly exemptionReason?: string; readonly exemptionCode?: string }

export interface CoreAddress {
  readonly line1?: string
  readonly line2?: string
  readonly line3?: string
  readonly postalCode?: string
  readonly city?: string
  readonly subdivision?: string
  /** ISO 3166-1 alpha-2, e.g. "DE". */
  readonly country: string
}

export interface Address extends CoreAddress {
  readonly postalCode: string
  readonly city: string
}

export interface Contact {
  readonly name?: string
  readonly phone?: string
  readonly email?: string
}

export interface CoreParty {
  /** Legal name (BT-27, BT-44). */
  readonly name: string
  readonly tradingName?: string
  readonly address: CoreAddress
  /** VAT identifier with country prefix (BT-31, BT-48). */
  readonly vatId?: string
  /** Legal registration, e.g. the commercial register number (BT-30, BT-47). */
  readonly registrationId?: Identifier
  /** Where the invoice is sent from or to (BT-34, BT-49); scheme "EM" is an e-mail address. */
  readonly electronicAddress?: { readonly scheme: string; readonly value: string }
  readonly contact?: Contact
}

export interface Party extends CoreParty {
  readonly address: Address
  readonly electronicAddress: { readonly scheme: string; readonly value: string }
}

export interface CoreSeller extends CoreParty {
  /** Tax number, "Steuernummer" (BT-32). */
  readonly taxNumber?: string
  /** Further legal information (BT-33). */
  readonly legalInfo?: string
  /** BT-29 */
  readonly identifiers?: ReadonlyArray<Identifier>
}

export interface Seller extends CoreSeller, Party {
  readonly address: Address
  readonly electronicAddress: Party["electronicAddress"]
  /** XRechnung requires all three (BR-DE-5, BR-DE-6, BR-DE-7). */
  readonly contact: Required<Contact>
}

export interface CoreBuyer extends CoreParty {
  /** BT-46 */
  readonly identifier?: Identifier
}

export interface Buyer extends CoreBuyer, Party {
  readonly address: Address
  readonly electronicAddress: Party["electronicAddress"]
}

/** Who receives the payment, if it is not the seller (BG-10). */
export interface Payee {
  /** BT-59; must differ from the seller's name. */
  readonly name: string
  /** BT-60 */
  readonly identifier?: Identifier
  /** Legal registration (BT-61). */
  readonly registrationId?: Identifier
}

/** Who pays the VAT for the seller, "Steuervertreter" or "Fiskalvertreter" (BG-11). */
export interface TaxRepresentative {
  /** BT-62 */
  readonly name: string
  /** VAT identifier with country prefix (BT-63). */
  readonly vatId: string
  /** BG-12 */
  readonly address: CoreAddress
}

/** An allowance or charge: a fixed amount, or a percentage of a base amount. Needs a reason, a code or both. */
export type Adjustment = (
  | { readonly reason: string; /** UNTDID 5189 / 7161 */ readonly reasonCode?: string }
  | { readonly reason?: undefined; readonly reasonCode: string }
) & (
  | { readonly amount: Decimal }
  | { readonly percent: Decimal; readonly baseAmount: Decimal }
)

/** Start, end or both. */
export interface Period {
  readonly start?: IsoDate
  readonly end?: IsoDate
}

/** A classification of the item, e.g. a CPV or customs tariff number (BT-158). */
export interface Classification {
  readonly code: string
  /** UNTDID 7143, e.g. "STI" for CPV or "HS" for the customs tariff. */
  readonly list: string
  readonly listVersion?: string
}

/** An order or a delivery note. */
export interface DocumentReference {
  readonly number: string
  readonly issueDate?: IsoDate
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
  /** Price before `priceDiscount`, without VAT (BT-148). `unitPrice` must be exactly `grossPrice` − `priceDiscount`. */
  readonly grossPrice?: Decimal
  /** Discount on the price (BT-147), for as many units as the price. Needs `grossPrice`. */
  readonly priceDiscount?: Decimal
  /** The price is for this many units (BT-149), default 1. */
  readonly priceBaseQuantity?: Decimal
  readonly vat: Vat
  readonly allowances?: ReadonlyArray<Adjustment>
  readonly charges?: ReadonlyArray<Adjustment>
  readonly period?: Period
  readonly note?: string
  readonly sellerItemId?: string
  readonly buyerItemId?: string
  /** Number from a common scheme, e.g. a GTIN with the scheme "0160" (BT-157). */
  readonly standardItemId?: Required<Identifier>
  readonly classifications?: ReadonlyArray<Classification>
  /** ISO 3166-1 alpha-2 (BT-159). */
  readonly originCountry?: string
  /** Properties of the item, e.g. its color (BG-32). */
  readonly attributes?: ReadonlyArray<{ readonly name: string; readonly value: string }>
  /** Line of the buyer's order (BT-132). */
  readonly orderLineId?: string
  /**
   * The buyer's order that the line belongs to. Only in the profile `extended`; elsewhere an invoice has one order,
   * its own `orderReference`. If both are given, they must name the same order.
   */
  readonly orderReference?: DocumentReference
  /** The delivery note for the line, and the line in it. Only in the profile `extended`. If the invoice names one, too, it must be the same. */
  readonly deliveryNoteReference?: DocumentReference & { readonly lineId?: string }
  /** What the line is about, e.g. a meter (BT-128). The scheme is a UNTDID 1153 code. */
  readonly invoicedObject?: Identifier
  /** Where the buyer books the line (BT-133). */
  readonly accountingReference?: string
}

export interface IbanAccount {
  readonly iban: string
  readonly accountId?: undefined
  readonly bic?: string
  readonly accountName?: string
}
/** An account without an IBAN, by its national number. */
export interface OtherAccount {
  readonly accountId: string
  readonly iban?: undefined
  readonly bic?: string
  readonly accountName?: string
}
/** A bank account (BG-17). */
export type BankAccount = IbanAccount | OtherAccount

interface AnyPayment {
  /** The payment means in words (BT-82). */
  readonly text?: string
  /** For the bank statement (BT-83). */
  readonly reference?: string
}

interface AnyTransfer extends AnyPayment {
  readonly method: "transfer"
  /** More accounts to choose from. */
  readonly furtherAccounts?: ReadonlyArray<BankAccount>
}

/** To an account with an IBAN. */
export interface IbanTransfer extends AnyTransfer, IbanAccount {
  /** 58 (default) is a SEPA credit transfer, 30 any other. Or another UNTDID 4461 code for a transfer. */
  readonly code?: (typeof TRANSFER_CODES)[number]
}
/** To an account without an IBAN, so it cannot be a SEPA transfer. */
export interface OtherTransfer extends AnyTransfer, OtherAccount {
  /** 30 (default) is any credit transfer. Or another UNTDID 4461 code for a transfer, except 58. */
  readonly code?: Exclude<(typeof TRANSFER_CODES)[number], "58">
}

/** Whose creditor identifier (BT-90) it is, default "seller". CII has no place for this. */
type CreditorIdOwner = "seller" | "payee"

type SharedPayment =
  | IbanTransfer
  | OtherTransfer
  /** 48 (default) is any payment card, 54 a credit card, 55 a debit card. */
  | (AnyPayment & {
      readonly method: "card"
      readonly code?: "48" | "54" | "55"
      /** The last 4 to 6 digits (BT-87), never the full number. */
      readonly cardNumber: string
      /** BT-88 */
      readonly cardholder?: string
    })
  /** Any other UNTDID 4461 code, e.g. "10" for cash. */
  | (AnyPayment & { readonly method: "other"; readonly code: string })

/** The creditor identifier (BT-90); its owner says nothing without it. */
type CoreCreditorId = { readonly creditorId: string; readonly creditorIdOwner?: CreditorIdOwner } | { readonly creditorId?: string; readonly creditorIdOwner?: undefined }

export type CorePayment =
  | SharedPayment
  | (AnyPayment & { readonly method: "sepa-direct-debit"; readonly code?: "49" | "59"; readonly mandateId?: string; readonly debtorIban?: string } & CoreCreditorId)

export type Payment =
  | SharedPayment
  /** 59 (default) is a SEPA direct debit, 49 any other. */
  | (AnyPayment & { readonly method: "sepa-direct-debit"; readonly code?: "49" | "59"; readonly mandateId: string; readonly creditorId: string; readonly creditorIdOwner?: CreditorIdOwner; readonly debtorIban: string })

/** A supporting document (BG-24) as a file in the invoice. */
export interface Attachment {
  readonly id: string
  readonly description?: string
  /** Where the document is, too (BT-124). */
  readonly url?: string
  readonly filename: string
  readonly mimeType: string
  readonly content: Uint8Array
}

/** A supporting document (BG-24) outside the invoice: a link, or only a reference. */
export interface AttachmentReference {
  readonly id: string
  readonly description?: string
  /** Where the document is (BT-124). */
  readonly url?: string
  readonly filename?: undefined
  readonly mimeType?: undefined
  readonly content?: undefined
}

/** A note with the subject it is about (BG-1). */
export interface InvoiceNote {
  readonly text: string
  /** UNTDID 4451, e.g. "REG" for regulatory information (BT-21). */
  readonly subjectCode?: string
}

/**
 * A discount for early payment, "Skonto". It does not change the amount due. The end is a number of days after the
 * issue date, or a date. ZUGFeRD EXTENDED has fields for it; everywhere else it becomes a line of the payment terms.
 */
export type PaymentDiscount = {
  /** 0 to 100, with at most two decimals. */
  readonly percent: Decimal
  /** What the percentage applies to, including VAT, if it is not the amount due. */
  readonly baseAmount?: Decimal
  /** The discount in your own system. Any difference to the percentage, even one cent, is an error. */
  readonly amount?: Decimal
} & (
  | { /** Whole days after the issue date. */ readonly days: Decimal; readonly until?: undefined }
  | { /** The last day. */ readonly until: IsoDate; readonly days?: undefined }
)

export interface Delivery {
  /** BT-72 */
  readonly date?: IsoDate
  /** BT-70 */
  readonly name?: string
  /** Where the delivery went, e.g. a GLN with the scheme "0088" (BT-71). */
  readonly locationId?: Identifier
  readonly address?: Address
}
export interface CoreDelivery extends Omit<Delivery, "address"> {
  readonly address?: CoreAddress
}

/** The VAT total in the currency of the tax declaration, if the invoice is in another one. */
export interface TaxCurrency {
  /** ISO 4217 (BT-6). */
  readonly currency: string
  /** Total VAT in this currency (BT-111). Never calculated: which exchange rate applies is a tax decision. */
  readonly vat: Decimal
}

/** What an EN 16931 invoice can hold, with only the fields that EN 16931 itself requires. */
export interface CoreInvoiceInput {
  /** BT-1 */
  readonly number: string
  /** BT-2 */
  readonly issueDate: IsoDate
  /** BT-3, default "380" (invoice). "381" is a credit note, "384" a corrected invoice. */
  readonly typeCode?: (typeof INVOICE_CODES | typeof CREDIT_NOTE_CODES)[number]
  /** The process the invoice belongs to (BT-23). XRechnung has a default. */
  readonly businessProcess?: string
  /** ISO 4217, default "EUR" (BT-5). */
  readonly currency?: string
  readonly taxCurrency?: TaxCurrency
  /** BT-10; for German authorities the Leitweg-ID. */
  readonly buyerReference?: string
  /** When the full amount is due, without any discount (BT-9). */
  readonly dueDate?: IsoDate
  /** Free text (BT-20). */
  readonly paymentTerms?: string
  readonly paymentDiscounts?: ReadonlyArray<PaymentDiscount>
  readonly notes?: ReadonlyArray<string | InvoiceNote>
  /** Number of the buyer's order (BT-13). */
  readonly orderReference?: string
  /** Number the seller gave the order (BT-14). */
  readonly salesOrderReference?: string
  /** BT-16 */
  readonly despatchAdviceReference?: string
  /** BT-15 */
  readonly receivingAdviceReference?: string
  /** The delivery note for the whole invoice. Only in the profile `extended`. */
  readonly deliveryNoteReference?: DocumentReference
  /** Tender or lot (BT-17). */
  readonly tenderReference?: string
  readonly contractReference?: string
  readonly projectReference?: string
  /** What the invoice is about, e.g. a meter or subscription (BT-18). The scheme is a UNTDID 1153 code. */
  readonly invoicedObject?: Identifier
  /** Where the buyer books the invoice (BT-19). */
  readonly accountingReference?: string
  /** When the VAT becomes due (BT-7). Give this or `taxPointEvent`. */
  readonly taxPointDate?: IsoDate
  /** The event that makes the VAT due, if its date is not known yet (BT-8). */
  readonly taxPointEvent?: "issue" | "delivery" | "payment"
  /** The invoices this one corrects or credits (BG-3). CII holds one at most, except in the profile `extended`. */
  readonly precedingInvoices?: ReadonlyArray<{ readonly number: string; readonly issueDate?: IsoDate }>
  readonly seller: CoreSeller
  readonly buyer: CoreBuyer
  readonly payee?: Payee
  readonly taxRepresentative?: TaxRepresentative
  readonly delivery?: CoreDelivery
  readonly period?: Period
  readonly payment?: CorePayment
  /** At least one. */
  readonly lines: ReadonlyArray<Line>
  readonly allowances?: ReadonlyArray<Adjustment & { readonly vat: Vat }>
  readonly charges?: ReadonlyArray<Adjustment & { readonly vat: Vat }>
  /** Already paid, including VAT (BT-113). Only reduces the amount due. The VAT of category B is added to it. */
  readonly prepaidAmount?: Decimal
  /** BT-114 */
  readonly roundingAmount?: Decimal
  readonly attachments?: ReadonlyArray<Attachment | AttachmentReference>
  /** Totals of your own system. Any difference, even one cent, rejects the invoice. Never written to it. */
  readonly expectedTotals?: { readonly net?: Decimal; readonly vat?: Decimal; readonly gross?: Decimal; readonly due?: Decimal }
}

/** An XRechnung invoice: EN 16931 plus the fields the German rules require. */
export interface InvoiceInput extends CoreInvoiceInput {
  /** BT-3, default "380" (invoice). "381" is a credit note, "384" a corrected invoice. */
  readonly typeCode?: (typeof XRECHNUNG_CODES)[number]
  /** BT-10; for German authorities the Leitweg-ID. */
  readonly buyerReference: string
  readonly seller: Seller
  readonly buyer: Buyer
  readonly delivery?: Delivery
  readonly payment: Payment
}

export type PeppolPayment =
  | SharedPayment
  /** 59 (default) is a SEPA direct debit, 49 any other. */
  | (AnyPayment & { readonly method: "sepa-direct-debit"; readonly code?: "49" | "59"; readonly mandateId: string; readonly debtorIban?: string } & CoreCreditorId)

/**
 * A Peppol BIS Billing 3 invoice: EN 16931 plus the fields that Peppol requires everywhere. The rules of
 * some countries require more, for example if seller and buyer are both in Germany.
 */
export type PeppolInvoiceInput = CoreInvoiceInput & {
  /** BT-3, default "380" (invoice). "381" is a credit note. "326" and "384" are only for some countries. */
  readonly typeCode?: (typeof PEPPOL_CODES)[number]
  readonly seller: CoreSeller & Pick<Party, "electronicAddress">
  readonly buyer: CoreBuyer & Pick<Party, "electronicAddress">
  readonly payment?: PeppolPayment
} & ({ readonly buyerReference: string } | { readonly orderReference: string })

/** What each profile needs as input. */
export interface ProfileInputs {
  /** XRechnung 3.0 */
  readonly xrechnung: InvoiceInput
  /** Plain EN 16931, which is also the ZUGFeRD/Factur-X profile EN 16931 (COMFORT). */
  readonly en16931: CoreInvoiceInput
  /** Peppol BIS Billing 3, only in UBL. */
  readonly peppol: PeppolInvoiceInput
  /** The ZUGFeRD/Factur-X profile EXTENDED, only in CII. */
  readonly extended: CoreInvoiceInput
}
export type Profile = keyof ProfileInputs
/** The input for a profile. If the profile is only known at run time, that of XRechnung, which has the fields of all. */
export type InputFor<P extends Profile> = "xrechnung" extends P ? InvoiceInput : "peppol" extends P ? PeppolInvoiceInput : ProfileInputs[P]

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
  /** `prepaidAmount` and the VAT of category B, which the buyer pays to the tax office. */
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

/** Which specification the invoice follows. Default "xrechnung"; every other profile must be named. */
export type ProfileOption<P extends Profile = Profile> = "xrechnung" extends P ? { readonly profile?: P } : { readonly profile: P }

/** Peppol invoices are only written as UBL, and EXTENDED only exists in CII. */
export type SyntaxOption<P extends Profile = Profile> = { readonly syntax: [P] extends ["peppol"] ? "ubl" : [P] extends ["extended"] ? "cii" : "ubl" | "cii" }

interface CheckOptions {
  /** Check the result with the official rules. Default true. Input checks always run. */
  readonly validate?: boolean
  /** Validator to use. Needed in browsers and Workers, which must say where the rules come from. */
  readonly validator?: Pick<BeleglintValidator, "validate">
}
/** The rules of OpenPeppol are not part of beleglint, so a Peppol invoice needs a validator that has them. */
type PeppolCheckOptions = (CheckOptions & { readonly validate: false }) | (CheckOptions & { readonly validator: Pick<BeleglintValidator, "validate"> })

/**
 * Without a type argument, options for any profile; they go with an `InvoiceInput`, which has the fields of all.
 * To create a `CoreInvoiceInput`, use `CreateOptions<"en16931">`.
 */
export type CreateOptions<P extends Profile = Profile> = ProfileOption<P> & SyntaxOption<P> & ([P] extends ["peppol"] ? PeppolCheckOptions : CheckOptions)

export interface CreatedInvoice {
  readonly xml: string
  readonly totals: InvoiceTotals
  /** Warnings and information; errors reject. */
  readonly issues: ReadonlyArray<InvoiceIssue>
  /** Missing with `validate: false`. */
  readonly report?: Report
}
