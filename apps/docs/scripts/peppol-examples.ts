// The examples of the rules that only Peppol has, like those in rule-examples.ts. Their invoices and mistakes are ours.
// scripts/check-peppol.ts lets OpenPeppol's rules confirm them; it has to download these first.
import { peppolHelp } from "../src/lib/peppol-help.ts"
import {
  allowance, apply, attachment, attribute, buyer, charge, comparing, examples, inInvoice, insertAfter, line, means, onlyCategory, remove, representative, seller, subtotal, swap, text, totals, ubl,
  type Example, type Lines,
} from "./rule-examples.ts"

const PEPPOL = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
/** Peppol allows no email address as electronic address. */
const addresses: Record<string, string> = {
  "rechnung@muster-buero.example": '<cbc:EndpointID schemeID="0088">4000001123452</cbc:EndpointID>',
  "eingang@stadt-beispiel.example": '<cbc:EndpointID schemeID="0204">04011000-12345-34</cbc:EndpointID>',
}
/** The same invoice for Peppol. No line moves, so that the same mistakes can be made in it. */
const forPeppol = (lines: Lines): Lines =>
  lines.map((l) => l.replace(/(<cbc:CustomizationID>)[^<]*/, (_, tag: string) => tag + PEPPOL).replace(/<cbc:EndpointID schemeID="EM">([^<]*)<\/cbc:EndpointID>/, (_, email: string) => addresses[email]!))

const taxScheme = (number: string, scheme = "VAT") => `<cac:PartyTaxScheme>\n  <cbc:CompanyID>${number}</cbc:CompanyID>\n  <cac:TaxScheme><cbc:ID>${scheme}</cbc:ID></cac:TaxScheme>\n</cac:PartyTaxScheme>`
const companyNumber = (scheme: string, number: string) => `<cbc:CompanyID schemeID="${scheme}">${number}</cbc:CompanyID>`
interface Party { name: string; street: string; city: string; postcode: string; vat?: string; number?: readonly [scheme: string, number: string] }
const party = (path: string, country: string, { name, street, city, postcode, vat, number }: Party) => (lines: Lines) => {
  const has = path === seller
  return apply(lines, [
    text(`${path}/cac:PostalAddress/cbc:StreetName`, street),
    text(`${path}/cac:PostalAddress/cbc:CityName`, city),
    text(`${path}/cac:PostalAddress/cbc:PostalZone`, postcode),
    text(`${path}/cac:PostalAddress/cac:Country/cbc:IdentificationCode`, country),
    ...(has ? [remove(`${path}/cac:PartyTaxScheme`)] : []),
    ...(vat ? [insertAfter(`${path}/cac:PostalAddress`, taxScheme(vat))] : []),
    ...(has ? [remove(`${path}/cac:PartyLegalEntity/cbc:CompanyID`)] : []),
    text(`${path}/cac:PartyLegalEntity/cbc:RegistrationName`, name),
    ...(number ? [insertAfter(`${path}/cac:PartyLegalEntity/cbc:RegistrationName`, companyNumber(...number))] : []),
  ])
}
const german = forPeppol(ubl)
/** Seller in Germany, buyer in Austria. */
const abroad = party(buyer, "AT", { name: "Beispiel GmbH", street: "Hauptplatz 1", city: "Graz", postcode: "8010", vat: "ATU12345678" })(german)
const within = (country: string, from: Party, to: Party) => party(buyer, country, to)(party(seller, country, from)(apply(german, [remove(representative), remove("cac:PayeeParty")])))

/** A credit note has other names for a few elements, and some are missing. */
const asCreditNote = (lines: Lines): Lines =>
  apply(lines, [remove("cbc:DueDate"), remove("cac:OriginatorDocumentReference"), text("cbc:InvoiceTypeCode", "381")]).map((l) =>
    l.replace(/^<(\/?)Invoice\b/, "<$1CreditNote").replace("xsd:Invoice-2", "xsd:CreditNote-2").replace(/cac:InvoiceLine\b/, "cac:CreditNoteLine").replace(/cbc:InvoicedQuantity\b/g, "cbc:CreditedQuantity").replace(/cbc:InvoiceTypeCode\b/g, "cbc:CreditNoteTypeCode"),
  )
