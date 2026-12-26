// The examples of the description. The tests send each request and compare the answer with the example.
import type { ErrorCode, ErrorDetails } from "./errors.ts"
import manifest from "../package.json" with { type: "json" }

const seller = { name: "Muster GmbH", address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" }, vatId: "DE123456789" }
const buyer = { name: "Beispiel AG", address: { line1: "Marktplatz 5", postalCode: "80331", city: "München", country: "DE" } }
/** Enough for the profile en16931. */
const invoice = {
  number: "2026-1001",
  issueDate: "2026-12-01",
  dueDate: "2026-12-31",
  delivery: { date: "2026-11-30" },
  seller,
  buyer,
  payment: { method: "transfer", iban: "DE02120300000000202051" },
  lines: [{ name: "Consulting", quantity: "12", unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: "19" } }],
}
/** XRechnung also needs a reference, electronic addresses and a contact. */
const xrechnung = {
  ...invoice,
  buyerReference: "04011000-12345-03",
  seller: { ...seller, electronicAddress: { scheme: "EM", value: "rechnung@muster.example" }, contact: { name: "Erika Muster", phone: "+49 30 123456", email: "erika@muster.example" } },
  buyer: { ...buyer, electronicAddress: { scheme: "EM", value: "eingang@beispiel.example" } },
}

