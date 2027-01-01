// The fields of an invoice that the business rules are about: their names in both languages and where they
// are in the two XML formats. The German names stay close to the German edition of EN 16931-1.
// scripts/check-rules.ts looks every path up in the official XML Schemas.
import type { Localized } from "./i18n.ts"

export interface InvoiceField {
  name: Localized
  /** From the root of a UBL invoice; a credit note has other names for the lines, the quantity and the type code. */
  ubl?: string
  /** From the root of a CII invoice. */
  cii?: string
}

const field = (en: string, de: string, ubl?: string, cii?: string): InvoiceField => ({ name: { en, de }, ...(ubl ? { ubl } : {}), ...(cii ? { cii } : {}) })

const DOC = "rsm:ExchangedDocument"
const TX = "rsm:SupplyChainTradeTransaction"
const AGREEMENT = `${TX}/ram:ApplicableHeaderTradeAgreement`
const DELIVERY = `${TX}/ram:ApplicableHeaderTradeDelivery`
const SETTLEMENT = `${TX}/ram:ApplicableHeaderTradeSettlement`
const SELLER = "cac:AccountingSupplierParty/cac:Party"
const BUYER = "cac:AccountingCustomerParty/cac:Party"
const C_SELLER = `${AGREEMENT}/ram:SellerTradeParty`
const C_BUYER = `${AGREEMENT}/ram:BuyerTradeParty`
const C_TAX_REP = `${AGREEMENT}/ram:SellerTaxRepresentativeTradeParty`
const C_SHIP_TO = `${DELIVERY}/ram:ShipToTradeParty`
const C_MEANS = `${SETTLEMENT}/ram:SpecifiedTradeSettlementPaymentMeans`
const C_SUMS = `${SETTLEMENT}/ram:SpecifiedTradeSettlementHeaderMonetarySummation`
const ALLOWANCE = 'cac:AllowanceCharge[cbc:ChargeIndicator="false"]'
const CHARGE = 'cac:AllowanceCharge[cbc:ChargeIndicator="true"]'
const C_ALLOWANCE = `${SETTLEMENT}/ram:SpecifiedTradeAllowanceCharge[ram:ChargeIndicator/udt:Indicator="false"]`
const C_CHARGE = `${SETTLEMENT}/ram:SpecifiedTradeAllowanceCharge[ram:ChargeIndicator/udt:Indicator="true"]`
const C_VAT = `${SETTLEMENT}/ram:ApplicableTradeTax`
const SUBTOTAL = "cac:TaxTotal/cac:TaxSubtotal"
const LINE = "cac:InvoiceLine"
const C_LINE = `${TX}/ram:IncludedSupplyChainTradeLineItem`
const C_LINE_DOC = `${C_LINE}/ram:AssociatedDocumentLineDocument`
const C_PRODUCT = `${C_LINE}/ram:SpecifiedTradeProduct`
const C_LINE_AGREEMENT = `${C_LINE}/ram:SpecifiedLineTradeAgreement`
const C_LINE_SETTLEMENT = `${C_LINE}/ram:SpecifiedLineTradeSettlement`
const LINE_ALLOWANCE = `${LINE}/${ALLOWANCE}`
const LINE_CHARGE = `${LINE}/${CHARGE}`
const C_LINE_ALLOWANCE = `${C_LINE_SETTLEMENT}/ram:SpecifiedTradeAllowanceCharge[ram:ChargeIndicator/udt:Indicator="false"]`
const C_LINE_CHARGE = `${C_LINE_SETTLEMENT}/ram:SpecifiedTradeAllowanceCharge[ram:ChargeIndicator/udt:Indicator="true"]`
const C_FEE = `${SETTLEMENT}/ram:SpecifiedLogisticsServiceCharge`
const SUBLINE = `${LINE}/cac:SubInvoiceLine`