const supportingDocument = (id: string, rest = "") => `<cac:AdditionalDocumentReference>\n  <cbc:ID>${id}</cbc:ID>${rest}\n</cac:AdditionalDocumentReference>`
const lastDocument = "cac:AdditionalDocumentReference[3]"

/** An electronic address of the seller that is a number of a certain kind. */
const numbered = (scheme: string, right: string, wrong: string) =>
  inInvoice(apply(german, [attribute(`${seller}/cbc:EndpointID`, "schemeID", scheme), text(`${seller}/cbc:EndpointID`, right)]), text(`${seller}/cbc:EndpointID`, wrong))
const vatNumber = (country: string, right: string, wrong: string) =>
  inInvoice(party(buyer, country, { name: "Example", street: "Main Street 1", city: "Example", postcode: "1000", vat: right })(german), text(`${buyer}/cac:PartyTaxScheme/cbc:CompanyID`, wrong))

const exempt = (code: string, category: string, reason: string) => {
  const tag = `${subtotal}/cac:TaxCategory`
  const lines = forPeppol(onlyCategory(category, category === "O" ? undefined : "0", reason))
  const { vat: _, ...to } = { name: "Beispiel GmbH", street: "Hauptplatz 1", city: "Graz", postcode: "8010", vat: "" }
  const invoice = apply(party(buyer, "AT", to)(lines), [insertAfter(`${tag}/${category === "O" ? "cbc:ID" : "cbc:Percent"}`, `<cbc:TaxExemptionReasonCode>${code}</cbc:TaxExemptionReasonCode>`)])
  return inInvoice(invoice, text(`${tag}/cbc:ID`, category === "E" ? "Z" : "E"))
}