/** `invoice` as CII. */
const cii = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>2026-1001</ram:ID>
    <ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">20261201</udt:DateTimeString>
    </ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>1</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>Consulting</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>95.00</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="HUR">12</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>S</ram:CategoryCode>
          <ram:RateApplicablePercent>19</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>1140.00</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>Muster GmbH</ram:Name>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>10115</ram:PostcodeCode>
          <ram:LineOne>Hauptstraße 1</ram:LineOne>
          <ram:CityName>Berlin</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">DE123456789</ram:ID>
        </ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>Beispiel AG</ram:Name>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>80331</ram:PostcodeCode>
          <ram:LineOne>Marktplatz 5</ram:LineOne>
          <ram:CityName>München</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>
      <ram:ActualDeliverySupplyChainEvent>
        <ram:OccurrenceDateTime>
          <udt:DateTimeString format="102">20261130</udt:DateTimeString>
        </ram:OccurrenceDateTime>
      </ram:ActualDeliverySupplyChainEvent>
    </ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>58</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>DE02120300000000202051</ram:IBANID>
        </ram:PayeePartyCreditorFinancialAccount>
      </ram:SpecifiedTradeSettlementPaymentMeans>
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>216.60</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>1140.00</ram:BasisAmount>
        <ram:CategoryCode>S</ram:CategoryCode>
        <ram:RateApplicablePercent>19</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>
      <ram:SpecifiedTradePaymentTerms>
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">20261231</udt:DateTimeString>
        </ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>1140.00</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>1140.00</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">216.60</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>1356.60</ram:GrandTotalAmount>
        <ram:DuePayableAmount>1356.60</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`

/** One empty page. */
const page = "JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgID4+CmVuZG9iagoyIDAgb2JqCjw8IC9UeXBlIC9QYWdlcyAvS2lkcyBbMyAwIFJdIC9Db3VudCAxID4+CmVuZG9iagozIDAgb2JqCjw8IC9UeXBlIC9QYWdlIC9QYXJlbnQgMiAwIFIgL01lZGlhQm94IFswIDAgNTk1IDg0Ml0gL0NvbnRlbnRzIDQgMCBSIC9SZXNvdXJjZXMgPDwgID4+ICA+PgplbmRvYmoKNCAwIG9iago8PCAgL0xlbmd0aCAxNCA+PgpzdHJlYW0KMCAwIDEwIDEwIHJlIGYKZW5kc3RyZWFtCmVuZG9iagp0cmFpbGVyCjw8IC9TaXplIDUgL1Jvb3QgMSAwIFIgPj4KJSVFT0YK"
/** The first bytes of every PDF; a whole one would be too long here. */
const pdfStart = "JVBERi0xLjcK…"

const report = {
  valid: true,
  complete: true,
  ruleSet: {
    id: "en16931-cii",
    version: "1.3.16+kosit.2026-08-31",
    title: "EN16931 (CII)",
    selection: "auto",
    reason: "matched en16931-cii; version 1.3.16+kosit.2026-08-31 (en16931, valid on 2026-12-01; newest release) (invoice issue date)",
  },
  document: { source: "xml", syntax: "cii", specificationId: "urn:cen.eu:en16931:2017", issueDate: "2026-12-01", profile: "EN 16931 (ZUGFeRD/Factur-X EN 16931 / COMFORT)" },
  findings: [],
  counts: { error: 0, warning: 0, information: 0 },
  steps: [
    { name: "XML Schema", kind: "xsd", file: "kosit-config/2026-08-31/resources/cii/16b/xsd/CrossIndustryInvoice_100pD16B.xsd", status: "passed", durationMs: 0.1 },
    {
      name: "Schematron rules for EN16931 (CII)",
      kind: "schematron",
      file: "en16931/1.3.16/cii/EN16931-CII-validation-preprocessed.sch",
      status: "passed",
      durationMs: 2.5,
    },
  ],
  problems: [],
  durationMs: 3,
}
const invalid = {
  ...report,
  valid: false,
  findings: [
    {
      ruleId: "BR-CO-16",
      severity: "error",
      declared: "fatal",
      message: "[BR-CO-16]-Amount due for payment (BT-115) = Invoice total amount with VAT (BT-112) -Paid amount (BT-113) +Rounding amount (BT-114).",
      location: "/rsm:CrossIndustryInvoice[1]/rsm:SupplyChainTradeTransaction[1]/ram:ApplicableHeaderTradeSettlement[1]/ram:SpecifiedTradeSettlementHeaderMonetarySummation[1]",
      step: "Schematron rules for EN16931 (CII)",
    },
  ],
  counts: { error: 1, warning: 0, information: 0 },
  steps: [report.steps[0], { ...report.steps[1], status: "failed" }],
}
const read = {
  document: { source: "xml", syntax: "cii", specificationId: "urn:cen.eu:en16931:2017" },
  invoice: {
    number: "2026-1001",
    issueDate: "2026-12-01",
    typeCode: "380",
    currency: "EUR",
    dueDate: "2026-12-31",
    seller: { name: "Muster GmbH", address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" }, vatId: "DE123456789" },
    buyer: { name: "Beispiel AG", address: { line1: "Marktplatz 5", postalCode: "80331", city: "München", country: "DE" } },
    delivery: { date: "2026-11-30" },
    payment: { method: "transfer", code: "58", iban: "DE02120300000000202051" },
    lines: [{ id: "1", name: "Consulting", quantity: "12", unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: "19" } }],
  },
  totals: {
    lines: [{ id: "1", net: "1140.00" }],
    vatBreakdown: [{ category: "S", rate: "19", taxable: "1140.00", tax: "216.60" }],
    lineTotal: "1140.00",
    net: "1140.00",
    vat: "216.60",
    gross: "1356.60",
    due: "1356.60",
  },
  unmapped: [],
}
const invoicePdf = { pdf: pdfStart, pdfa: "PDF/A-3b", problems: [], changes: [], warnings: [], profile: "EN 16931", fileName: "factur-x.xml" }
const created = {
  xml: '<?xml version="1.0" encoding="UTF-8"?>…',
  totals: {
    lines: [{ id: "1", net: "1140.00" }],
    vatBreakdown: [{ category: "S", rate: "19", taxable: "1140.00", tax: "216.60" }],
    lineTotal: "1140.00",
    allowances: "0.00",
    charges: "0.00",
    net: "1140.00",
    vat: "216.60",
    gross: "1356.60",
    prepaid: "0.00",
    rounding: "0.00",
    due: "1356.60",
  },
  issues: [],
  report,
  zugferd: invoicePdf,
}
const embedded = {
  ...invoicePdf,
  warnings: ["The pages show no text, only images or drawings. ZUGFeRD requires the invoice to be readable as text (BR-HYBRID-21)."],
}

const errors: Record<ErrorCode, { readonly message: string } & ErrorDetails> = {
  "bad-request": { message: "language must be \"de\" or \"en\"." },
  "unknown-rule-set": { message: "unknown rule set \"xrechnung\". Available: xrechnung-cii@2.6.0+kosit.2026-08-31, …" },
  "not-found": { message: "There is nothing at this address. /openapi.json describes the API." },
  "method-not-allowed": { message: "Use POST." },
  "request-timeout": { message: "Sending the request took too long." },
  "too-large": { message: "The request is larger than the allowed 10 MB." },
  "unsupported-media-type": { message: "Send the file itself as the request body, not a form." },
  "not-an-invoice": { message: "not well-formed XML: text before the root element at line 1, column 1" },
  "no-matching-rules": {
    message: "no rule set matches this document's syntax and specification identifier. Specification identifier: urn:example:unknown.",
    specificationId: "urn:example:unknown",
  },
  "invalid-input": {
    message: "The invoice input has problems:\n  lines[0].unit: Missing unit code (BT-130), e.g. \"C62\" for pieces or \"HUR\" for hours. [BR-23]",
    issues: [
      {
        path: ["lines", 0, "unit"],
        exact: true,
        source: "input",
        severity: "error",
        ruleId: "BR-23",
        message: "Missing unit code (BT-130), e.g. \"C62\" for pieces or \"HUR\" for hours.",
      },
    ],
  },
  rejected: {
    message: "The invoice breaks official rules:\n  buyer.address.country: [BR-CL-14]-Country codes in an invoice MUST be coded using ISO code list 3166-1 [BR-CL-14]",
    issues: [
      {
        path: ["buyer", "address", "country"],
        exact: true,
        source: "rule",
        severity: "error",
        ruleId: "BR-CL-14",
        message: "[BR-CL-14]-Country codes in an invoice MUST be coded using ISO code list 3166-1",
      },
    ],
  },
  "unusable-input": { message: "The file is not a PDF.", reason: "pdf" },
  "not-pdfa": {
    message: "The PDF cannot be made PDF/A-3:\n  page 1: The font Helvetica is not embedded.",
    problems: [{ code: "font-not-embedded", message: "The font Helvetica is not embedded.", page: 1 }],
  },
  "limit-exceeded": { message: "Processing the request takes longer than the allowed 30 seconds." },
  "headers-too-large": { message: "The address and headers of the request are too large." },
  internal: { message: "The server failed to process the request." },
  busy: { message: "The server is busy. Try again in a moment." },
}

const example = (summary: string, value: unknown) => ({ summary, value })
const named = {
  cii: example("A CII invoice", cii),
  report: example("A valid invoice", report),
  invalid: example("An invoice with a wrong amount due", invalid),
  read: example("What the invoice states", read),
  xrechnung: example("An XRechnung invoice as UBL", { syntax: "ubl", invoice: xrechnung }),
  zugferd: example("An EN 16931 invoice as CII, with a ZUGFeRD PDF in German", { syntax: "cii", profile: "en16931", zugferd: { language: "de" }, invoice }),
  created: example("The answer with a ZUGFeRD PDF. The files are shortened.", created),
  pdf: example("The PDF, shortened", invoicePdf),
  embed: example("A PDF with one empty page", { pdf: page, xml: cii }),
  embedded: example("The PDF, shortened", embedded),
  health: example("Ready", { status: "ok", version: manifest.version }),
}
const ofErrors = Object.fromEntries(Object.entries(errors).map(([code, details]) => [code, example(details.message.split("\n")[0]!, { error: { code, ...details } })])) as Record<ErrorCode, ReturnType<typeof example>>
export const all = { ...named, ...ofErrors }