/** By the number in EN 16931, or by a name of our own for elements that have no number there. */
export const invoiceFields: Record<string, InvoiceField> = {
  "BT-1": field("Invoice number", "Rechnungsnummer", "cbc:ID", `${DOC}/ram:ID`),
  "BT-2": field("Invoice date", "Rechnungsdatum", "cbc:IssueDate", `${DOC}/ram:IssueDateTime/udt:DateTimeString`),
  "BT-3": field("Invoice type code", "Code für den Rechnungstyp", "cbc:InvoiceTypeCode", `${DOC}/ram:TypeCode`),
  "credit-note-type": field("Credit note type code", "Code für den Typ der Gutschrift", "cbc:CreditNoteTypeCode"),
  "credit-note-project": field("Project number in a credit note", "Projektnummer in einer Gutschrift", 'cac:AdditionalDocumentReference[cbc:DocumentTypeCode="50"]/cbc:ID'),
  "BT-5": field("Invoice currency", "Rechnungswährung", "cbc:DocumentCurrencyCode", `${SETTLEMENT}/ram:InvoiceCurrencyCode`),
  "BT-6": field("VAT accounting currency", "Abrechnungswährung der Umsatzsteuer", "cbc:TaxCurrencyCode", `${SETTLEMENT}/ram:TaxCurrencyCode`),
  "BT-7": field("Tax point date", "Datum der Steuerfälligkeit", "cbc:TaxPointDate", `${C_VAT}/ram:TaxPointDate/udt:DateString`),
  "BT-8": field("Tax point date code", "Code für das Datum der Steuerfälligkeit", "cac:InvoicePeriod/cbc:DescriptionCode", `${C_VAT}/ram:DueDateTypeCode`),
  "BT-9": field("Due date", "Fälligkeitsdatum", "cbc:DueDate", `${SETTLEMENT}/ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime/udt:DateTimeString`),
  "BT-10": field("Buyer reference", "Käuferreferenz", "cbc:BuyerReference", `${AGREEMENT}/ram:BuyerReference`),
  "BT-12": field("Contract number", "Vertragsnummer", "cac:ContractDocumentReference/cbc:ID", `${AGREEMENT}/ram:ContractReferencedDocument/ram:IssuerAssignedID`),
  "BT-13": field("Order number", "Bestellnummer", "cac:OrderReference/cbc:ID", `${AGREEMENT}/ram:BuyerOrderReferencedDocument/ram:IssuerAssignedID`),
  "BT-17": field("Tender or lot reference", "Vergabe- oder Losnummer", "cac:OriginatorDocumentReference/cbc:ID", `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="50"]/ram:IssuerAssignedID`),
  "BT-18": field("Invoiced object identifier", "Kennung des abgerechneten Objekts", 'cac:AdditionalDocumentReference[cbc:DocumentTypeCode="130"]/cbc:ID', `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="130"]/ram:IssuerAssignedID`),
  "BT-20": field("Payment terms", "Zahlungsbedingungen", "cac:PaymentTerms/cbc:Note", `${SETTLEMENT}/ram:SpecifiedTradePaymentTerms/ram:Description`),
  "BT-21": field("Note subject code", "Betreffcode der Bemerkung", "cbc:Note", `${DOC}/ram:IncludedNote/ram:SubjectCode`),
  "BT-22": field("Note", "Bemerkung zur Rechnung", "cbc:Note", `${DOC}/ram:IncludedNote/ram:Content`),
  "BT-23": field("Business process", "Geschäftsprozess", "cbc:ProfileID", "rsm:ExchangedDocumentContext/ram:BusinessProcessSpecifiedDocumentContextParameter/ram:ID"),
  "BT-24": field("Specification identifier", "Spezifikationskennung", "cbc:CustomizationID", "rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID"),
  "BG-3": field("Reference to the preceding invoice", "Verweis auf die vorausgegangene Rechnung", "cac:BillingReference", `${SETTLEMENT}/ram:InvoiceReferencedDocument`),
  "BT-25": field("Number of the preceding invoice", "Nummer der vorausgegangenen Rechnung", "cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID", `${SETTLEMENT}/ram:InvoiceReferencedDocument/ram:IssuerAssignedID`),

  "BG-4": field("Seller", "Verkäufer", SELLER, C_SELLER),
  "BT-26": field("Date of the preceding invoice", "Datum der vorausgegangenen Rechnung", "cac:BillingReference/cac:InvoiceDocumentReference/cbc:IssueDate", `${SETTLEMENT}/ram:InvoiceReferencedDocument/ram:FormattedIssueDateTime/qdt:DateTimeString`),
  "BT-27": field("Seller name", "Name des Verkäufers", `${SELLER}/cac:PartyLegalEntity/cbc:RegistrationName`, `${C_SELLER}/ram:Name`),
  "BT-28": field("Seller trading name", "Handelsname des Verkäufers", `${SELLER}/cac:PartyName/cbc:Name`, `${C_SELLER}/ram:SpecifiedLegalOrganization/ram:TradingBusinessName`),
  "BT-29": field("Seller identifier", "Kennung des Verkäufers", `${SELLER}/cac:PartyIdentification/cbc:ID`, `${C_SELLER}/ram:ID`),
  "BT-30": field("Seller registration number", "Registrierungsnummer des Verkäufers", `${SELLER}/cac:PartyLegalEntity/cbc:CompanyID`, `${C_SELLER}/ram:SpecifiedLegalOrganization/ram:ID`),
  "BT-31": field("Seller VAT ID", "USt-IdNr. des Verkäufers", `${SELLER}/cac:PartyTaxScheme[cac:TaxScheme/cbc:ID="VAT"]/cbc:CompanyID`, `${C_SELLER}/ram:SpecifiedTaxRegistration/ram:ID[@schemeID="VA"]`),
  "BT-32": field("Seller tax number", "Steuernummer des Verkäufers", `${SELLER}/cac:PartyTaxScheme[cac:TaxScheme/cbc:ID!="VAT"]/cbc:CompanyID`, `${C_SELLER}/ram:SpecifiedTaxRegistration/ram:ID[@schemeID="FC"]`),
  "BT-34": field("Seller electronic address", "Elektronische Adresse des Verkäufers", `${SELLER}/cbc:EndpointID`, `${C_SELLER}/ram:URIUniversalCommunication/ram:URIID`),
  "BG-5": field("Seller address", "Anschrift des Verkäufers", `${SELLER}/cac:PostalAddress`, `${C_SELLER}/ram:PostalTradeAddress`),
  "BT-35": field("Seller street", "Straße des Verkäufers", `${SELLER}/cac:PostalAddress/cbc:StreetName`, `${C_SELLER}/ram:PostalTradeAddress/ram:LineOne`),
  "BT-37": field("Seller city", "Ort des Verkäufers", `${SELLER}/cac:PostalAddress/cbc:CityName`, `${C_SELLER}/ram:PostalTradeAddress/ram:CityName`),
  "BT-38": field("Seller postcode", "Postleitzahl des Verkäufers", `${SELLER}/cac:PostalAddress/cbc:PostalZone`, `${C_SELLER}/ram:PostalTradeAddress/ram:PostcodeCode`),
  "BT-40": field("Seller country code", "Ländercode des Verkäufers", `${SELLER}/cac:PostalAddress/cac:Country/cbc:IdentificationCode`, `${C_SELLER}/ram:PostalTradeAddress/ram:CountryID`),
  "BG-6": field("Seller contact", "Ansprechpartner beim Verkäufer", `${SELLER}/cac:Contact`, `${C_SELLER}/ram:DefinedTradeContact`),
  "BT-41": field("Seller contact name", "Name des Ansprechpartners beim Verkäufer", `${SELLER}/cac:Contact/cbc:Name`, `${C_SELLER}/ram:DefinedTradeContact/ram:PersonName`),
  "BT-42": field("Seller contact phone number", "Telefonnummer des Ansprechpartners beim Verkäufer", `${SELLER}/cac:Contact/cbc:Telephone`, `${C_SELLER}/ram:DefinedTradeContact/ram:TelephoneUniversalCommunication/ram:CompleteNumber`),
  "BT-43": field("Seller contact email address", "E-Mail-Adresse des Ansprechpartners beim Verkäufer", `${SELLER}/cac:Contact/cbc:ElectronicMail`, `${C_SELLER}/ram:DefinedTradeContact/ram:EmailURIUniversalCommunication/ram:URIID`),

  "BT-44": field("Buyer name", "Name des Käufers", `${BUYER}/cac:PartyLegalEntity/cbc:RegistrationName`, `${C_BUYER}/ram:Name`),
  "BT-45": field("Buyer trading name", "Handelsname des Käufers", `${BUYER}/cac:PartyName/cbc:Name`, `${C_BUYER}/ram:SpecifiedLegalOrganization/ram:TradingBusinessName`),
  "BT-46": field("Buyer identifier", "Kennung des Käufers", `${BUYER}/cac:PartyIdentification/cbc:ID`, `${C_BUYER}/ram:ID`),
  "BT-47": field("Buyer registration number", "Registrierungsnummer des Käufers", `${BUYER}/cac:PartyLegalEntity/cbc:CompanyID`, `${C_BUYER}/ram:SpecifiedLegalOrganization/ram:ID`),
  "BT-48": field("Buyer VAT ID", "USt-IdNr. des Käufers", `${BUYER}/cac:PartyTaxScheme[cac:TaxScheme/cbc:ID="VAT"]/cbc:CompanyID`, `${C_BUYER}/ram:SpecifiedTaxRegistration/ram:ID[@schemeID="VA"]`),
  "BT-49": field("Buyer electronic address", "Elektronische Adresse des Käufers", `${BUYER}/cbc:EndpointID`, `${C_BUYER}/ram:URIUniversalCommunication/ram:URIID`),
  "BG-8": field("Buyer address", "Anschrift des Käufers", `${BUYER}/cac:PostalAddress`, `${C_BUYER}/ram:PostalTradeAddress`),
  "BT-50": field("Buyer street", "Straße des Käufers", `${BUYER}/cac:PostalAddress/cbc:StreetName`, `${C_BUYER}/ram:PostalTradeAddress/ram:LineOne`),
  "BT-52": field("Buyer city", "Ort des Käufers", `${BUYER}/cac:PostalAddress/cbc:CityName`, `${C_BUYER}/ram:PostalTradeAddress/ram:CityName`),
  "BT-53": field("Buyer postcode", "Postleitzahl des Käufers", `${BUYER}/cac:PostalAddress/cbc:PostalZone`, `${C_BUYER}/ram:PostalTradeAddress/ram:PostcodeCode`),
  "BT-55": field("Buyer country code", "Ländercode des Käufers", `${BUYER}/cac:PostalAddress/cac:Country/cbc:IdentificationCode`, `${C_BUYER}/ram:PostalTradeAddress/ram:CountryID`),

  "BG-10": field("Payee", "Zahlungsempfänger", "cac:PayeeParty", `${SETTLEMENT}/ram:PayeeTradeParty`),
  "BT-59": field("Payee name", "Name des Zahlungsempfängers", "cac:PayeeParty/cac:PartyName/cbc:Name", `${SETTLEMENT}/ram:PayeeTradeParty/ram:Name`),
  "BT-60": field("Payee identifier", "Kennung des Zahlungsempfängers", "cac:PayeeParty/cac:PartyIdentification/cbc:ID", `${SETTLEMENT}/ram:PayeeTradeParty/ram:ID`),
  "BT-61": field("Payee registration number", "Registrierungsnummer des Zahlungsempfängers", "cac:PayeeParty/cac:PartyLegalEntity/cbc:CompanyID", `${SETTLEMENT}/ram:PayeeTradeParty/ram:SpecifiedLegalOrganization/ram:ID`),

  "BG-11": field("Seller tax representative", "Steuervertreter des Verkäufers", "cac:TaxRepresentativeParty", C_TAX_REP),
  "BT-62": field("Tax representative name", "Name des Steuervertreters", "cac:TaxRepresentativeParty/cac:PartyName/cbc:Name", `${C_TAX_REP}/ram:Name`),
  "BT-63": field("Tax representative VAT ID", "USt-IdNr. des Steuervertreters", 'cac:TaxRepresentativeParty/cac:PartyTaxScheme[cac:TaxScheme/cbc:ID="VAT"]/cbc:CompanyID', `${C_TAX_REP}/ram:SpecifiedTaxRegistration/ram:ID[@schemeID="VA"]`),
  "BG-12": field("Tax representative address", "Anschrift des Steuervertreters", "cac:TaxRepresentativeParty/cac:PostalAddress", `${C_TAX_REP}/ram:PostalTradeAddress`),
  "BT-69": field("Tax representative country code", "Ländercode des Steuervertreters", "cac:TaxRepresentativeParty/cac:PostalAddress/cac:Country/cbc:IdentificationCode", `${C_TAX_REP}/ram:PostalTradeAddress/ram:CountryID`),

  "BT-71": field("Delivery location identifier", "Kennung des Lieferorts", "cac:Delivery/cac:DeliveryLocation/cbc:ID", `${C_SHIP_TO}/ram:GlobalID`),
  "BT-72": field("Delivery date", "Lieferdatum", "cac:Delivery/cbc:ActualDeliveryDate", `${DELIVERY}/ram:ActualDeliverySupplyChainEvent/ram:OccurrenceDateTime/udt:DateTimeString`),
  "BG-14": field("Invoicing period", "Abrechnungszeitraum", "cac:InvoicePeriod", `${SETTLEMENT}/ram:BillingSpecifiedPeriod`),
  "BT-73": field("Start of the invoicing period", "Beginn des Abrechnungszeitraums", "cac:InvoicePeriod/cbc:StartDate", `${SETTLEMENT}/ram:BillingSpecifiedPeriod/ram:StartDateTime/udt:DateTimeString`),
  "BT-74": field("End of the invoicing period", "Ende des Abrechnungszeitraums", "cac:InvoicePeriod/cbc:EndDate", `${SETTLEMENT}/ram:BillingSpecifiedPeriod/ram:EndDateTime/udt:DateTimeString`),
  "BG-15": field("Delivery address", "Lieferanschrift", "cac:Delivery/cac:DeliveryLocation/cac:Address", `${C_SHIP_TO}/ram:PostalTradeAddress`),
  "BT-77": field("Delivery city", "Ort der Lieferanschrift", "cac:Delivery/cac:DeliveryLocation/cac:Address/cbc:CityName", `${C_SHIP_TO}/ram:PostalTradeAddress/ram:CityName`),
  "BT-78": field("Delivery postcode", "Postleitzahl der Lieferanschrift", "cac:Delivery/cac:DeliveryLocation/cac:Address/cbc:PostalZone", `${C_SHIP_TO}/ram:PostalTradeAddress/ram:PostcodeCode`),
  "BT-80": field("Delivery country code", "Ländercode der Lieferanschrift", "cac:Delivery/cac:DeliveryLocation/cac:Address/cac:Country/cbc:IdentificationCode", `${C_SHIP_TO}/ram:PostalTradeAddress/ram:CountryID`),

  "BG-16": field("Payment details", "Zahlungsangaben", "cac:PaymentMeans", C_MEANS),
  "BT-81": field("Payment method code", "Code für die Zahlungsart", "cac:PaymentMeans/cbc:PaymentMeansCode", `${C_MEANS}/ram:TypeCode`),
  "BT-83": field("Payment reference", "Verwendungszweck", "cac:PaymentMeans/cbc:PaymentID", `${SETTLEMENT}/ram:PaymentReference`),
  "BG-17": field("Bank transfer", "Überweisung", "cac:PaymentMeans/cac:PayeeFinancialAccount", `${C_MEANS}/ram:PayeePartyCreditorFinancialAccount`),
  "BT-84": field("Payment account (IBAN)", "Zahlungskonto (IBAN)", "cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID", `${C_MEANS}/ram:PayeePartyCreditorFinancialAccount/ram:IBANID`),
  "BT-86": field("Bank of the payee (BIC)", "Bank des Zahlungsempfängers (BIC)", "cac:PaymentMeans/cac:PayeeFinancialAccount/cac:FinancialInstitutionBranch/cbc:ID", `${C_MEANS}/ram:PayeeSpecifiedCreditorFinancialInstitution/ram:BICID`),
  "BG-18": field("Payment card", "Zahlungskarte", "cac:PaymentMeans/cac:CardAccount", `${C_MEANS}/ram:ApplicableTradeSettlementFinancialCard`),
  "BT-87": field("Card number", "Kartennummer", "cac:PaymentMeans/cac:CardAccount/cbc:PrimaryAccountNumberID", `${C_MEANS}/ram:ApplicableTradeSettlementFinancialCard/ram:ID`),
  "BG-19": field("Direct debit", "Lastschrift", "cac:PaymentMeans/cac:PaymentMandate", C_MEANS),
  "BT-89": field("Mandate reference", "Mandatsreferenz", "cac:PaymentMeans/cac:PaymentMandate/cbc:ID", `${SETTLEMENT}/ram:SpecifiedTradePaymentTerms/ram:DirectDebitMandateID`),
  "BT-90": field("Creditor identifier", "Gläubiger-ID", `${SELLER}/cac:PartyIdentification/cbc:ID[@schemeID="SEPA"]`, `${SETTLEMENT}/ram:CreditorReferenceID`),
  "BT-91": field("Account to be debited (IBAN)", "Belastetes Konto (IBAN)", "cac:PaymentMeans/cac:PaymentMandate/cac:PayerFinancialAccount/cbc:ID", `${C_MEANS}/ram:PayerPartyDebtorFinancialAccount/ram:IBANID`),

  "BG-20": field("Document-level allowance", "Nachlass auf Rechnungsebene", ALLOWANCE, C_ALLOWANCE),
  "BT-92": field("Allowance amount", "Betrag des Nachlasses", `${ALLOWANCE}/cbc:Amount`, `${C_ALLOWANCE}/ram:ActualAmount`),
  "BT-93": field("Allowance base amount", "Grundbetrag des Nachlasses", `${ALLOWANCE}/cbc:BaseAmount`, `${C_ALLOWANCE}/ram:BasisAmount`),
  "BT-94": field("Allowance percentage", "Prozentsatz des Nachlasses", `${ALLOWANCE}/cbc:MultiplierFactorNumeric`, `${C_ALLOWANCE}/ram:CalculationPercent`),
  "BT-95": field("VAT category of the allowance", "Steuerkategorie des Nachlasses", `${ALLOWANCE}/cac:TaxCategory/cbc:ID`, `${C_ALLOWANCE}/ram:CategoryTradeTax/ram:CategoryCode`),
  "BT-96": field("VAT rate of the allowance", "Steuersatz des Nachlasses", `${ALLOWANCE}/cac:TaxCategory/cbc:Percent`, `${C_ALLOWANCE}/ram:CategoryTradeTax/ram:RateApplicablePercent`),
  "BT-97": field("Reason for the allowance", "Grund für den Nachlass", `${ALLOWANCE}/cbc:AllowanceChargeReason`, `${C_ALLOWANCE}/ram:Reason`),
  "BT-98": field("Reason code for the allowance", "Code für den Grund des Nachlasses", `${ALLOWANCE}/cbc:AllowanceChargeReasonCode`, `${C_ALLOWANCE}/ram:ReasonCode`),
  "BG-21": field("Document-level charge", "Zuschlag auf Rechnungsebene", CHARGE, C_CHARGE),
  "BT-99": field("Charge amount", "Betrag des Zuschlags", `${CHARGE}/cbc:Amount`, `${C_CHARGE}/ram:ActualAmount`),
  "BT-100": field("Charge base amount", "Grundbetrag des Zuschlags", `${CHARGE}/cbc:BaseAmount`, `${C_CHARGE}/ram:BasisAmount`),
  "BT-101": field("Charge percentage", "Prozentsatz des Zuschlags", `${CHARGE}/cbc:MultiplierFactorNumeric`, `${C_CHARGE}/ram:CalculationPercent`),
  "BT-102": field("VAT category of the charge", "Steuerkategorie des Zuschlags", `${CHARGE}/cac:TaxCategory/cbc:ID`, `${C_CHARGE}/ram:CategoryTradeTax/ram:CategoryCode`),
  "BT-103": field("VAT rate of the charge", "Steuersatz des Zuschlags", `${CHARGE}/cac:TaxCategory/cbc:Percent`, `${C_CHARGE}/ram:CategoryTradeTax/ram:RateApplicablePercent`),
  "BT-104": field("Reason for the charge", "Grund für den Zuschlag", `${CHARGE}/cbc:AllowanceChargeReason`, `${C_CHARGE}/ram:Reason`),
  "BT-105": field("Reason code for the charge", "Code für den Grund des Zuschlags", `${CHARGE}/cbc:AllowanceChargeReasonCode`, `${C_CHARGE}/ram:ReasonCode`),

  "BT-106": field("Sum of line net amounts", "Summe der Nettobeträge der Positionen", "cac:LegalMonetaryTotal/cbc:LineExtensionAmount", `${C_SUMS}/ram:LineTotalAmount`),
  "BT-107": field("Sum of allowances", "Summe der Nachlässe", "cac:LegalMonetaryTotal/cbc:AllowanceTotalAmount", `${C_SUMS}/ram:AllowanceTotalAmount`),
  "BT-108": field("Sum of charges", "Summe der Zuschläge", "cac:LegalMonetaryTotal/cbc:ChargeTotalAmount", `${C_SUMS}/ram:ChargeTotalAmount`),
  "BT-109": field("Total without VAT", "Gesamtbetrag ohne Umsatzsteuer", "cac:LegalMonetaryTotal/cbc:TaxExclusiveAmount", `${C_SUMS}/ram:TaxBasisTotalAmount`),
  "BT-110": field("Total VAT", "Gesamtbetrag der Umsatzsteuer", "cac:TaxTotal/cbc:TaxAmount", `${C_SUMS}/ram:TaxTotalAmount`),
  "BT-111": field("Total VAT in accounting currency", "Gesamtbetrag der Umsatzsteuer in Abrechnungswährung", "cac:TaxTotal/cbc:TaxAmount", `${C_SUMS}/ram:TaxTotalAmount`),
  "BT-112": field("Total with VAT", "Gesamtbetrag mit Umsatzsteuer", "cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount", `${C_SUMS}/ram:GrandTotalAmount`),
  "BT-113": field("Amount already paid", "Bereits gezahlter Betrag", "cac:LegalMonetaryTotal/cbc:PrepaidAmount", `${C_SUMS}/ram:TotalPrepaidAmount`),
  "BT-114": field("Rounding amount", "Rundungsbetrag", "cac:LegalMonetaryTotal/cbc:PayableRoundingAmount", `${C_SUMS}/ram:RoundingAmount`),
  "BT-115": field("Amount due", "Fälliger Betrag", "cac:LegalMonetaryTotal/cbc:PayableAmount", `${C_SUMS}/ram:DuePayableAmount`),

  "BG-23": field("VAT breakdown", "Umsatzsteueraufschlüsselung", SUBTOTAL, C_VAT),
  "BT-116": field("Taxable amount", "Steuerbasisbetrag", `${SUBTOTAL}/cbc:TaxableAmount`, `${C_VAT}/ram:BasisAmount`),
  "BT-117": field("VAT amount", "Steuerbetrag", `${SUBTOTAL}/cbc:TaxAmount`, `${C_VAT}/ram:CalculatedAmount`),
  "BT-118": field("VAT category", "Steuerkategorie", `${SUBTOTAL}/cac:TaxCategory/cbc:ID`, `${C_VAT}/ram:CategoryCode`),
  "BT-119": field("VAT rate", "Steuersatz", `${SUBTOTAL}/cac:TaxCategory/cbc:Percent`, `${C_VAT}/ram:RateApplicablePercent`),
  "BT-120": field("Reason for the VAT exemption", "Grund für die Steuerbefreiung", `${SUBTOTAL}/cac:TaxCategory/cbc:TaxExemptionReason`, `${C_VAT}/ram:ExemptionReason`),
  "BT-121": field("Reason code for the VAT exemption", "Code für den Grund der Steuerbefreiung", `${SUBTOTAL}/cac:TaxCategory/cbc:TaxExemptionReasonCode`, `${C_VAT}/ram:ExemptionReasonCode`),

  "BG-24": field("Supporting document", "Rechnungsbegründende Unterlage", "cac:AdditionalDocumentReference", `${AGREEMENT}/ram:AdditionalReferencedDocument`),
  "BT-122": field("Supporting document reference", "Kennung der Unterlage", "cac:AdditionalDocumentReference/cbc:ID", `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="916"]/ram:IssuerAssignedID`),
  "BT-123": field("Supporting document description", "Beschreibung der Unterlage", "cac:AdditionalDocumentReference/cbc:DocumentDescription", `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="916"]/ram:Name`),
  "BT-124": field("Link to the document", "Link zur Unterlage", "cac:AdditionalDocumentReference/cac:Attachment/cac:ExternalReference/cbc:URI", `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="916"]/ram:URIID`),
  "BT-125": field("Attached file", "Angehängte Datei", "cac:AdditionalDocumentReference/cac:Attachment/cbc:EmbeddedDocumentBinaryObject", `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="916"]/ram:AttachmentBinaryObject`),

  "BG-25": field("Invoice line", "Rechnungsposition", LINE, C_LINE),
  "BT-126": field("Line number", "Kennung der Rechnungsposition", `${LINE}/cbc:ID`, `${C_LINE_DOC}/ram:LineID`),
  "BT-127": field("Line note", "Bemerkung zur Rechnungsposition", `${LINE}/cbc:Note`, `${C_LINE_DOC}/ram:IncludedNote/ram:Content`),
  "BT-128": field("Line object identifier", "Objektkennung der Rechnungsposition", `${LINE}/cac:DocumentReference/cbc:ID`, `${C_LINE_SETTLEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="130"]/ram:IssuerAssignedID`),
  "BT-129": field("Quantity", "Menge", `${LINE}/cbc:InvoicedQuantity`, `${C_LINE}/ram:SpecifiedLineTradeDelivery/ram:BilledQuantity`),
  "BT-130": field("Unit of measure", "Einheit der Menge", `${LINE}/cbc:InvoicedQuantity/@unitCode`, `${C_LINE}/ram:SpecifiedLineTradeDelivery/ram:BilledQuantity/@unitCode`),
  "BT-131": field("Line net amount", "Nettobetrag der Rechnungsposition", `${LINE}/cbc:LineExtensionAmount`, `${C_LINE_SETTLEMENT}/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount`),
  "BT-132": field("Order line number", "Nummer der Bestellposition", `${LINE}/cac:OrderLineReference/cbc:LineID`, `${C_LINE_AGREEMENT}/ram:BuyerOrderReferencedDocument/ram:LineID`),
  "BG-26": field("Invoice line period", "Zeitraum der Rechnungsposition", `${LINE}/cac:InvoicePeriod`, `${C_LINE_SETTLEMENT}/ram:BillingSpecifiedPeriod`),
  "BT-134": field("Start of the line period", "Beginn des Zeitraums der Rechnungsposition", `${LINE}/cac:InvoicePeriod/cbc:StartDate`, `${C_LINE_SETTLEMENT}/ram:BillingSpecifiedPeriod/ram:StartDateTime/udt:DateTimeString`),
  "BT-135": field("End of the line period", "Ende des Zeitraums der Rechnungsposition", `${LINE}/cac:InvoicePeriod/cbc:EndDate`, `${C_LINE_SETTLEMENT}/ram:BillingSpecifiedPeriod/ram:EndDateTime/udt:DateTimeString`),
  "BG-27": field("Line allowance", "Nachlass auf Positionsebene", LINE_ALLOWANCE, C_LINE_ALLOWANCE),
  "BT-136": field("Line allowance amount", "Betrag des Nachlasses auf Positionsebene", `${LINE_ALLOWANCE}/cbc:Amount`, `${C_LINE_ALLOWANCE}/ram:ActualAmount`),
  "BT-137": field("Line allowance base amount", "Grundbetrag des Nachlasses auf Positionsebene", `${LINE_ALLOWANCE}/cbc:BaseAmount`, `${C_LINE_ALLOWANCE}/ram:BasisAmount`),
  "BT-138": field("Line allowance percentage", "Prozentsatz des Nachlasses auf Positionsebene", `${LINE_ALLOWANCE}/cbc:MultiplierFactorNumeric`, `${C_LINE_ALLOWANCE}/ram:CalculationPercent`),
  "BT-139": field("Reason for the line allowance", "Grund für den Nachlass auf Positionsebene", `${LINE_ALLOWANCE}/cbc:AllowanceChargeReason`, `${C_LINE_ALLOWANCE}/ram:Reason`),
  "BT-140": field("Reason code for the line allowance", "Code für den Grund des Nachlasses auf Positionsebene", `${LINE_ALLOWANCE}/cbc:AllowanceChargeReasonCode`, `${C_LINE_ALLOWANCE}/ram:ReasonCode`),
  "BG-28": field("Line charge", "Zuschlag auf Positionsebene", LINE_CHARGE, C_LINE_CHARGE),
  "BT-141": field("Line charge amount", "Betrag des Zuschlags auf Positionsebene", `${LINE_CHARGE}/cbc:Amount`, `${C_LINE_CHARGE}/ram:ActualAmount`),
  "BT-142": field("Line charge base amount", "Grundbetrag des Zuschlags auf Positionsebene", `${LINE_CHARGE}/cbc:BaseAmount`, `${C_LINE_CHARGE}/ram:BasisAmount`),
  "BT-143": field("Line charge percentage", "Prozentsatz des Zuschlags auf Positionsebene", `${LINE_CHARGE}/cbc:MultiplierFactorNumeric`, `${C_LINE_CHARGE}/ram:CalculationPercent`),
  "BT-144": field("Reason for the line charge", "Grund für den Zuschlag auf Positionsebene", `${LINE_CHARGE}/cbc:AllowanceChargeReason`, `${C_LINE_CHARGE}/ram:Reason`),
  "BT-145": field("Reason code for the line charge", "Code für den Grund des Zuschlags auf Positionsebene", `${LINE_CHARGE}/cbc:AllowanceChargeReasonCode`, `${C_LINE_CHARGE}/ram:ReasonCode`),
  "BT-146": field("Net price", "Nettopreis", `${LINE}/cac:Price/cbc:PriceAmount`, `${C_LINE_AGREEMENT}/ram:NetPriceProductTradePrice/ram:ChargeAmount`),
  "BT-147": field("Discount on the price", "Nachlass auf den Preis", `${LINE}/cac:Price/cac:AllowanceCharge/cbc:Amount`, `${C_LINE_AGREEMENT}/ram:GrossPriceProductTradePrice/ram:AppliedTradeAllowanceCharge/ram:ActualAmount`),
  "BT-148": field("Gross price", "Bruttopreis", `${LINE}/cac:Price/cac:AllowanceCharge/cbc:BaseAmount`, `${C_LINE_AGREEMENT}/ram:GrossPriceProductTradePrice/ram:ChargeAmount`),
  "BT-149": field("Price base quantity", "Basismenge zum Preis", `${LINE}/cac:Price/cbc:BaseQuantity`, `${C_LINE_AGREEMENT}/ram:NetPriceProductTradePrice/ram:BasisQuantity`),
  "BT-150": field("Unit of the price base quantity", "Einheit der Basismenge", `${LINE}/cac:Price/cbc:BaseQuantity/@unitCode`, `${C_LINE_AGREEMENT}/ram:NetPriceProductTradePrice/ram:BasisQuantity/@unitCode`),
  "BT-151": field("VAT category of the line", "Steuerkategorie der Rechnungsposition", `${LINE}/cac:Item/cac:ClassifiedTaxCategory/cbc:ID`, `${C_LINE_SETTLEMENT}/ram:ApplicableTradeTax/ram:CategoryCode`),
  "BT-152": field("VAT rate of the line", "Steuersatz der Rechnungsposition", `${LINE}/cac:Item/cac:ClassifiedTaxCategory/cbc:Percent`, `${C_LINE_SETTLEMENT}/ram:ApplicableTradeTax/ram:RateApplicablePercent`),
  "BT-153": field("Item name", "Artikelname", `${LINE}/cac:Item/cbc:Name`, `${C_PRODUCT}/ram:Name`),
  "BT-157": field("Standard item number", "Standardisierte Artikelnummer", `${LINE}/cac:Item/cac:StandardItemIdentification/cbc:ID`, `${C_PRODUCT}/ram:GlobalID`),
  "BT-158": field("Item classification", "Artikelklassifizierung", `${LINE}/cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode`, `${C_PRODUCT}/ram:DesignatedProductClassification/ram:ClassCode`),
  "BT-159": field("Country of origin", "Herkunftsland", `${LINE}/cac:Item/cac:OriginCountry/cbc:IdentificationCode`, `${C_PRODUCT}/ram:OriginTradeCountry/ram:ID`),
  "BG-32": field("Item attribute", "Artikelattribut", `${LINE}/cac:Item/cac:AdditionalItemProperty`, `${C_PRODUCT}/ram:ApplicableProductCharacteristic`),
  "BT-160": field("Attribute name", "Name des Artikelattributs", `${LINE}/cac:Item/cac:AdditionalItemProperty/cbc:Name`, `${C_PRODUCT}/ram:ApplicableProductCharacteristic/ram:Description`),
  "BT-161": field("Attribute value", "Wert des Artikelattributs", `${LINE}/cac:Item/cac:AdditionalItemProperty/cbc:Value`, `${C_PRODUCT}/ram:ApplicableProductCharacteristic/ram:Value`),

  // Only in the XRechnung extension.
  "BG-DEX-01": field("Sub-line", "Unterposition", SUBLINE),
  "BG-DEX-06": field("VAT details of the sub-line", "Umsatzsteuerangaben der Unterposition", `${SUBLINE}/cac:Item/cac:ClassifiedTaxCategory`),
  "BG-DEX-09": field("Third-party payment", "Zahlung durch Dritte", "cac:PrepaidPayment"),
  "BT-DEX-001": field("Type of the third-party payment", "Art der Zahlung durch Dritte", "cac:PrepaidPayment/cbc:ID"),
  "BT-DEX-002": field("Amount of the third-party payment", "Betrag der Zahlung durch Dritte", "cac:PrepaidPayment/cbc:PaidAmount"),
  "BT-DEX-003": field("Description of the third-party payment", "Beschreibung der Zahlung durch Dritte", "cac:PrepaidPayment/cbc:InstructionID"),

  // Only in the ZUGFeRD profile EXTENDED.
  "BT-X-5": field("Coded note", "Codierte Bemerkung zur Rechnung", undefined, `${DOC}/ram:IncludedNote/ram:ContentCode`),
  "BT-X-8": field("Line type", "Art der Rechnungsposition", undefined, `${C_LINE_DOC}/ram:LineStatusReasonCode`),
  "BT-X-9": field("Coded line note", "Codierte Bemerkung zur Rechnungsposition", undefined, `${C_LINE_DOC}/ram:IncludedNote/ram:ContentCode`),
  "BT-X-10": field("Subject code of the line note", "Betreffcode der Bemerkung zur Rechnungsposition", undefined, `${C_LINE_DOC}/ram:IncludedNote/ram:SubjectCode`),
  "BT-X-11": field("Attribute code", "Code des Artikelattributs", undefined, `${C_PRODUCT}/ram:ApplicableProductCharacteristic/ram:TypeCode`),
  "BT-X-12": field("Measured attribute value", "Messwert des Artikelattributs", undefined, `${C_PRODUCT}/ram:ApplicableProductCharacteristic/ram:ValueMeasure`),
  "BG-X-42": field("Logistics service fee", "Logistikkosten", undefined, C_FEE),
  "BT-X-272": field("Logistics service fee amount", "Betrag der Logistikkosten", undefined, `${C_FEE}/ram:AppliedAmount`),
  "BT-X-273": field("VAT category of the logistics service fee", "Steuerkategorie der Logistikkosten", undefined, `${C_FEE}/ram:AppliedTradeTax/ram:CategoryCode`),
  "BT-X-274": field("VAT rate of the logistics service fee", "Steuersatz der Logistikkosten", undefined, `${C_FEE}/ram:AppliedTradeTax/ram:RateApplicablePercent`),
  "BT-18-1": field("Scheme of the invoiced object identifier", "Schema der Kennung des abgerechneten Objekts", 'cac:AdditionalDocumentReference[cbc:DocumentTypeCode="130"]/cbc:ID/@schemeID', `${AGREEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="130"]/ram:ReferenceTypeCode`),
  "BT-29-1": field("Scheme of the seller identifier", "Schema der Kennung des Verkäufers", `${SELLER}/cac:PartyIdentification/cbc:ID/@schemeID`, `${C_SELLER}/ram:GlobalID/@schemeID`),
  "BT-46-1": field("Scheme of the buyer identifier", "Schema der Kennung des Käufers", `${BUYER}/cac:PartyIdentification/cbc:ID/@schemeID`, `${C_BUYER}/ram:GlobalID/@schemeID`),
  "BT-60-1": field("Scheme of the payee identifier", "Schema der Kennung des Zahlungsempfängers", "cac:PayeeParty/cac:PartyIdentification/cbc:ID/@schemeID", `${SETTLEMENT}/ram:PayeeTradeParty/ram:GlobalID/@schemeID`),
  "BT-128-1": field("Scheme of the line object identifier", "Schema der Objektkennung der Rechnungsposition", `${LINE}/cac:DocumentReference/cbc:ID/@schemeID`, `${C_LINE_SETTLEMENT}/ram:AdditionalReferencedDocument[ram:TypeCode="130"]/ram:ReferenceTypeCode`),

  "indicator": field("Allowance or charge on the whole invoice", "Nachlass oder Zuschlag auf Rechnungsebene", "cac:AllowanceCharge/cbc:ChargeIndicator", `${SETTLEMENT}/ram:SpecifiedTradeAllowanceCharge/ram:ChargeIndicator/udt:Indicator`),
  "line-indicator": field("Allowance or charge on an invoice line", "Nachlass oder Zuschlag auf Positionsebene", `${LINE}/cac:AllowanceCharge/cbc:ChargeIndicator`, `${C_LINE_SETTLEMENT}/ram:SpecifiedTradeAllowanceCharge/ram:ChargeIndicator/udt:Indicator`),
  "price-indicator": field("Discount on the gross price", "Nachlass auf den Bruttopreis", `${LINE}/cac:Price/cac:AllowanceCharge/cbc:ChargeIndicator`, `${C_LINE_AGREEMENT}/ram:GrossPriceProductTradePrice/ram:AppliedTradeAllowanceCharge/ram:ChargeIndicator/udt:Indicator`),

  "reference-type": field("Type of a document reference on an invoice line", "Art eines Dokumentverweises bei einer Rechnungsposition", `${LINE}/cac:DocumentReference/cbc:DocumentTypeCode`, `${C_LINE_SETTLEMENT}/ram:AdditionalReferencedDocument/ram:TypeCode`),
  "gross-quantity": field("Base quantity of the gross price", "Basismenge zum Bruttopreis", undefined, `${C_LINE_AGREEMENT}/ram:GrossPriceProductTradePrice/ram:BasisQuantity`),
  "net-quantity": field("Base quantity of the net price", "Basismenge zum Nettopreis", undefined, `${C_LINE_AGREEMENT}/ram:NetPriceProductTradePrice/ram:BasisQuantity`),
  "tax-id": field("Tax IDs of all parties other than sellers and manufacturers", "Steuerliche Kennungen aller Beteiligten außer Verkäufer und Hersteller", undefined, "//ram:SpecifiedTaxRegistration/ram:ID/@schemeID"),

  "currency": field("Currency of the amounts", "Währung der Beträge", "//@currencyID"),
  "vat-currency": field("Currency of the total VAT", "Währung des Gesamtbetrags der Umsatzsteuer", undefined, `${C_SUMS}/ram:TaxTotalAmount/@currencyID`),

  "BT-X-304": field("Number of the parent line", "Kennung der übergeordneten Position", undefined, `${C_LINE_DOC}/ram:ParentLineID`),
  "BT-X-617": field("Type of the gross price", "Art des Bruttopreises", undefined, `${C_LINE_AGREEMENT}/ram:GrossPriceProductTradePrice/ram:TypeCode`),
  "BT-X-618": field("Type of the net price", "Art des Nettopreises", undefined, `${C_LINE_AGREEMENT}/ram:NetPriceProductTradePrice/ram:TypeCode`),
}