const general: Record<string, Example> = {
  "PEPPOL-EN16931-R002": inInvoice(abroad, insertAfter("cbc:Note", "<cbc:Note>Bitte bei Zahlung die Rechnungsnummer angeben.</cbc:Note>")),
  "PEPPOL-EN16931-R003": inInvoice(abroad, remove("cbc:BuyerReference")),
  "PEPPOL-EN16931-R004": inInvoice(german, text("cbc:CustomizationID", "urn:cen.eu:en16931:2017")),
  "PEPPOL-EN16931-R007": inInvoice(german, text("cbc:ProfileID", "Rechnung")),
  "PEPPOL-EN16931-R051": comparing(inInvoice(german, attribute(`${line}/cbc:LineExtensionAmount`, "currencyID", "USD")), "cbc:DocumentCurrencyCode"),
  "PEPPOL-EN16931-R080": inInvoice(
    apply(asCreditNote(german), [insertAfter(lastDocument, supportingDocument("Projekt-7", "\n  <cbc:DocumentTypeCode>50</cbc:DocumentTypeCode>"))]),
    insertAfter("cac:AdditionalDocumentReference[4]", supportingDocument("Projekt-8", "\n  <cbc:DocumentTypeCode>50</cbc:DocumentTypeCode>")),
  ),
  "PEPPOL-EN16931-R100": inInvoice(german, insertAfter(`${line}/cac:DocumentReference`, '<cac:DocumentReference>\n  <cbc:ID schemeID="MG">1EMH0087654321</cbc:ID>\n  <cbc:DocumentTypeCode>130</cbc:DocumentTypeCode>\n</cac:DocumentReference>')),
  "PEPPOL-EN16931-F001": inInvoice(german, text("cbc:IssueDate", "01.12.2026")),
  "PEPPOL-EN16931-CL001": inInvoice(
    german,
    swap(`${attachment}/cbc:EmbeddedDocumentBinaryObject`, '<cbc:EmbeddedDocumentBinaryObject mimeCode="application/msword" filename="bericht.doc">JVBERi0xLjQK</cbc:EmbeddedDocumentBinaryObject>'),
  ),
  "PEPPOL-EN16931-CL002": inInvoice(german, text(`${allowance}/cbc:AllowanceChargeReasonCode`, "FC")),
  "PEPPOL-EN16931-CL003": inInvoice(german, text(`${charge}/cbc:AllowanceChargeReasonCode`, "95")),
  "PEPPOL-EN16931-CL006": inInvoice(apply(german, [insertAfter("cac:InvoicePeriod/cbc:EndDate", "<cbc:DescriptionCode>35</cbc:DescriptionCode>")]), text("cac:InvoicePeriod/cbc:DescriptionCode", "29")),
  "PEPPOL-EN16931-CL007": inInvoice(german, attribute(`${line}/cbc:LineExtensionAmount`, "currencyID", "€")),
  "PEPPOL-EN16931-CL008": inInvoice(german, swap(`${buyer}/cbc:EndpointID`, '<cbc:EndpointID schemeID="EM">eingang@stadt-beispiel.example</cbc:EndpointID>')),
  "PEPPOL-EN16931-P0100": inInvoice(german, text("cbc:InvoiceTypeCode", "381")),
  "PEPPOL-EN16931-P0101": inInvoice(asCreditNote(german), text("cbc:CreditNoteTypeCode", "380")),
  "PEPPOL-EN16931-P0112": inInvoice(abroad, text("cbc:InvoiceTypeCode", "384")),
  "PEPPOL-EN16931-P0104": exempt("VATEX-EU-G", "G", "Ausfuhrlieferung"),
  "PEPPOL-EN16931-P0105": exempt("VATEX-EU-O", "O", "Nicht steuerbarer Umsatz"),
  "PEPPOL-EN16931-P0106": exempt("VATEX-EU-IC", "K", "Innergemeinschaftliche Lieferung"),
  "PEPPOL-EN16931-P0107": exempt("VATEX-EU-AE", "AE", "Steuerschuldnerschaft des Leistungsempfängers"),
  "PEPPOL-EN16931-P0108": exempt("VATEX-EU-D", "E", "Gebrauchtgegenstände/Sonderregelung"),
  "PEPPOL-EN16931-P0109": exempt("VATEX-EU-F", "E", "Gebrauchtgegenstände/Sonderregelung"),
  "PEPPOL-EN16931-P0110": exempt("VATEX-EU-I", "E", "Kunstgegenstände/Sonderregelung"),
  "PEPPOL-EN16931-P0111": exempt("VATEX-EU-J", "E", "Sammlungsstücke und Antiquitäten/Sonderregelung"),
  "PEPPOL-COMMON-R040": numbered("0088", "4000001123452", "4000001123425"),
  "PEPPOL-COMMON-R041": numbered("0192", "987654325", "987654352"),
  "PEPPOL-COMMON-R042": numbered("0184", "DK12345678", "DK1234567"),
  "PEPPOL-COMMON-R043": numbered("0208", "0123456749", "0123456794"),
  "PEPPOL-COMMON-R044": numbered("0201", "UF1A2B", "UF1A2"),
  "PEPPOL-COMMON-R045": numbered("0210", "RSSMRA85T10A562S", "RSSMRA85T10A562"),
  "PEPPOL-COMMON-R046": inInvoice(numbered("0210", "RSSMRA85T10A562S", "").invoice, swap(`${seller}/cbc:EndpointID`, '<cbc:EndpointID schemeID="9907">RSSMRA85T10A562</cbc:EndpointID>')),
  "PEPPOL-COMMON-R047": numbered("0211", "IT12345678903", "IT12345678930"),
  "PEPPOL-COMMON-R049": numbered("0007", "5560123456", "556012-3456"),
  "PEPPOL-COMMON-R050": numbered("0151", "18123456789", "18 123 456 789"),
  "PEPPOL-COMMON-R052": numbered("0096", "1234567890", "12345678"),
  "PEPPOL-COMMON-R053": numbered("0198", "DK12345678", "12345678"),
  "PEPPOL-COMMON-R054": numbered("0106", "12345678", "1234567"),
  "PEPPOL-COMMON-R055": numbered("0190", "00000001234567890000", "1234567890000"),
  "PEPPOL-COMMON-R056-1": numbered("9944", "NL123456789B01", "NL123456789"),
  "PEPPOL-COMMON-R056-2": vatNumber("NL", "NL123456789B01", "NL123456789"),
  "PEPPOL-COMMON-R057": inInvoice(
    apply(german, [swap(`${seller}/cac:PartyIdentification`, '<cac:PartyIdentification>\n  <cbc:ID schemeID="0217">000012345678</cbc:ID>\n</cac:PartyIdentification>')]),
    text(`${seller}/cac:PartyIdentification/cbc:ID`, "12345678"),
  ),
  "PEPPOL-COMMON-R058": vatNumber("LU", "LU12345613", "LU12345631"),
  "PEPPOL-COMMON-R059": numbered("0240", "20122201237", "20122201273"),
  "PEPPOL-COMMON-R062": vatNumber("BE", "BE0123456749", "BE0123.456.749"),
}

