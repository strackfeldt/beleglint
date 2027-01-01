// The description of the API, served as /openapi.json. The HTTP server takes its routes from here,
// the types of beleglint keep the schemas complete (`object` below), and the tests compare both with
// real answers.
import type { Report } from "beleglint"
import { CREDIT_NOTE_CODES, INVOICE_CODES, TRANSFER_CODES } from "beleglint/create"
import type {
  Address, Adjustment, Attachment, AttachmentReference, Buyer, Classification, Contact, CoreAddress, CoreBuyer, CoreDelivery, CoreInvoiceInput, CorePayment, CoreSeller, CreatedInvoice, Decimal, Delivery,
  IbanAccount, IbanTransfer, Identifier, InvoiceInput, InvoiceIssue, InvoiceNote, InvoiceTotals, Line, OtherAccount, OtherTransfer, Payee, Payment, PaymentDiscount, Period, Seller, TaxCurrency, TaxRepresentative, Vat,
} from "beleglint/create"
import type { InvoicePdf, PdfInputError, PdfProblem, PdfProblemCode } from "beleglint/pdf"
import type { ReadDocument, ReadResult, StatedTotals, UnmappedContent } from "beleglint/read"
import type { Config } from "./config.ts"
import { errorCodes, type ErrorBody, type ErrorCode } from "./errors.ts"
import * as examples from "./examples.ts"
import { MAX_VALUES } from "./json.ts"
import { about, anyOf, base64, boolean, date, decimal, input, integer, list, may, must, object, oneOf, only, received, ref, text, type Schema } from "./schema.ts"
import { maxHeaderSize } from "node:http"
import manifest from "../package.json" with { type: "json" }

const syntaxes = ["ubl-invoice", "ubl-creditnote", "cii"]
const severities = ["error", "warning", "information"]

// ---------------------------------------------------------------------------------------------
// Answers

const report = object<Report>(
  {
    valid: must(boolean("Accept the invoice. It was checked completely and there is no finding with severity `error`.")),
    complete: must(boolean("False if a step was skipped or a rule could not be evaluated. The invoice is then not fully checked, and `valid` is false.")),
    ruleSet: may(
      object<NonNullable<Report["ruleSet"]>>({
        id: must(text()),
        version: must(text()),
        title: must(text()),
        selection: must(oneOf(["auto", "manual"])),
        reason: must(text("Why these rules were used.")),
        notInForce: may(
          object<NonNullable<NonNullable<Report["ruleSet"]>["notInForce"]>>(
            {
              date: must(text("The date that counts: that of the request, else the issue date, else today.")),
              validFrom: must(text("The first day of the rules that were used.")),
              validUntil: may(text("The first day on which they no longer apply, if there is one.")),
            },
            { description: "Only if no version of these rules was in force on that date. Then the latest one that had started by then was used, or else the earliest." },
          ),
        ),
        noRuleApplied: may(boolean("Only there, as `true`, if none of the business rules is for anything in the document.")),
      }),
    ),
    document: must(
      object<Report["document"]>({
        source: must(oneOf(["xml", "pdf"])),
        attachment: may(text("Name of the XML file in a PDF.")),
        syntax: may(oneOf(syntaxes)),
        specificationId: may(text("Specification identifier (BT-24).")),
        issueDate: may(text("Issue date (BT-2).")),
        profile: may(text("ZUGFeRD / Factur-X profile, if recognised.")),
      }),
    ),
    findings: must(
      list(
        object<Report["findings"][number]>({
          ruleId: must(text("For example `BR-CO-16`, or `XSD` for an error of the XML Schema.")),
          severity: must(oneOf(severities, "Only `error` makes an invoice invalid.")),
          declared: must(oneOf(["fatal", ...severities], "Severity in the rule file, before the rule set changes it.")),
          message: must(text("The official text; German for some XRechnung rules.")),
          location: may(text("XPath of the element, for business rules.")),
          line: may(integer("Line number, for XML Schema errors.")),
          step: must(text("The step that found it.")),
        }),
      ),
    ),
    counts: must(about(object<Report["counts"]>({ error: must(integer()), warning: must(integer()), information: must(integer()) }), "Number of all findings by severity.")),
    omittedFindings: may(integer("How many findings are missing in `findings`, only for a report with more than 100,000 or very long ones. Errors are kept before warnings, and `counts` has all.")),
    steps: must(
      list(
        object<Report["steps"][number]>({
          name: must(text()),
          kind: must(oneOf(["xsd", "schematron"])),
          file: must(text()),
          status: must(oneOf(["passed", "failed", "skipped"])),
          reason: may(text("Why the step was skipped.")),
          durationMs: must({ type: "number" }),
        }),
      ),
    ),
    problems: must(
      about(
        list(
          // `ruleId` may be undefined, which JSON leaves out.
          object<Omit<Report["problems"][number], "ruleId"> & { ruleId?: string }>({ step: must(text()), ruleId: may(text()), expr: must(text()), error: must(text()) }),
        ),
        "Rules that could not be evaluated.",
      ),
    ),
    omittedProblems: may(integer("How many problems are missing in `problems`, if there are more than 10,000.")),
    durationMs: must({ type: "number" }),
  },
  { description: "The result of checking an invoice against the official rules." },
)