/** Fields of rules whose official message names none, or names a wrong one. */
const fieldsOfRule: Record<string, ReadonlyArray<string>> = {
  "BR-51": ["BT-87"],
  "BR-CL-01": ["BT-3"],
  "BR-CL-03": ["currency", "vat-currency"],
  "BR-CL-04": ["BT-5"],
  "BR-CL-05": ["BT-6"],
  "BR-CL-06": ["BT-8"],
  "BR-CL-07": ["BT-18-1", "BT-128-1"],
  "BR-CL-08": ["BT-21"],
  "BR-CL-10": ["BT-29-1", "BT-46-1", "BT-60-1"],
  "BR-CL-11": ["BT-30", "BT-47", "BT-61"],
  "BR-CL-13": ["BT-158"],
  "BR-CL-14": ["BT-40", "BT-55", "BT-69", "BT-80"],
  "BR-CL-15": ["BT-159"],
  "BR-CL-16": ["BT-81"],
  "BR-CL-17": ["BT-95", "BT-102", "BT-118"],
  "BR-CL-18": ["BT-151"],
  "BR-CL-19": ["BT-98", "BT-140"],
  "BR-CL-20": ["BT-105", "BT-145"],
  "BR-CL-21": ["BT-157"],
  "BR-CL-22": ["BT-121"],
  "BR-CL-23": ["BT-130", "BT-150"],
  "BR-CL-24": ["BT-125"],
  "BR-CL-25": ["BT-34", "BT-49"],
  "BR-CL-26": ["BT-71"],
  "BR-DE-22": ["BT-125"],
  "BR-DEX-04": ["BT-29-1", "BT-46-1", "BT-60-1"],
  "BR-DEX-05": ["BT-30", "BT-47", "BT-61"],
  "BR-DEX-06": ["BT-157"],
  "BR-DEX-07": ["BT-34", "BT-49"],
  "BR-DEX-08": ["BT-71"],
  "BR-DEX-15": ["BT-X-304"],
  "BR-FXEXT-03": ["tax-id"],
  "BR-FXEXT-27": ["BT-X-11"],
  "BR-FXEXT-CII-DT-097a": ["BT-72"],
  "BR-TMP-3": ["gross-quantity", "net-quantity"],
  "BR-TMP-6": ["BT-2", "BT-7", "BT-9", "BT-26", "BT-72", "BT-73", "BT-74", "BT-134", "BT-135"],
  "BR-TMP-7": ["BT-2", "BT-7", "BT-9", "BT-26", "BT-72", "BT-73", "BT-74", "BT-134", "BT-135"],
  "PEPPOL-EN16931-R001": ["BT-23"],
  "PEPPOL-EN16931-R005": ["BT-5", "BT-6"],
  "PEPPOL-EN16931-R008": [],
  "PEPPOL-EN16931-R010": ["BT-49"],
  "PEPPOL-EN16931-R020": ["BT-34"],
  "PEPPOL-EN16931-R040": ["BT-92", "BT-93", "BT-94", "BT-99", "BT-100", "BT-101", "BT-136", "BT-137", "BT-138", "BT-141", "BT-142", "BT-143"],
  "PEPPOL-EN16931-R041": ["BT-93", "BT-94", "BT-100", "BT-101", "BT-137", "BT-138", "BT-142", "BT-143"],
  "PEPPOL-EN16931-R042": ["BT-93", "BT-94", "BT-100", "BT-101", "BT-137", "BT-138", "BT-142", "BT-143"],
  "PEPPOL-EN16931-R043": ["indicator", "line-indicator"],
  "PEPPOL-EN16931-R043-1": ["indicator", "line-indicator"],
  "PEPPOL-EN16931-R043-2": ["price-indicator"],
  "PEPPOL-EN16931-R044": ["price-indicator"],
  "PEPPOL-EN16931-R046": ["BT-146", "BT-147", "BT-148"],
  "PEPPOL-EN16931-R053": ["BT-5", "BT-110"],
  "PEPPOL-EN16931-R054": ["BT-6", "BT-111"],
  "PEPPOL-EN16931-R055": ["BT-110", "BT-111"],
  "PEPPOL-EN16931-R061": ["BT-89"],
  "PEPPOL-EN16931-R101": ["reference-type"],
  "PEPPOL-EN16931-R110": ["BT-73", "BT-134"],
  "PEPPOL-EN16931-R111": ["BT-74", "BT-135"],
  "PEPPOL-EN16931-R120": ["BT-129", "BT-131", "BT-136", "BT-141", "BT-146", "BT-149"],
  "PEPPOL-EN16931-R121": ["BT-149"],
  "PEPPOL-EN16931-R130": ["BT-130", "BT-150"],
}