/** Bank transfers and other payments with an account, and a code for the bank. */
const payment = (code: string, account: string, { bank, reference }: { bank?: string; reference?: string } = {}) =>
  swap(
    means,
    [
      "<cac:PaymentMeans>",
      `  <cbc:PaymentMeansCode>${code}</cbc:PaymentMeansCode>`,
      ...(reference ? [`  <cbc:PaymentID>${reference}</cbc:PaymentID>`] : []),
      "  <cac:PayeeFinancialAccount>",
      `    <cbc:ID>${account}</cbc:ID>`,
      ...(bank ? ["    <cac:FinancialInstitutionBranch>", `      <cbc:ID>${bank}</cbc:ID>`, "    </cac:FinancialInstitutionBranch>"] : []),
      "  </cac:PayeeFinancialAccount>",
      "</cac:PaymentMeans>",
    ].join("\n"),
  )
const account = `${means}/cac:PayeeFinancialAccount`
const code = `${means}/cbc:PaymentMeansCode`
const reference = `${means}/cbc:PaymentID`
const address = (path: string, part: "StreetName" | "CityName" | "PostalZone") => remove(`${path}/cac:PostalAddress/cbc:${part}`)
const number = (path: string) => `${path}/cac:PartyLegalEntity/cbc:CompanyID`
const vat = (path: string) => `${path}/cac:PartyTaxScheme/cbc:CompanyID`

const danish = within(
  "DK",
  { name: "Kontorhuset ApS", street: "Havnegade 12", city: "København", postcode: "1058", vat: "DK12345678", number: ["0184", "12345678"] },
  { name: "Eksempel A/S", street: "Rådhuspladsen 1", city: "Aarhus", postcode: "8000", number: ["0184", "87654321"] },
)
const item = `${line}/cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode`
const giro = apply(danish, [payment("50", "12345678", { reference: "04#1234567890123456" })])
const fik = apply(danish, [payment("93", "12345678", { reference: "71#123456789012345" })])
const danishDebit = apply(danish, [text(code, "49"), swap(account, "<cac:PaymentMandate>\n  <cbc:ID>MANDAT-2026-1</cbc:ID>\n  <cac:PayerFinancialAccount>\n    <cbc:ID>1234567890</cbc:ID>\n  </cac:PayerFinancialAccount>\n</cac:PaymentMandate>")])