const totals = object<InvoiceTotals>(
  {
    lines: must(list(object<InvoiceTotals["lines"][number]>({ id: must(text()), net: must(text()) }))),
    vatBreakdown: must(
      list(
        object<InvoiceTotals["vatBreakdown"][number]>({
          category: must(ref("VatCategory")),
          rate: must(text()),
          taxable: must(text()),
          tax: must(text()),
          exemptionReason: may(text()),
          exemptionCode: may(text()),
        }),
      ),
    ),
    lineTotal: must(text("Sum of the net amounts of the lines.")),
    allowances: must(text()),
    charges: must(text()),
    net: must(text()),
    vat: must(text()),
    gross: must(text()),
    prepaid: must(text()),
    rounding: must(text()),
    due: must(text("Amount due (BT-115).")),
  },
  { description: 'Exact amounts with two decimals, such as "1140.00".' },
)

const issue = object<InvoiceIssue>({
  path: must(list({ type: ["string", "integer"] }, { description: 'The field of `invoice`, for example `["lines", 0, "unit"]`. Empty: the invoice as a whole.' })),
  exact: must(boolean("False if `path` is only the nearest known field.")),
  source: must(oneOf(["input", "totals", "rule"], "`input`: the field is wrong. `totals`: `expectedTotals` differs. `rule`: an official rule.")),
  severity: must(oneOf(severities)),
  ruleId: may(text()),
  message: must(text()),
})

const pdfReasons: Record<PdfInputError["reason"], string> = {
  pdf: "not a PDF, or damaged",
  encrypted: "the PDF is encrypted",
  signed: "the PDF is signed, and a change would break the signature",
  size: "the PDF or the invoice takes up too much memory, or the pages cannot hold the invoice",
  xml: "not a CII invoice, or not a ZUGFeRD / Factur-X profile",
  characters: "the font lacks characters of the invoice",
}
const pdfProblems: Record<PdfProblemCode, true> = { "font-not-embedded": true, font: true, color: true, image: true, annotation: true, form: true, content: true, structure: true }
const pdfProblem = object<PdfProblem>(
  { code: must(oneOf(Object.keys(pdfProblems))), message: must(text("For people.")), page: may(integer("The first page it was found on, counted from 1.")) },
  { description: "Why a PDF is not PDF/A-3." },
)
const invoicePdf = object<Omit<InvoicePdf, "pdf" | "pdfa"> & { pdf: string; pdfa?: "PDF/A-3b" }>(
  {
    pdf: must(base64("The file as Base64.")),
    pdfa: may(about(only("PDF/A-3b"), "Missing only with `allowNonConformant`, if the file is not PDF/A-3.")),
    profile: must(oneOf(["MINIMUM", "BASIC WL", "BASIC", "EN 16931", "EXTENDED", "XRECHNUNG"], "ZUGFeRD / Factur-X profile, read from the invoice (BT-24).")),
    fileName: must(oneOf(["factur-x.xml", "xrechnung.xml"], "Name of the invoice in the PDF.")),
    problems: must(list(ref("PdfProblem"), { description: "Why the file is not PDF/A-3. Empty if it is." })),
    changes: must(list(text(), { description: "What was changed in the PDF that was sent, besides adding the invoice." })),
    warnings: must(list(text(), { description: "Not against PDF/A, but against the rules of ZUGFeRD, such as pages without text." })),
  },
  { description: "A ZUGFeRD / Factur-X file." },
)