/** The fields a rule is about, in the order of its message. */
export const fieldIds = ({ id, messages, fields }: { id: string; messages: ReadonlyArray<string>; fields?: ReadonlyArray<string> }): ReadonlyArray<string> =>
  fields ?? fieldsOfRule[id] ?? [...new Set((messages.join(" ").match(/\bB[TG]-(?:(?:DEX|X)-)?\d+/gi) ?? []).map((f) => f.toUpperCase()))].filter((f) => f in invoiceFields)

// Paths in the rules start at the root, which can be a credit note with other names, and may name conditions with other quotes.
const normalized = (path: string) => path.replace(/^\/(ubl:Invoice|cn:CreditNote|rsm:CrossIndustryInvoice)\//, "").replace("cac:CreditNoteLine", "cac:InvoiceLine").replace("cbc:CreditedQuantity", "cbc:InvoicedQuantity").replace("cbc:CreditNoteTypeCode", "cbc:InvoiceTypeCode").replace(/'/g, '"').replace(/\s+/g, "").replace(/normalize-space\(([^)]*)\)/g, "$1")
const byPath = new Map<string, string | null>()
for (const [id, { ubl, cii }] of Object.entries(invoiceFields))
  // Only fields with a number of EN 16931 are named in the texts of the syntax rules.
  for (const path of [ubl, cii]) if (path && /^B[TG]-/.test(id)) byPath.set(normalized(path), byPath.has(normalized(path)) ? null : id)

/** "Invoice number (BT-1)", or the name alone if the element has no number. */
export const fieldName = (id: string, locale: keyof Localized) => `${invoiceFields[id]!.name[locale]}${/^B[TG]-/.test(id) ? ` (${id})` : ""}`

/** The field at a path from the root, unless several share it. */
export const fieldAt = (path: string) => {
  const id = byPath.get(normalized(path))
  return id ? { id, name: invoiceFields[id]!.name } : undefined
}