const slovak = within(
  "SK",
  { name: "Kancelária Vzor s.r.o.", street: "Hlavná 12", city: "Bratislava", postcode: "811 01", vat: "SK2020202020" },
  { name: "Príklad a.s.", street: "Námestie 1", city: "Košice", postcode: "040 01", vat: "SK2121212121" },
)
const italian = within(
  "IT",
  { name: "Ufficio Esempio S.r.l.", street: "Via Roma 12", city: "Milano", postcode: "20121", vat: "IT12345678903" },
  { name: "Esempio S.p.A.", street: "Piazza Verdi 1", city: "Torino", postcode: "10123" },
)
const norwegian = apply(
  within(
    "NO",
    { name: "Kontorhuset AS", street: "Havnegata 12", city: "Oslo", postcode: "0150", vat: "NO987654325MVA", number: ["0192", "987654325"] },
    { name: "Eksempel AS", street: "Torget 1", city: "Bergen", postcode: "5014" },
  ),
  [insertAfter(`${seller}/cac:PartyTaxScheme`, taxScheme("Foretaksregisteret", "TAX"))],
)
const rates: Record<string, string> = { 19: "25", 7: "6" }
const swedish = apply(
  within(
    "SE",
    { name: "Kontorshuset AB", street: "Hamngatan 12", city: "Stockholm", postcode: "111 47", vat: "SE556012345601", number: ["0007", "5560123456"] },
    { name: "Exempel AB", street: "Stortorget 1", city: "Malmö", postcode: "211 22" },
  ).map((l) => l.replace(/(<cbc:Percent>)(19|7)</, (_, tag: string, rate: string) => `${tag}${rates[rate]}<`)),
  [
    text("cac:TaxTotal/cbc:TaxAmount", "248.50"),
    text(`${subtotal}[1]/cbc:TaxAmount`, "242.50"),
    text(`${subtotal}[2]/cbc:TaxAmount`, "6.00"),
    text(`${totals}/cbc:TaxInclusiveAmount`, "1318.50"),
    remove(`${totals}/cbc:PrepaidAmount`),
    remove(`${totals}/cbc:PayableRoundingAmount`),
    text(`${totals}/cbc:PayableAmount`, "1318.50"),
    insertAfter(`${seller}/cac:PartyTaxScheme`, taxScheme("Godkänd för F-skatt", "TAX")),
  ],
)
const bankgiro = apply(swedish, [payment("30", "12345674", { bank: "SE:BANKGIRO" })])
const plusgiro = apply(swedish, [payment("30", "1234566", { bank: "SE:PLUSGIRO" })])

const icelandic = within(
  "IS",
  { name: "Skrifstofan ehf.", street: "Hafnargata 12", city: "Reykjavík", postcode: "101", vat: "IS12345", number: ["0196", "5501234560"] },
  { name: "Dæmi hf.", street: "Ráðhústorg 1", city: "Akureyri", postcode: "600", number: ["0196", "5509876540"] },
)
const eindagi = apply(icelandic, [insertAfter(lastDocument, supportingDocument("2027-01-15", "\n  <cbc:DocumentDescription>EINDAGI</cbc:DocumentDescription>"))])
const EINDAGI = "cac:AdditionalDocumentReference[4]"

const dutch = within(
  "NL",
  { name: "Kantoorhuis B.V.", street: "Havenstraat 12", city: "Amsterdam", postcode: "1011 AB", vat: "NL123456789B01", number: ["0106", "12345678"] },
  { name: "Gemeente Voorbeeld", street: "Raadhuisplein 1", city: "Utrecht", postcode: "3511 AB", number: ["0190", "00000001234567890000"] },
)
const dutchRepresentative = apply(dutch, [
  insertAfter(
    "cac:AccountingCustomerParty",
    `<cac:TaxRepresentativeParty>
  <cac:PartyName>
    <cbc:Name>Belastingadvies Voorbeeld</cbc:Name>
  </cac:PartyName>
  <cac:PostalAddress>
    <cbc:StreetName>Marktstraat 5</cbc:StreetName>
    <cbc:CityName>Rotterdam</cbc:CityName>
    <cbc:PostalZone>3011 AB</cbc:PostalZone>
    <cac:Country>
      <cbc:IdentificationCode>NL</cbc:IdentificationCode>
    </cac:Country>
  </cac:PostalAddress>
  <cac:PartyTaxScheme>
    <cbc:CompanyID>NL987654321B01</cbc:CompanyID>
    <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
  </cac:PartyTaxScheme>
</cac:TaxRepresentativeParty>`,
  ),
])
const ordered = apply(dutch, [insertAfter("cac:InvoicePeriod", "<cac:OrderReference>\n  <cbc:ID>4500012345</cbc:ID>\n</cac:OrderReference>"), insertAfter(`${line}/cac:InvoicePeriod`, "<cac:OrderLineReference>\n  <cbc:LineID>10</cbc:LineID>\n</cac:OrderLineReference>")])