const error = object<ErrorBody>({
  error: must(
    object<ErrorBody["error"]>({
      code: must(text(`Use this in programs. Treat a code you do not know like its status: new ones may be added. At present: ${Object.keys(errorCodes).join(", ")}.`)),
      message: must(text("For people. May quote the request, and may change.")),
      issues: may(list(ref("Issue"), { description: "With `invalid-input` and `rejected`." })),
      omittedIssues: may(about(integer(), "With `invalid-input`, if there are more than 10,000 `issues`: how many are not listed.")),
      specificationId: may(text("With `no-matching-rules`, if known.")),
      profile: may(text("With `no-matching-rules`, if known.")),
      reason: may(oneOf(Object.keys(pdfReasons), `With \`unusable-input\`. ${Object.entries(pdfReasons).map(([name, meaning]) => `\`${name}\`: ${meaning}`).join(". ")}.`)),
      problems: may(list(ref("PdfProblem"), { description: "With `not-pdfa`." })),
    }),
  ),
})

// ---------------------------------------------------------------------------------------------
// The input of /v1/create. What starts with "core" is for the profile en16931, which needs less.

const country = { ...text('ISO 3166-1 alpha-2, for example "DE".'), pattern: "^[A-Z]{2}$" }
const currency = { ...text("ISO 4217."), pattern: "^[A-Z]{3}$" }

const addressLines = { line1: may(text()), line2: may(text()), line3: may(text()), subdivision: may(text()), country: must(country) }
const address = input<Address>({ ...addressLines, postalCode: must(text()), city: must(text()) })
const coreAddress = input<CoreAddress>({ ...addressLines, postalCode: may(text()), city: may(text()) })
const identifier = input<Identifier>({ value: must(text()), scheme: may(text('ISO 6523 code, for example "0088" for a GLN.')) })
const electronicAddress = input<Seller["electronicAddress"]>({ scheme: must(text('"EM" for an e-mail address.')), value: must(text()) }, { description: "Where the invoice is sent from or to (BT-34, BT-49)." })
const contact = may(input<Contact>({ name: may(text()), phone: may(text()), email: may(text()) }, { minProperties: 1 }))
const coreParty = {
  name: must(text("Legal name (BT-27, BT-44).")),
  tradingName: may(text()),
  address: must(ref("En16931Address")),
  vatId: may(text('With country prefix, for example "DE123456789" (BT-31, BT-48).')),
  registrationId: may(about(ref("Identifier"), "For example the commercial register number (BT-30, BT-47).")),
  electronicAddress: may(electronicAddress),
  contact,
}
const party = { ...coreParty, address: must(ref("Address")), electronicAddress: must(electronicAddress) }
const ofSeller = { taxNumber: may(text("Steuernummer (BT-32).")), legalInfo: may(text("Further legal information (BT-33).")), identifiers: may(list(ref("Identifier"), { description: "BT-29" })) }
const identified = { anyOf: [{ required: ["vatId"] }, { required: ["registrationId"] }, { required: ["identifiers"], properties: { identifiers: { minItems: 1 } } }] }
const seller = input<Seller>({ ...party, ...ofSeller, contact: must(input<Seller["contact"]>({ name: must(text()), phone: must(text()), email: must(text()) })) }, identified)
const coreSeller = input<CoreSeller>({ ...coreParty, ...ofSeller }, identified)
const ofBuyer = { identifier: may(about(ref("Identifier"), "BT-46")) }
const buyer = input<Buyer>({ ...party, ...ofBuyer })
const coreBuyer = input<CoreBuyer>({ ...coreParty, ...ofBuyer })

const invoicedObject = input<Identifier>({ value: must(text()), scheme: may(text("UNTDID 1153 code.")) }, { description: "For example a meter or subscription number." })
const payee = input<Payee>(
  { name: must(text("Must differ from the name of the seller (BT-59).")), identifier: may(ref("Identifier")), registrationId: may(ref("Identifier")) },
  { description: "Who receives the payment, if it is not the seller (BG-10)." },
)
const taxRepresentative = input<TaxRepresentative>(
  { name: must(text()), vatId: must(text("With country prefix (BT-63).")), address: must(ref("En16931Address")) },
  { description: "Who pays the VAT for the seller (BG-11)." },
)

type VatOf<C> = Extract<Vat, { category: C }>
const exemption = { exemptionReason: may(text()), exemptionCode: may(text("VATEX code.")) }
const vat: Schema = {
  description: "VAT category and what goes with it. The category is a tax decision; it is never derived.",
  oneOf: [
    input<VatOf<"S">>({ category: must(only("S")), rate: must(about(decimal, "Percent, above 0.")) }, { title: "Standard or reduced rate" }),
    input<VatOf<"L" | "M" | "B">>({ category: must(oneOf(["L", "M", "B"])), rate: must(about(decimal, "Percent.")) }, { title: "IGIC on the Canary Islands (L), IPSI in Ceuta and Melilla (M), Italian split payment (B)" }),
    input<VatOf<"Z">>({ category: must(only("Z")) }, { title: "Zero rated" }),
    input<VatOf<"E">>({ ...exemption, category: must(only("E")) }, { title: "Exempt", ...anyOf("exemptionReason", "exemptionCode") }),
    input<VatOf<"AE" | "K" | "G" | "O">>({ ...exemption, category: must(oneOf(["AE", "K", "G", "O"])) }, { title: "Reverse charge (AE), intra-community supply (K), export (G), not subject to VAT (O)" }),
  ],
}

type AdjustmentOf<K extends string> = Extract<Adjustment, Record<K, unknown>>
const adjustment = { reason: may(text()), reasonCode: may(text("UNTDID 5189 or 7161.")) }
const fixed = { ...adjustment, amount: must(decimal) }
const percentage = { ...adjustment, percent: must(decimal), baseAmount: must(decimal) }
const needsReason = anyOf("reason", "reasonCode")
const ofFixed = { title: "Fixed amount", ...needsReason }
const ofPercentage = { title: "Percentage of a base amount", ...needsReason }
const lineAdjustments = list({ oneOf: [input<AdjustmentOf<"amount">>(fixed, ofFixed), input<AdjustmentOf<"percent">>(percentage, ofPercentage)] })
const withVat = { vat: must(ref("Vat")) }
const documentAdjustments = list({
  oneOf: [input<AdjustmentOf<"amount"> & { vat: Vat }>({ ...fixed, ...withVat }, ofFixed), input<AdjustmentOf<"percent"> & { vat: Vat }>({ ...percentage, ...withVat }, ofPercentage)],
})

type PaymentOf<M, P = Payment> = Extract<P, { method: M }>
const anyPayment = { text: may(text("The payment means in words (BT-82).")), reference: may(text("For the bank statement (BT-83).")) }
const bank = { bic: may(text()), accountName: may(text()) }
const accountId = must(text("Number of an account without an IBAN."))
const ibanAccount = input<IbanAccount>({ iban: must(text()), ...bank })
const moreAccounts = { description: "More accounts to choose from." }
const furtherAccounts = may(list({ oneOf: [ibanAccount, input<OtherAccount>({ accountId, ...bank })] }, moreAccounts))
/** SEPA knows accounts by their IBAN only. */
const otherTransferCodes = TRANSFER_CODES.filter((code) => code !== "58")
const ibanTransfer = { method: must(only("transfer")), iban: must(text()), ...bank, ...anyPayment }
const transfersAndCards = [
  input<IbanTransfer>({ ...ibanTransfer, code: may(only("58")), furtherAccounts: may(list(ibanAccount, moreAccounts)) }, { title: "SEPA credit transfer" }),
  // Here the code is required, although it is optional in the type: without one, it is a SEPA credit transfer.
  { ...input<IbanTransfer>({ ...ibanTransfer, code: may(oneOf(otherTransferCodes, "30 is any credit transfer.")), furtherAccounts }, { title: "Other credit transfer to an IBAN" }), required: ["method", "code", "iban"] },
  input<OtherTransfer>(
    { method: must(only("transfer")), code: may(oneOf(otherTransferCodes, "Default 30, any credit transfer.")), accountId, ...bank, furtherAccounts, ...anyPayment },
    { title: "Credit transfer to another account" },
  ),
  input<PaymentOf<"card">>(
    {
      method: must(only("card")),
      code: may(oneOf(["48", "54", "55"], "48 (default) is any card, 54 a credit card, 55 a debit card.")),
      cardNumber: must({ ...text("Only the last 4 to 6 digits, never the full number (BT-87)."), pattern: "^[0-9]{4,6}$" }),
      cardholder: may(text()),
      ...anyPayment,
    },
    { title: "Card" },
  ),
]
const debit = {
  method: must(only("sepa-direct-debit")),
  code: may(oneOf(["49", "59"], "59 (default) is a SEPA direct debit, 49 any other.")),
  creditorIdOwner: may(oneOf(["seller", "payee"], "Whose creditor identifier it is, default `seller`. CII has no place for this.")),
  ...anyPayment,
}
const debitIds = { mandateId: text("BT-89"), creditorId: text("BT-90"), debtorIban: text("BT-91") }
const directDebit = input<PaymentOf<"sepa-direct-debit">>({ ...debit, mandateId: must(debitIds.mandateId), creditorId: must(debitIds.creditorId), debtorIban: must(debitIds.debtorIban) }, { title: "Direct debit" })
const coreDirectDebit = input<PaymentOf<"sepa-direct-debit", CorePayment>>(
  { ...debit, mandateId: may(debitIds.mandateId), creditorId: may(debitIds.creditorId), debtorIban: may(debitIds.debtorIban) },
  { title: "Direct debit", dependentRequired: { creditorIdOwner: ["creditorId"] } },
)
const other = (description: string, not: ReadonlyArray<string>) => input<PaymentOf<"other">>({ method: must(only("other")), code: must({ ...text(description), not: { enum: not } }), ...anyPayment }, { title: "Other" })
const payment: Schema = {
  oneOf: [...transfersAndCards, directDebit, other('UNTDID 4461 code, for example "10" for cash. Transfers, cards and direct debits have their own method.', ["30", "58", "48", "54", "55", "49", "59"])],
}
const corePayment: Schema = { oneOf: [...transfersAndCards, coreDirectDebit, other('UNTDID 4461 code, for example "10" for cash.', ["30", "58"])] }
const period = input<Period>({ start: may(date()), end: may(date()) }, { minProperties: 1 })

/** Only ZUGFeRD EXTENDED has fields for these, and the server creates none. */
type OnlyReceived = "orderReference" | "deliveryNoteReference"
const lineFields = {
  id: may(text('Default "1", "2", … (BT-126)')),
  name: must(text()),
  description: may(text()),
  quantity: must(about(decimal, "Negative for a correction (BT-129).")),
  unit: must(text('UN/ECE code, for example "HUR" (hour) or "C62" (piece) (BT-130).')),
  unitPrice: must(about(decimal, "Net price without VAT, not negative (BT-146).")),
  grossPrice: may(about(decimal, "Price before `priceDiscount`. `unitPrice` must be exactly the difference (BT-148).")),
  priceDiscount: may(about(decimal, "Discount on the price; needs `grossPrice` (BT-147).")),
  priceBaseQuantity: may(about(decimal, "The price is for this many units, default 1 (BT-149).")),
  vat: must(ref("Vat")),
  allowances: may(lineAdjustments),
  charges: may(lineAdjustments),
  period: may(ref("Period")),
  note: may(text()),
  sellerItemId: may(text()),
  buyerItemId: may(text()),
  standardItemId: may(input<NonNullable<Line["standardItemId"]>>({ value: must(text()), scheme: must(text('For example "0160" for a GTIN.')) }, { description: "Number from a common scheme (BT-157)." })),
  classifications: may(
    list(input<Classification>({ code: must(text()), list: must(text('UNTDID 7143 code, for example "STI" for CPV or "HS" for the customs tariff.')), listVersion: may(text()) }), { description: "BT-158" }),
  ),
  originCountry: may(country),
  attributes: may(list(input<NonNullable<Line["attributes"]>[number]>({ name: must(text()), value: must(text()) }), { description: "Properties of the item, for example its color (BG-32)." })),
  invoicedObject: may(ref("InvoicedObject")),
  accountingReference: may(text("Where the buyer books the line (BT-133).")),
  orderLineId: may(text("Line of the buyer's order (BT-132).")),
}
const line = input<Omit<Line, OnlyReceived>>(lineFields, { dependentRequired: { priceDiscount: ["grossPrice"] } })

const document = { id: must(text()), description: may(text()), url: may(text("Where the document is (BT-124).")) }
const ofDelivery = { date: may(date("BT-72")), name: may(text("BT-70")), locationId: may(about(ref("Identifier"), "Where the delivery went, for example a GLN (BT-71).")) }
const typeCode = (codes: ReadonlyArray<string>) => may(oneOf(codes, "380 invoice (default), 381 credit note, 384 corrected invoice (BT-3)."))
const buyerReference = text("For German authorities the Leitweg-ID (BT-10).")
const ofDiscount = {
  percent: must(about(decimal, "0 to 100, with at most two decimals.")),
  baseAmount: may(about(decimal, "What the percentage applies to, including VAT, if it is not the amount due.")),
  amount: may(about(decimal, "The discount in your own system. Any difference to the percentage, even one cent, rejects the invoice.")),
}
const coreInvoice = {
  number: must(text("BT-1")),
  issueDate: must(date("BT-2")),
  typeCode: typeCode([...INVOICE_CODES, ...CREDIT_NOTE_CODES].sort((a, b) => Number(a) - Number(b))),
  businessProcess: may(text("The process the invoice belongs to (BT-23). XRechnung has a default.")),
  currency: may(about(currency, 'ISO 4217, default "EUR".')),
  taxCurrency: may(
    input<TaxCurrency>(
      { currency: must(currency), vat: must(about(decimal, "Total VAT in this currency. Never calculated: which exchange rate applies is a tax decision.")) },
      { description: "If VAT is declared in another currency than that of the invoice (BT-6, BT-111)." },
    ),
  ),
  buyerReference: may(buyerReference),
  dueDate: may(date()),
  paymentTerms: may(text("BT-20")),
  paymentDiscounts: may(
    list({
      oneOf: [
        input<Extract<PaymentDiscount, { days: Decimal }>>({ ...ofDiscount, days: must(about(decimal, "Whole days after the issue date.")) }, { title: "Within a number of days" }),
        input<Extract<PaymentDiscount, { until: string }>>({ ...ofDiscount, until: must(date("The last day.")) }, { title: "Until a date" }),
      ],
    }, { description: "Discounts for early payment (Skonto). They do not change the amount due. The invoice has them as lines of its payment terms, in the form that XRechnung prescribes, or in English if the parties are not both in Germany and the profile is `en16931`." }),
  ),
  notes: may(list({ anyOf: [text(), input<InvoiceNote>({ text: must(text()), subjectCode: may(text('UNTDID 4451 code, for example "REG" (BT-21).')) })] })),
  orderReference: may(text("Number of the buyer's order (BT-13).")),
  salesOrderReference: may(text("Number the seller gave the order (BT-14).")),
  despatchAdviceReference: may(text("BT-16")),
  receivingAdviceReference: may(text("BT-15")),
  tenderReference: may(text("Tender or lot (BT-17).")),
  invoicedObject: may(ref("InvoicedObject")),
  accountingReference: may(text("Where the buyer books the invoice (BT-19).")),
  taxPointDate: may(date("When the VAT becomes due. Give this or `taxPointEvent` (BT-7).")),
  taxPointEvent: may(oneOf(["issue", "delivery", "payment"], "The event that makes the VAT due, if its date is not known yet (BT-8).")),
  contractReference: may(text()),
  projectReference: may(text()),
  precedingInvoices: may(
    about(list(input<NonNullable<InvoiceInput["precedingInvoices"]>[number]>({ number: must(text()), issueDate: may(date()) })), "The invoices this one corrects or credits. CII holds one at most."),
  ),
  seller: must(ref("En16931Seller")),
  buyer: must(ref("En16931Buyer")),
  payee: may(payee),
  taxRepresentative: may(taxRepresentative),
  delivery: may(input<CoreDelivery>({ ...ofDelivery, address: may(ref("En16931Address")) }, { minProperties: 1 })),
  period: may(ref("Period")),
  payment: may(ref("En16931Payment")),
  lines: must(list(ref("Line"), { minItems: 1 })),
  allowances: may(documentAdjustments),
  charges: may(documentAdjustments),
  prepaidAmount: may(about(decimal, "Already paid, including VAT (BT-113). The VAT of category B is added to it.")),
  roundingAmount: may(about(decimal, "BT-114")),
  attachments: may(
    list({
      oneOf: [
        input<Attachment>({ ...document, filename: must(text()), mimeType: must(text()), content: must(base64("The file as Base64.")) }, { title: "File in the invoice" }),
        input<AttachmentReference>(document, { title: "Link or reference only" }),
      ],
    }),
  ),
  expectedTotals: may(
    input<NonNullable<InvoiceInput["expectedTotals"]>>(
      { net: may(decimal), vat: may(decimal), gross: may(decimal), due: may(decimal) },
      { description: "Totals of your own system. Any difference, even one cent, rejects the invoice." },
    ),
  ),
}
const oneTaxPoint = { not: { required: ["taxPointDate", "taxPointEvent"] } }
const en16931Invoice = input<Omit<CoreInvoiceInput, "deliveryNoteReference">>(coreInvoice, { ...oneTaxPoint, description: "An invoice for the profile `en16931`: what EN 16931 itself requires." })
const invoice = input<Omit<InvoiceInput, "deliveryNoteReference">>(
  {
    ...coreInvoice,
    typeCode: typeCode(["326", "380", "381", "384", "389", "875", "876", "877"]),
    buyerReference: must(buyerReference),
    seller: must(ref("Seller")),
    buyer: must(ref("Buyer")),
    delivery: may(input<Delivery>({ ...ofDelivery, address: may(ref("Address")) }, { minProperties: 1 })),
    payment: must(ref("Payment")),
  },
  { ...oneTaxPoint, description: "An XRechnung invoice: EN 16931 and what the German rules require in addition." },
)

// ---------------------------------------------------------------------------------------------
// The answer of /v1/read

const stated = (description?: string) => may(text(description))
const statedTotals = object<StatedTotals>(
  {
    lines: must(list(object<StatedTotals["lines"][number]>({ id: stated("BT-126"), net: stated("BT-131") }), { description: "One for each of `invoice.lines`, in the same order." })),
    vatBreakdown: must(
      list(
        object<StatedTotals["vatBreakdown"][number]>({
          category: stated("As stated, also a code that is not in `VatCategory` (BT-118)."),
          rate: stated("BT-119"),
          taxable: stated("BT-116"),
          tax: stated("BT-117"),
          exemptionReason: stated("BT-120"),
          exemptionCode: stated("BT-121"),
        }),
      ),
    ),
    lineTotal: stated("BT-106"),
    allowances: stated("BT-107"),
    charges: stated("BT-108"),
    net: stated("BT-109"),
    vat: stated("BT-110"),
    gross: stated("BT-112"),
    prepaid: stated("BT-113"),
    rounding: stated("BT-114"),
    due: stated("BT-115"),
  },
  { description: "The amounts written in the document, digit for digit. Nothing is calculated, checked or filled in." },
)
const unmappedReasons: Record<UnmappedContent["reason"], string> = {
  "no-field": "`invoice` has no field for it",
  repeated: "the field holds one value, and the document has more",
  "unsupported-value": "the field cannot hold the value, such as a malformed date",
  conflict: "it contradicts a value next to it, such as an amount in another currency",
}
const unmapped = object<UnmappedContent>(
  {
    location: must(text("XPath of the element or attribute. `…` stands for parts that are unusually long.")),
    value: must(text("The text in the document.")),
    attributes: may({ type: "object", additionalProperties: text(), description: "Attributes of the element." }),
    reason: must(oneOf(Object.keys(unmappedReasons), `${Object.entries(unmappedReasons).map(([name, meaning]) => `\`${name}\`: ${meaning}`).join(". ")}.`)),
    term: may(text('Term of EN 16931, such as "BT-84", if it is one.')),
  },
  { description: "Content of the document that is not in the other fields." },
)
const readResult = object<ReadResult>({
  document: must(
    object<ReadDocument>({
      source: must(oneOf(["xml", "pdf"])),
      syntax: must(oneOf(syntaxes)),
      attachment: may(text("Name of the invoice in the PDF.")),
      otherFiles: may(list(text(), { description: "Names of the other files in the PDF. They are not read." })),
      specificationId: may(text("Which rules the invoice claims to follow (BT-24).")),
    }),
  ),
  invoice: must(ref("ReceivedInvoice")),
  totals: must(ref("StatedTotals")),
  unmapped: must(list(ref("UnmappedContent"), { description: "Everything else the document says, in its order." })),
})

const documentReference = { number: must(text()), issueDate: may(date()) }
const receivedLine = object<Line>({
  ...lineFields,
  orderReference: may(object<NonNullable<Line["orderReference"]>>(documentReference)),
  deliveryNoteReference: may(object<NonNullable<Line["deliveryNoteReference"]>>({ ...documentReference, lineId: may(text()) })),
})
const receivedName = (name: string) => `Received${name.replace("En16931", "")}`
const receivedSchemas = Object.fromEntries(
  Object.entries({ En16931Seller: coreSeller, En16931Buyer: coreBuyer, En16931Address: coreAddress, Identifier: identifier, InvoicedObject: invoicedObject, Line: receivedLine, Vat: vat, En16931Payment: corePayment, Period: period }).map(
    ([name, schema]) => [receivedName(name), received(schema, receivedName)],
  ),
)
const { expectedTotals: _, ...receivable } = coreInvoice
const receivedInvoice = {
  ...received(
    object<Omit<CoreInvoiceInput, "expectedTotals">>({
      ...receivable,
      deliveryNoteReference: may(object<NonNullable<CoreInvoiceInput["deliveryNoteReference"]>>(documentReference)),
    }),
    receivedName,
  ),
  description: "The fields of `En16931Invoice` and a few more, as far as the document states them. Any field can be missing, decimals are the text of the document, and codes can have any value. The `deliveryNoteReference`, and the `orderReference` and `deliveryNoteReference` of a line, only come from ZUGFeRD EXTENDED; `/v1/create` does not take them.",
  required: ["lines"],
}

// ---------------------------------------------------------------------------------------------

const language = oneOf(["de", "en"], "Language of the PDF.")
interface CreateRequest<P, I> {
  syntax: "ubl" | "cii"
  profile?: P
  zugferd?: { language: "de" | "en" }
  invoice: I
}
const ofRequest = {
  syntax: must(oneOf(["ubl", "cii"])),
  zugferd: may(input<{ language: "de" | "en" }>({ language: must(language) }, { description: "Also create a ZUGFeRD / Factur-X PDF. Needs `cii`." })),
}
const onlyCii = { dependentSchemas: { zugferd: { properties: { syntax: { const: "cii" } } } } }

const schemas = {
  Report: report,
  CreatedInvoice: object<WithAll<CreatedInvoice, "report"> & { zugferd?: unknown }>({
    xml: must(text("The invoice. Save it as UTF-8.")),
    totals: must(ref("Totals")),
    issues: must(list(ref("Issue"), { description: "Warnings and information; an invoice with errors is not returned." })),
    report: must(ref("Report")),
    zugferd: may(about(ref("InvoicePdf"), "If the request has `zugferd`.")),
  }),
  InvoicePdf: invoicePdf,
  PdfProblem: pdfProblem,
  CreateRequest: {
    oneOf: [
      input<CreateRequest<"xrechnung", InvoiceInput>>({ ...ofRequest, profile: may(only("xrechnung")), invoice: must(ref("Invoice")) }, { title: "XRechnung (default)", ...onlyCii }),
      input<Required<Pick<CreateRequest<"en16931", CoreInvoiceInput>, "profile">> & CreateRequest<"en16931", CoreInvoiceInput>>(
        { ...ofRequest, profile: must(only("en16931")), invoice: must(ref("En16931Invoice")) },
        { title: "EN 16931, also called COMFORT in ZUGFeRD", ...onlyCii },
      ),
    ],
  },
  EmbedRequest: input<{ pdf: string; xml: string; allowNonConformant?: boolean; outputProfile?: string }>({
    pdf: must(base64("The PDF of the invoice, as Base64 with padding and without line breaks.")),
    xml: must(text("The CII invoice as text. It is embedded in UTF-8.")),
    allowNonConformant: may(boolean("Also return a PDF that is not PDF/A-3, without that label. Default false: the answer is then the error `not-pdfa`.")),
    outputProfile: may(base64("ICC profile as Base64, which defines the colors of a PDF with CMYK. sRGB is built in.")),
  }),
  ReadResult: readResult,
  ReceivedInvoice: receivedInvoice,
  StatedTotals: statedTotals,
  UnmappedContent: unmapped,
  Error: error,
  Issue: issue,
  Totals: totals,
  Invoice: invoice,
  Seller: seller,
  Buyer: buyer,
  Address: address,
  Identifier: identifier,
  InvoicedObject: invoicedObject,
  Line: line,
  Vat: vat,
  VatCategory: oneOf(["S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B"]),
  Payment: payment,
  Period: period,
  En16931Invoice: en16931Invoice,
  En16931Seller: coreSeller,
  En16931Buyer: coreBuyer,
  En16931Address: coreAddress,
  En16931Payment: corePayment,
  ...receivedSchemas,
  Decimal: { type: ["string", "number"], description: 'An exact decimal, preferably a string such as "95.00". A number with more digits than a double can hold is refused.' },
}
type WithAll<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: NonNullable<T[P]> }

type Examples = ReadonlyArray<keyof typeof examples.all>
const content = (schema: Schema, ...names: Examples) => ({ "application/json": { schema, ...withExamples(names) } })
const withExamples = (names: Examples) => (names.length ? { examples: Object.fromEntries(names.map((name) => [name, { $ref: `#/components/examples/${name}` }])) } : {})
/** The limits as the settings of this server have them. */
type Limits = Pick<Config, "maxBody" | "maxAnswer" | "transferMs" | "headersMs" | "timeoutMs">
const errorsWith = ({ maxBody, maxAnswer, transferMs, headersMs, timeoutMs }: Limits) => {
  const more: Partial<Record<ErrorCode, string>> = {
    "request-timeout": `sending the address and headers took longer than ${headersMs / 1000} seconds, or the whole request longer than ${transferMs / 1000} seconds`,
    "too-large": `the body is larger than ${maxBody / 1024 / 1024} MB`,
    "headers-too-large": `the address and headers are larger than ${maxHeaderSize / 1024} KB`,
    "limit-exceeded": `processing takes longer than ${timeoutMs / 1000} seconds, needs too much memory, or the answer would be larger than ${maxAnswer / 1024 / 1024} MB`,
    busy: "try again after `Retry-After` seconds",
  }
  return (...codes: ErrorCode[]) => {
    const byStatus = Map.groupBy([...codes, "bad-request", "request-timeout", "headers-too-large"] as ErrorCode[], (code) => errorCodes[code])
    return Object.fromEntries(
      [...byStatus].map(([status, all]) => [
        String(status),
        {
          description: [...new Set(all)].map((code) => `\`${code}\`${more[code] ? `: ${more[code]}` : ""}`).join(", "),
          ...(status === 503 ? { headers: { "Retry-After": { description: "Seconds", schema: integer() } } } : {}),
          content: content(ref("Error"), ...new Set(all)),
        },
      ]),
    )
  }
}
const limited = ["too-large", "unsupported-media-type", "limit-exceeded", "internal", "busy"] as const
const file = { schema: {} }
const raw = { "application/xml": { schema: {}, ...withExamples(["cii"]) }, "application/pdf": file, "application/octet-stream": file }

/** Those of beleglint, which the settings do not change. */
const drawingLimits =
  "An invoice that would fill more than 10,000 pages or has a text of more than 5 million characters is refused as `unusable-input` with the reason `size`, if the time or memory limit is not reached first."
const pdfLimits =
  "A PDF with more than 1,000 files, 100 MB in one part or 200 MB in all parts together, once unpacked, is refused as `unusable-input` with the reason `size`, if the time or memory limit is not reached first."

const jsonLimits = `JSON with more than ${MAX_VALUES.toLocaleString("en")} values is refused as \`limit-exceeded\`, whatever its size. Values are lists and objects, and everything in them.`

/** More connections are closed at once. */
export const maxConnections = 1000

export const describe = (limits: Limits) => {
  const errors = errorsWith(limits)
  return {
    openapi: "3.1.0",
    info: {
      title: "beleglint",
      version: manifest.version,
      description:
        [
          "Check e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules, read them as JSON, create them, and put them into a PDF. Nothing is stored. Files in JSON are Base64. New properties may be added to answers; ignore those you do not know.",
          `Every error the server can still answer has the schema \`Error\`, also 404 and 405 for a wrong address or method. The connection is closed without an answer if there are more than ${maxConnections} at once, if an answer is not received within ${limits.transferMs / 1000} seconds, and if a request breaks off or fails after its answer has begun.`,
          `A request waits for its turn for ${limits.timeoutMs / 1000} seconds at most.`,
        ].join("\n\n"),
      license: { name: "MIT", identifier: "MIT" },
    },
    // Relative to the address of this description, wherever the server is.
    servers: [{ url: "." }],
    paths: {
      "/v1/validate": {
        post: {
          operationId: "validate",
          summary: "Check an invoice",
          description: "An invalid invoice is a normal answer with status 200 and `valid: false`. Peppol BIS Billing 3 invoices in UBL can be checked if the server was given the rules of OpenPeppol; otherwise the answer is `no-matching-rules`.",
          parameters: [
            { name: "ruleSet", in: "query", description: "Use this rule set, `id` or `id@version`, instead of choosing by invoice.", schema: { type: "string", minLength: 1 } },
            { name: "date", in: "query", description: "Use the rules in force on this day. Default: the issue date of the invoice.", schema: date() },
          ],
          requestBody: {
            required: true,
            description: "The file itself: XML, or a ZUGFeRD / Factur-X PDF. The server recognises which by its content, not by its type.",
            content: raw,
          },
          responses: {
            "200": { description: "The invoice was checked. See `valid`.", content: content(ref("Report"), "report", "invalid") },
            ...errors("unknown-rule-set", "not-an-invoice", "no-matching-rules", ...limited),
          },
        },
      },
      "/v1/read": {
        post: {
          operationId: "read",
          summary: "Read an invoice as JSON",
          description:
            "Also works for invoices that break rules or lack fields. The invoice is not checked: use `/v1/validate` for that. `invoice` has the fields that `/v1/create` takes, and `unmapped` lists all content without a field, so that nothing is lost unnoticed.",
          requestBody: {
            required: true,
            description: "The file itself: UBL or CII as XML, or a ZUGFeRD / Factur-X PDF. The server recognises which by its content, not by its type.",
            content: raw,
          },
          responses: {
            "200": { description: "What the document states.", content: content(ref("ReadResult"), "read") },
            ...errors("not-an-invoice", ...limited),
          },
        },
      },
      "/v1/create": {
        post: {
          operationId: "create",
          summary: "Create an invoice, if you like with a ZUGFeRD PDF",
          description: `Calculates the totals and checks the invoice with the official rules before returning it. With \`zugferd\`, the answer also has a PDF/A-3 that shows the invoice and contains it. ${drawingLimits} ${jsonLimits}`,
          requestBody: { required: true, content: content(ref("CreateRequest"), "xrechnung", "zugferd") },
          responses: {
            "200": { description: "The invoice was created and is valid.", content: content(ref("CreatedInvoice"), "created") },
            ...errors("invalid-input", "rejected", "unusable-input", ...limited),
          },
        },
      },
      "/v1/create-pdf": {
        post: {
          operationId: "createPdf",
          summary: "Create a ZUGFeRD PDF from a CII invoice",
          description: `Draws the invoice and returns it as PDF/A-3 with the file that was sent in it, unchanged. The invoice is not checked: use \`/v1/validate\` for that. ${drawingLimits}`,
          parameters: [{ name: "language", in: "query", required: true, description: "Language of the PDF.", schema: { type: "string", enum: ["de", "en"] } }],
          requestBody: { required: true, description: "The CII invoice itself, as XML. UBL cannot be part of a ZUGFeRD PDF.", content: { "application/xml": raw["application/xml"], "application/octet-stream": file } },
          responses: {
            "200": { description: "The PDF was created.", content: content(ref("InvoicePdf"), "pdf") },
            ...errors("unusable-input", ...limited),
          },
        },
      },
      "/v1/embed": {
        post: {
          operationId: "embed",
          summary: "Put a CII invoice into your own PDF",
          description: `Turns the PDF into a ZUGFeRD / Factur-X file, which is PDF/A-3. The invoice is not checked, and neither is whether the PDF shows the same: use \`/v1/validate\` for the first. ${pdfLimits} ${jsonLimits}`,
          requestBody: { required: true, content: content(ref("EmbedRequest"), "embed") },
          responses: {
            "200": { description: "The invoice is in the PDF.", content: content(ref("InvoicePdf"), "embedded") },
            ...errors("unusable-input", "not-pdfa", ...limited),
          },
        },
      },
      "/health": {
        get: {
          operationId: "health",
          summary: "Whether the server can check invoices",
          responses: {
            "200": { description: "It can.", content: content(object<{ status: "ok"; version: string }>({ status: must(only("ok")), version: must(text("Version of the server.")) }), "health") },
            ...errors("busy"),
          },
        },
      },
      "/openapi.json": {
        get: { operationId: "openapi", summary: "This description", responses: { "200": { description: "OpenAPI 3.1", content: content({ type: "object" }) }, ...errors() } },
      },
    },
    components: { schemas, examples: examples.all },
  }
}