const tradingName = (path: string, name: string) => insertAfter(`${path}/${path === seller ? "cac:PartyIdentification" : "cbc:EndpointID"}`, `<cac:PartyName>\n  <cbc:Name>${name}</cbc:Name>\n</cac:PartyName>`)
const greekNumber = (path: string, tin: string) => swap(`${path}/cbc:EndpointID`, `<cbc:EndpointID schemeID="9933">${tin}</cbc:EndpointID>`)
const invoiceLink = supportingDocument("Link", `
  <cbc:DocumentDescription>##INVOICE|URL##</cbc:DocumentDescription>
  <cac:Attachment>
    <cac:ExternalReference>
      <cbc:URI>https://grafeio.example/42</cbc:URI>
    </cac:ExternalReference>
  </cac:Attachment>`)
const greek = apply(
  within(
    "GR",
    { name: "Γραφείο Παράδειγμα Α.Ε.", street: "Ερμού 12", city: "Αθήνα", postcode: "105 63", vat: "EL123456783" },
    { name: "Παράδειγμα Α.Ε.", street: "Πλατεία 1", city: "Πάτρα", postcode: "262 21", vat: "EL987654324" },
  ),
  [
    text("cbc:ID", "123456783|01/12/2026|0|1.1|A|42"),
    greekNumber(seller, "123456783"),
    greekNumber(buyer, "987654324"),
    tradingName(seller, "Γραφείο Παράδειγμα Α.Ε."),
    tradingName(buyer, "Παράδειγμα Α.Ε."),
    insertAfter(lastDocument, `${supportingDocument("400001234567890", "\n  <cbc:DocumentDescription>##M.AR.K##</cbc:DocumentDescription>")}\n${invoiceLink}`),
  ],
)
const greekId = (wrong: string) => inInvoice(greek, text("cbc:ID", wrong))
const MARK = "cac:AdditionalDocumentReference[4]"
const LINK = "cac:AdditionalDocumentReference[5]"

const countries: Record<string, Example> = {
  "DE-R-T02": inInvoice(german, text(`${attachment}/cac:ExternalReference/cbc:URI`, "www.muster-buero.example/bericht.pdf")),
  "DK-R-002": inInvoice(danish, remove(number(seller))),
  "DK-R-003": inInvoice(apply(danish, [swap(item, '<cbc:ItemClassificationCode listID="TST" listVersionID="26.08.01">80101500</cbc:ItemClassificationCode>')]), attribute(item, "listVersionID", "15.1201")),
  "DK-R-004": inInvoice(
    apply(danish, [swap(`${charge}/cbc:AllowanceChargeReasonCode`, "<cbc:AllowanceChargeReasonCode>ZZZ</cbc:AllowanceChargeReasonCode>\n<cbc:AllowanceChargeReason>3021</cbc:AllowanceChargeReason>")]),
    text(`${charge}/cbc:AllowanceChargeReason`, "Emballageafgift"),
  ),
  "DK-R-005": inInvoice(danish, text(code, "30")),
  "DK-R-006": inInvoice(apply(danish, [payment("42", "1234567890", { bank: "1234" })]), remove(`${account}/cac:FinancialInstitutionBranch`)),
  "DK-R-007": inInvoice(danishDebit, remove(`${means}/cac:PaymentMandate/cac:PayerFinancialAccount`)),
  "DK-R-008": inInvoice(giro, text(reference, "1234567890123456")),
  "DK-R-009": inInvoice(giro, text(reference, "04#12345674")),
  "DK-R-010": inInvoice(fik, text(reference, "123456789012345")),
  "DK-R-011": inInvoice(fik, text(reference, "71#12345674")),
  "DK-R-013": inInvoice(danish, attribute(`${seller}/cac:PartyIdentification/cbc:ID`, "schemeID")),
  "DK-R-014": inInvoice(danish, attribute(number(seller), "schemeID", "0060")),
  "DK-R-016": inInvoice(asCreditNote(danish), text(`${totals}/cbc:PayableAmount`, "-1000.00")),
  "DK-R-017": inInvoice(danish, attribute(number(buyer), "schemeID", "0060")),
  "GR-R-001-1": greekId("123456783|01/12/2026|A|42"),
  "GR-R-001-2": comparing(greekId("987654324|01/12/2026|0|1.1|A|42"), vat(seller)),
  "GR-R-001-3": comparing(greekId("123456783|2026-12-01|0|1.1|A|42"), "cbc:IssueDate"),
  "GR-R-001-4": greekId("123456783|01/12/2026|Athen|1.1|A|42"),
  "GR-R-001-5": greekId("123456783|01/12/2026|0|380|A|42"),
  "GR-R-001-6": greekId("123456783|01/12/2026|0|1.1||42"),
  "GR-R-001-7": greekId("123456783|01/12/2026|0|1.1|A|"),
  "GR-R-002": inInvoice(greek, remove(`${seller}/cac:PartyName`)),
  "GR-R-003": inInvoice(greek, text(vat(seller), "GR123456783")),
  "GR-R-004-1": inInvoice(greek, remove(MARK)),
  "GR-R-004-2": inInvoice(greek, text(`${MARK}/cbc:ID`, "MARK 400001234567890")),
  "GR-R-005": inInvoice(greek, remove(`${buyer}/cac:PartyName`)),
  "GR-R-006": inInvoice(greek, remove(`${buyer}/cac:PartyTaxScheme`)),
  "GR-R-008-2": inInvoice(greek, insertAfter(LINK, invoiceLink)),
  "GR-R-008-3": inInvoice(greek, text(`${LINK}/cac:Attachment/cac:ExternalReference/cbc:URI`, "")),
  "GR-R-009": inInvoice(greek, swap(`${seller}/cbc:EndpointID`, '<cbc:EndpointID schemeID="0088">4000001123452</cbc:EndpointID>')),
  "GR-R-010": inInvoice(greek, text(`${buyer}/cbc:EndpointID`, "EL987654324")),
  "GR-S-008-1": inInvoice(greek, remove(LINK)),
  "GR-S-011": inInvoice(greek, text(vat(seller), "EL123456738")),
  "IS-R-001": inInvoice(icelandic, text("cbc:InvoiceTypeCode", "383")),
  "IS-R-002": inInvoice(icelandic, remove(number(seller))),
  "IS-R-003": inInvoice(icelandic, address(seller, "PostalZone")),
  "IS-R-004": inInvoice(icelandic, remove(number(buyer))),
  "IS-R-005": inInvoice(icelandic, address(buyer, "StreetName")),
  "IS-R-006": inInvoice(apply(icelandic, [payment("9", "010166123456")]), text(`${account}/cbc:ID`, "0101-66-123456")),
  "IS-R-007": inInvoice(apply(icelandic, [payment("42", "010126123456")]), text(`${account}/cbc:ID`, "0101-26-123456")),
  "IS-R-008": inInvoice(eindagi, text(`${EINDAGI}/cbc:ID`, "15.01.2027")),
  "IS-R-009": inInvoice(eindagi, remove("cbc:DueDate")),
  "IS-R-010": comparing(inInvoice(eindagi, text(`${EINDAGI}/cbc:ID`, "2026-12-15")), "cbc:DueDate", `${EINDAGI}/cbc:DocumentDescription`),
  "IT-R-001": inInvoice(apply(italian, [insertAfter(`${seller}/cac:PartyTaxScheme`, taxScheme("RSSMRA85T10A562S", "TAX"))]), text(`${seller}/cac:PartyTaxScheme[2]/cbc:CompanyID`, "RSSMRA85")),
  "IT-R-002": inInvoice(italian, address(seller, "StreetName")),
  "IT-R-003": inInvoice(italian, address(seller, "CityName")),
  "IT-R-004": inInvoice(italian, address(seller, "PostalZone")),
  "NL-R-001": inInvoice(asCreditNote(dutch), remove("cac:BillingReference")),
  "NL-R-002": inInvoice(dutch, address(seller, "StreetName")),
  "NL-R-003": inInvoice(dutch, attribute(number(seller), "schemeID", "0060")),
  "NL-R-004": inInvoice(dutch, address(buyer, "PostalZone")),
  "NL-R-005": inInvoice(dutch, attribute(number(buyer), "schemeID", "0060")),
  "NL-R-006": inInvoice(dutchRepresentative, remove(`${representative}/cac:PostalAddress/cbc:StreetName`)),
  "NL-R-007": inInvoice(dutch, remove(means)),
  "NL-R-008": inInvoice(dutch, text(code, "42")),
  "NL-R-009": comparing(inInvoice(ordered, remove("cac:OrderReference")), `${line}/cac:OrderLineReference`),
  "NO-R-001": inInvoice(norwegian, text(vat(seller), "NO987654325")),
  "NO-R-002": inInvoice(norwegian, remove(`${seller}/cac:PartyTaxScheme[2]`)),
  "SE-R-001": inInvoice(swedish, text(vat(seller), "SE5560123456")),
  "SE-R-002": inInvoice(swedish, text(vat(seller), "SE556012-34561")),
  "SE-R-003": inInvoice(swedish, text(number(seller), "556012-3456")),
  "SE-R-004": inInvoice(swedish, text(number(seller), "165560123456")),
  "SE-R-005": inInvoice(swedish, text(`${seller}/cac:PartyTaxScheme[2]/cbc:CompanyID`, "F-skatt")),
  "SE-R-006": inInvoice(swedish, text(`${line}/cac:Item/cac:ClassifiedTaxCategory/cbc:Percent`, "19")),
  "SE-R-007": inInvoice(plusgiro, text(`${account}/cbc:ID`, "123456-6")),
  "SE-R-008": inInvoice(bankgiro, text(`${account}/cbc:ID`, "1234-5674")),
  "SE-R-009": inInvoice(bankgiro, text(`${account}/cbc:ID`, "123456")),
  "SE-R-010": inInvoice(plusgiro, text(`${account}/cbc:ID`, "123456789")),
  "SE-R-011": inInvoice(bankgiro, text(code, "56")),
  "SE-R-012": inInvoice(swedish, text(code, "31")),
  "SE-R-013": inInvoice(swedish, text(number(seller), "5560123465")),
  "SK-R-001": inInvoice(apply(slovak, [text("cbc:InvoiceTypeCode", "384")]), remove("cac:BillingReference")),
  "SK-R-002": inInvoice(slovak, address(seller, "StreetName")),
  "SK-R-003": inInvoice(slovak, address(seller, "CityName")),
  "SK-R-004": inInvoice(slovak, address(seller, "PostalZone")),
  "SK-R-005": inInvoice(slovak, address(buyer, "StreetName")),
  "SK-R-006": inInvoice(slovak, address(buyer, "CityName")),
  "SK-R-007": inInvoice(slovak, address(buyer, "PostalZone")),
}

/** The rules for Germany say the same as those of XRechnung, so the same mistakes show them. */
const likeXRechnung = Object.entries(peppolHelp).flatMap(([id, { like }]) => {
  const example = like && examples[like]
  return example ? [[id, { ...example, invoice: forPeppol(example.invoice) }] as const] : []
})

export const peppolExamples: Record<string, Example> = { ...general, ...Object.fromEntries(likeXRechnung), ...countries }
