import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { calculateTotals, type CoreInvoiceInput, createInvoice, CREDIT_NOTE_CODES, formatPath, INVOICE_CODES, InvoiceInputError, type InvoiceInput, type InvoiceIssue, InvoiceRejectedError, type PeppolInvoiceInput, type Profile } from "../src/create.ts"
import { defaultRuleSource } from "#default-rules"
import { checkInput, Issues } from "../src/create/check.ts"
import { toCii } from "../src/create/cii.ts"
import { profileOf } from "../src/create/profiles.ts"
import { checkSyntax } from "../src/create/syntax.ts"
import { calculate } from "../src/create/totals.ts"
import { serialise } from "../src/create/tree.ts"
import { toUbl } from "../src/create/ubl.ts"
import * as Beleglint from "../src/effect.ts"
import { createValidator, NoMatchingRuleSet, validate } from "../src/index.ts"
import { peppolRules } from "../src/peppol.ts"
import { readInvoice } from "../src/read.ts"
import { parseXmlDocument, type Element } from "../src/xml.ts"
import { card, cash, core, directDebit, full, minimal, peppol, peppolFull, randomCoreInvoice, randomInvoice, randomPeppolInvoice } from "./helpers/invoices.ts"
import { rules } from "./helpers/peppol.ts"

const SYNTAXES = ["ubl", "cii"] as const

type Path = ReadonlyArray<string | number>
/** A copy of `value` with one field replaced; undefined removes it. */
const set = (value: any, path: Path, to: unknown): any => {
  const [key, ...rest] = path
  const copy = Array.isArray(value) ? [...value] : { ...value }
  copy[key!] = rest.length ? set(copy[key!], rest, to) : to
  return copy
}
const parse = (path: string): Path => path.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p))

const inputIssues = (input: unknown, profile?: Profile): ReadonlyArray<InvoiceIssue> => {
  try {
    calculateTotals(input as InvoiceInput, profile && { profile })
  } catch (error) {
    if (error instanceof InvoiceInputError) return error.issues
    throw error
  }
  return []
}
const brief = (issues: ReadonlyArray<InvoiceIssue>) => issues.map((i) => `${formatPath(i.path)} ${i.ruleId ?? "-"}`)

describe("createInvoice()", () => {
  for (const syntax of SYNTAXES)
    it.each([
      ["minimal", minimal],
      ["full", full],
      ["direct debit", directDebit],
      ["cash", cash],
      ["card", card],
    ])(`writes a valid ${syntax} invoice and credit note: %s`, async (_, input) => {
      for (const typeCode of [input.typeCode ?? "380", "381"] as const) {
        const { report, issues } = await createInvoice({ ...input, typeCode }, { syntax })
        expect(report).toMatchObject({ valid: true, complete: true, ruleSet: { id: `xrechnung-${syntax === "cii" ? "cii" : typeCode === "381" ? "ubl-creditnote" : "ubl-invoice"}` } })
        expect(issues).toEqual([])
      }
    })

  // The conformance harness checks more of these, also with KoSIT.
  it("writes valid invoices from random input", async () => {
    for (let seed = 1; seed <= 30; seed++) for (const syntax of SYNTAXES) await createInvoice(randomInvoice(seed, syntax), { syntax })
  }, 30_000)

  it("skips the rules with validate: false", async () => {
    const created = await createInvoice(minimal, { syntax: "ubl", validate: false })
    expect(created.report).toBeUndefined()
    expect(created.xml).toBe((await createInvoice(minimal, { syntax: "ubl" })).xml)
  })

  it("rejects a report that is not complete", async () => {
    const { report } = await createInvoice(minimal, { syntax: "ubl" })
    const validator = { validate: async () => ({ ...report!, complete: false }) }
    await expect(createInvoice(minimal, { syntax: "ubl", validator })).rejects.toBeInstanceOf(InvoiceRejectedError)
  })

  it("asks for the syntax", async () => {
    await expect(createInvoice(minimal, undefined as never)).rejects.toThrow(/syntax/)
  })

  it("keeps text as it is", async () => {
    const note = 'a < b & "c" > d\n  Zeile 2 ]]> \u{1F600}'
    for (const syntax of SYNTAXES) {
      const { xml } = await createInvoice({ ...minimal, notes: [note] }, { syntax })
      expect(read(xml, syntax === "ubl" ? "Note" : "ExchangedDocument/IncludedNote/Content")).toBe(note)
    }
  })
})

// ---------------------------------------------------------------------------------------------

/** Text at a path of local names, e.g. "InvoiceLine[2]/Price/PriceAmount/@currencyID". */
const read = (xml: string, path: string): string | undefined => {
  let element: Element | undefined = parseXmlDocument(xml).documentElement!
  for (const step of path.split("/")) {
    if (step.startsWith("@")) return element.getAttribute(step.slice(1)) ?? undefined
    const [, name, index] = /^(\w+)(?:\[(\d+)\])?$/.exec(step)!
    element = element.children.filter((c) => c.localName === name)[Number(index ?? 1) - 1]
    if (!element) return undefined
  }
  return element.textContent!
}

const A = "SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement"
const D = "SupplyChainTradeTransaction/ApplicableHeaderTradeDelivery"
const S = "SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement"
const L = "SupplyChainTradeTransaction/IncludedSupplyChainTradeLineItem"
const T = `${A}/SellerTaxRepresentativeTradeParty`
const P = `${S}/PayeeTradeParty`
const SP = "AccountingSupplierParty/Party"
const BP = "AccountingCustomerParty/Party"

const addressFields = (field: string, ubl: string, cii: string): Array<[string, string, string]> => [
  [`${field}.line1`, `${ubl}/StreetName`, `${cii}/LineOne`],
  [`${field}.line2`, `${ubl}/AdditionalStreetName`, `${cii}/LineTwo`],
  [`${field}.line3`, `${ubl}/AddressLine/Line`, `${cii}/LineThree`],
  [`${field}.postalCode`, `${ubl}/PostalZone`, `${cii}/PostcodeCode`],
  [`${field}.city`, `${ubl}/CityName`, `${cii}/CityName`],
  [`${field}.subdivision`, `${ubl}/CountrySubentity`, `${cii}/CountrySubDivisionName`],
  [`${field}.country`, `${ubl}/Country/IdentificationCode`, `${cii}/CountryID`],
]
const partyFields = (field: string, ubl: string, cii: string): Array<[string, string, string]> => [
  [`${field}.name`, `${ubl}/PartyLegalEntity/RegistrationName`, `${cii}/Name`],
  [`${field}.tradingName`, `${ubl}/PartyName/Name`, `${cii}/SpecifiedLegalOrganization/TradingBusinessName`],
  [`${field}.vatId`, `${ubl}/PartyTaxScheme/CompanyID`, `${cii}/SpecifiedTaxRegistration/ID`],
  [`${field}.registrationId.value`, `${ubl}/PartyLegalEntity/CompanyID`, `${cii}/SpecifiedLegalOrganization/ID`],
  [`${field}.registrationId.scheme`, `${ubl}/PartyLegalEntity/CompanyID/@schemeID`, `${cii}/SpecifiedLegalOrganization/ID/@schemeID`],
  [`${field}.electronicAddress.value`, `${ubl}/EndpointID`, `${cii}/URIUniversalCommunication/URIID`],
  [`${field}.electronicAddress.scheme`, `${ubl}/EndpointID/@schemeID`, `${cii}/URIUniversalCommunication/URIID/@schemeID`],
  [`${field}.contact.name`, `${ubl}/Contact/Name`, `${cii}/DefinedTradeContact/PersonName`],
  [`${field}.contact.phone`, `${ubl}/Contact/Telephone`, `${cii}/DefinedTradeContact/TelephoneUniversalCommunication/CompleteNumber`],
  [`${field}.contact.email`, `${ubl}/Contact/ElectronicMail`, `${cii}/DefinedTradeContact/EmailURIUniversalCommunication/URIID`],
  ...addressFields(`${field}.address`, `${ubl}/PostalAddress`, `${cii}/PostalTradeAddress`),
]
const adjustmentFields = (field: string, ubl: string, cii: string): Array<[string, string, string]> => [
  [`${field}.reason`, `${ubl}/AllowanceChargeReason`, `${cii}/Reason`],
  [`${field}.reasonCode`, `${ubl}/AllowanceChargeReasonCode`, `${cii}/ReasonCode`],
]

/** Where EN 16931 puts each field, written down independently of the writers. */
const FULL_FIELDS: ReadonlyArray<readonly [field: string, ubl: string, cii: string]> = [
  ["number", "ID", "ExchangedDocument/ID"],
  ["issueDate", "IssueDate", "ExchangedDocument/IssueDateTime/DateTimeString"],
  ["typeCode", "InvoiceTypeCode", "ExchangedDocument/TypeCode"],
  ["businessProcess", "ProfileID", "ExchangedDocumentContext/BusinessProcessSpecifiedDocumentContextParameter/ID"],
  ["taxPointDate", "TaxPointDate", `${S}/ApplicableTradeTax/TaxPointDate/DateString`],
  ["accountingReference", "AccountingCost", `${S}/ReceivableSpecifiedTradeAccountingAccount/ID`],
  ["currency", "DocumentCurrencyCode", `${S}/InvoiceCurrencyCode`],
  ["taxCurrency.currency", "TaxCurrencyCode", `${S}/TaxCurrencyCode`],
  ["taxCurrency.vat", "TaxTotal[2]/TaxAmount", `${S}/SpecifiedTradeSettlementHeaderMonetarySummation/TaxTotalAmount[2]`],
  ["buyerReference", "BuyerReference", `${A}/BuyerReference`],
  ["dueDate", "DueDate", `${S}/SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString`],
  ["paymentTerms", "PaymentTerms/Note", `${S}/SpecifiedTradePaymentTerms/Description`],
  ["notes.0", "Note", "ExchangedDocument/IncludedNote/Content"],
  ["notes.1", "Note[2]", "ExchangedDocument/IncludedNote[2]/Content"],
  ["orderReference", "OrderReference/ID", `${A}/BuyerOrderReferencedDocument/IssuerAssignedID`],
  ["salesOrderReference", "OrderReference/SalesOrderID", `${A}/SellerOrderReferencedDocument/IssuerAssignedID`],
  ["despatchAdviceReference", "DespatchDocumentReference/ID", `${D}/DespatchAdviceReferencedDocument/IssuerAssignedID`],
  ["receivingAdviceReference", "ReceiptDocumentReference/ID", `${D}/ReceivingAdviceReferencedDocument/IssuerAssignedID`],
  ["tenderReference", "OriginatorDocumentReference/ID", `${A}/AdditionalReferencedDocument[4]/IssuerAssignedID`],
  ["invoicedObject.value", "AdditionalDocumentReference[4]/ID", `${A}/AdditionalReferencedDocument[5]/IssuerAssignedID`],
  ["invoicedObject.scheme", "AdditionalDocumentReference[4]/ID/@schemeID", `${A}/AdditionalReferencedDocument[5]/ReferenceTypeCode`],
  ["contractReference", "ContractDocumentReference/ID", `${A}/ContractReferencedDocument/IssuerAssignedID`],
  ["projectReference", "ProjectReference/ID", `${A}/SpecifiedProcuringProject/ID`],
  ["precedingInvoices.0.number", "BillingReference/InvoiceDocumentReference/ID", `${S}/InvoiceReferencedDocument/IssuerAssignedID`],
  ["precedingInvoices.0.issueDate", "BillingReference/InvoiceDocumentReference/IssueDate", `${S}/InvoiceReferencedDocument/FormattedIssueDateTime/DateTimeString`],
  ...partyFields("seller", SP, `${A}/SellerTradeParty`),
  ["seller.taxNumber", `${SP}/PartyTaxScheme[2]/CompanyID`, `${A}/SellerTradeParty/SpecifiedTaxRegistration[2]/ID`],
  ["seller.legalInfo", `${SP}/PartyLegalEntity/CompanyLegalForm`, `${A}/SellerTradeParty/Description`],
  ["seller.identifiers.0.value", `${SP}/PartyIdentification/ID`, `${A}/SellerTradeParty/ID`],
  ["seller.identifiers.1.value", `${SP}/PartyIdentification[2]/ID`, `${A}/SellerTradeParty/GlobalID`],
  ["seller.identifiers.1.scheme", `${SP}/PartyIdentification[2]/ID/@schemeID`, `${A}/SellerTradeParty/GlobalID/@schemeID`],
  ...partyFields("buyer", BP, `${A}/BuyerTradeParty`),
  ["buyer.identifier.value", `${BP}/PartyIdentification/ID`, `${A}/BuyerTradeParty/GlobalID`],
  ["buyer.identifier.scheme", `${BP}/PartyIdentification/ID/@schemeID`, `${A}/BuyerTradeParty/GlobalID/@schemeID`],
  ["payee.name", "PayeeParty/PartyName/Name", `${P}/Name`],
  ["payee.identifier.value", "PayeeParty/PartyIdentification/ID", `${P}/GlobalID`],
  ["payee.identifier.scheme", "PayeeParty/PartyIdentification/ID/@schemeID", `${P}/GlobalID/@schemeID`],
  ["payee.registrationId.value", "PayeeParty/PartyLegalEntity/CompanyID", `${P}/SpecifiedLegalOrganization/ID`],
  ["payee.registrationId.scheme", "PayeeParty/PartyLegalEntity/CompanyID/@schemeID", `${P}/SpecifiedLegalOrganization/ID/@schemeID`],
  ["taxRepresentative.name", "TaxRepresentativeParty/PartyName/Name", `${T}/Name`],
  ["taxRepresentative.vatId", "TaxRepresentativeParty/PartyTaxScheme/CompanyID", `${T}/SpecifiedTaxRegistration/ID`],
  ...addressFields("taxRepresentative.address", "TaxRepresentativeParty/PostalAddress", `${T}/PostalTradeAddress`),
  ["delivery.date", "Delivery/ActualDeliveryDate", `${D}/ActualDeliverySupplyChainEvent/OccurrenceDateTime/DateTimeString`],
  ["delivery.name", "Delivery/DeliveryParty/PartyName/Name", `${D}/ShipToTradeParty/Name`],
  ["delivery.locationId.value", "Delivery/DeliveryLocation/ID", `${D}/ShipToTradeParty/GlobalID`],
  ["delivery.locationId.scheme", "Delivery/DeliveryLocation/ID/@schemeID", `${D}/ShipToTradeParty/GlobalID/@schemeID`],
  ...addressFields("delivery.address", "Delivery/DeliveryLocation/Address", `${D}/ShipToTradeParty/PostalTradeAddress`),
  ["period.start", "InvoicePeriod/StartDate", `${S}/BillingSpecifiedPeriod/StartDateTime/DateTimeString`],
  ["period.end", "InvoicePeriod/EndDate", `${S}/BillingSpecifiedPeriod/EndDateTime/DateTimeString`],
  ["payment.code", "PaymentMeans/PaymentMeansCode", `${S}/SpecifiedTradeSettlementPaymentMeans/TypeCode`],
  ["payment.iban", "PaymentMeans/PayeeFinancialAccount/ID", `${S}/SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID`],
  ["payment.bic", "PaymentMeans/PayeeFinancialAccount/FinancialInstitutionBranch/ID", `${S}/SpecifiedTradeSettlementPaymentMeans/PayeeSpecifiedCreditorFinancialInstitution/BICID`],
  ["payment.accountName", "PaymentMeans/PayeeFinancialAccount/Name", `${S}/SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/AccountName`],
  ["payment.reference", "PaymentMeans/PaymentID", `${S}/PaymentReference`],
  ["payment.text", "PaymentMeans/PaymentMeansCode/@name", `${S}/SpecifiedTradeSettlementPaymentMeans/Information`],
  ["payment.furtherAccounts.0.iban", "PaymentMeans[2]/PayeeFinancialAccount/ID", `${S}/SpecifiedTradeSettlementPaymentMeans[2]/PayeePartyCreditorFinancialAccount/IBANID`],
  ["payment.furtherAccounts.0.bic", "PaymentMeans[2]/PayeeFinancialAccount/FinancialInstitutionBranch/ID", `${S}/SpecifiedTradeSettlementPaymentMeans[2]/PayeeSpecifiedCreditorFinancialInstitution/BICID`],
  ["payment.furtherAccounts.0.accountName", "PaymentMeans[2]/PayeeFinancialAccount/Name", `${S}/SpecifiedTradeSettlementPaymentMeans[2]/PayeePartyCreditorFinancialAccount/AccountName`],
  ["payment.furtherAccounts.1.accountId", "PaymentMeans[3]/PayeeFinancialAccount/ID", `${S}/SpecifiedTradeSettlementPaymentMeans[3]/PayeePartyCreditorFinancialAccount/ProprietaryID`],
  ["payment.furtherAccounts.1.bic", "PaymentMeans[3]/PayeeFinancialAccount/FinancialInstitutionBranch/ID", `${S}/SpecifiedTradeSettlementPaymentMeans[3]/PayeeSpecifiedCreditorFinancialInstitution/BICID`],
  ["lines.0.id", "InvoiceLine/ID", `${L}/AssociatedDocumentLineDocument/LineID`],
  ["lines.0.name", "InvoiceLine/Item/Name", `${L}/SpecifiedTradeProduct/Name`],
  ["lines.0.description", "InvoiceLine/Item/Description", `${L}/SpecifiedTradeProduct/Description`],
  ["lines.0.quantity", "InvoiceLine/InvoicedQuantity", `${L}/SpecifiedLineTradeDelivery/BilledQuantity`],
  ["lines.0.unit", "InvoiceLine/InvoicedQuantity/@unitCode", `${L}/SpecifiedLineTradeDelivery/BilledQuantity/@unitCode`],
  ["lines.0.unitPrice", "InvoiceLine/Price/PriceAmount", `${L}/SpecifiedLineTradeAgreement/NetPriceProductTradePrice/ChargeAmount`],
  ["lines.0.grossPrice", "InvoiceLine/Price/AllowanceCharge/BaseAmount", `${L}/SpecifiedLineTradeAgreement/GrossPriceProductTradePrice/ChargeAmount`],
  ["lines.0.priceDiscount", "InvoiceLine/Price/AllowanceCharge/Amount", `${L}/SpecifiedLineTradeAgreement/GrossPriceProductTradePrice/AppliedTradeAllowanceCharge/ActualAmount`],
  ["lines.0.priceBaseQuantity", "InvoiceLine/Price/BaseQuantity", `${L}/SpecifiedLineTradeAgreement/NetPriceProductTradePrice/BasisQuantity`],
  ["lines.0.period.start", "InvoiceLine/InvoicePeriod/StartDate", `${L}/SpecifiedLineTradeSettlement/BillingSpecifiedPeriod/StartDateTime/DateTimeString`],
  ["lines.0.period.end", "InvoiceLine/InvoicePeriod/EndDate", `${L}/SpecifiedLineTradeSettlement/BillingSpecifiedPeriod/EndDateTime/DateTimeString`],
  ["lines.0.note", "InvoiceLine/Note", `${L}/AssociatedDocumentLineDocument/IncludedNote/Content`],
  ["lines.0.sellerItemId", "InvoiceLine/Item/SellersItemIdentification/ID", `${L}/SpecifiedTradeProduct/SellerAssignedID`],
  ["lines.0.buyerItemId", "InvoiceLine/Item/BuyersItemIdentification/ID", `${L}/SpecifiedTradeProduct/BuyerAssignedID`],
  ["lines.0.standardItemId.value", "InvoiceLine/Item/StandardItemIdentification/ID", `${L}/SpecifiedTradeProduct/GlobalID`],
  ["lines.0.standardItemId.scheme", "InvoiceLine/Item/StandardItemIdentification/ID/@schemeID", `${L}/SpecifiedTradeProduct/GlobalID/@schemeID`],
  ...[0, 1].flatMap((i): Array<[string, string, string]> => [
    [`lines.0.classifications.${i}.code`, `InvoiceLine/Item/CommodityClassification[${i + 1}]/ItemClassificationCode`, `${L}/SpecifiedTradeProduct/DesignatedProductClassification[${i + 1}]/ClassCode`],
    [`lines.0.classifications.${i}.list`, `InvoiceLine/Item/CommodityClassification[${i + 1}]/ItemClassificationCode/@listID`, `${L}/SpecifiedTradeProduct/DesignatedProductClassification[${i + 1}]/ClassCode/@listID`],
    [`lines.0.attributes.${i}.name`, `InvoiceLine/Item/AdditionalItemProperty[${i + 1}]/Name`, `${L}/SpecifiedTradeProduct/ApplicableProductCharacteristic[${i + 1}]/Description`],
    [`lines.0.attributes.${i}.value`, `InvoiceLine/Item/AdditionalItemProperty[${i + 1}]/Value`, `${L}/SpecifiedTradeProduct/ApplicableProductCharacteristic[${i + 1}]/Value`],
  ]),
  ["lines.0.classifications.0.listVersion", "InvoiceLine/Item/CommodityClassification/ItemClassificationCode/@listVersionID", `${L}/SpecifiedTradeProduct/DesignatedProductClassification/ClassCode/@listVersionID`],
  ["lines.0.originCountry", "InvoiceLine/Item/OriginCountry/IdentificationCode", `${L}/SpecifiedTradeProduct/OriginTradeCountry/ID`],
  ["lines.0.invoicedObject.value", "InvoiceLine/DocumentReference/ID", `${L}/SpecifiedLineTradeSettlement/AdditionalReferencedDocument/IssuerAssignedID`],
  ["lines.0.invoicedObject.scheme", "InvoiceLine/DocumentReference/ID/@schemeID", `${L}/SpecifiedLineTradeSettlement/AdditionalReferencedDocument/ReferenceTypeCode`],
  ["lines.0.accountingReference", "InvoiceLine/AccountingCost", `${L}/SpecifiedLineTradeSettlement/ReceivableSpecifiedTradeAccountingAccount/ID`],
  ["lines.0.orderLineId", "InvoiceLine/OrderLineReference/LineID", `${L}/SpecifiedLineTradeAgreement/BuyerOrderReferencedDocument/LineID`],
  ["lines.0.vat.category", "InvoiceLine/Item/ClassifiedTaxCategory/ID", `${L}/SpecifiedLineTradeSettlement/ApplicableTradeTax/CategoryCode`],
  ["lines.0.vat.rate", "InvoiceLine/Item/ClassifiedTaxCategory/Percent", `${L}/SpecifiedLineTradeSettlement/ApplicableTradeTax/RateApplicablePercent`],
  ...adjustmentFields("lines.0.allowances.0", "InvoiceLine/AllowanceCharge", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge`),
  ["lines.0.allowances.0.percent", "InvoiceLine/AllowanceCharge/MultiplierFactorNumeric", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge/CalculationPercent`],
  ["lines.0.allowances.0.baseAmount", "InvoiceLine/AllowanceCharge/BaseAmount", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge/BasisAmount`],
  ["lines.0.allowances.1.reason", "InvoiceLine/AllowanceCharge[2]/AllowanceChargeReason", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[2]/Reason`],
  ["lines.0.allowances.1.amount", "InvoiceLine/AllowanceCharge[2]/Amount", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[2]/ActualAmount`],
  ...adjustmentFields("lines.0.charges.0", "InvoiceLine/AllowanceCharge[3]", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[3]`),
  ["lines.0.charges.0.amount", "InvoiceLine/AllowanceCharge[3]/Amount", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[3]/ActualAmount`],
  ["lines.1.vat.rate", "TaxTotal/TaxSubtotal[2]/TaxCategory/Percent", `${S}/ApplicableTradeTax[2]/RateApplicablePercent`],
  ["lines.2.vat.category", "TaxTotal/TaxSubtotal[3]/TaxCategory/ID", `${S}/ApplicableTradeTax[3]/CategoryCode`],
  ["lines.2.vat.exemptionReason", "TaxTotal/TaxSubtotal[3]/TaxCategory/TaxExemptionReason", `${S}/ApplicableTradeTax[3]/ExemptionReason`],
  ["lines.2.vat.exemptionCode", "TaxTotal/TaxSubtotal[3]/TaxCategory/TaxExemptionReasonCode", `${S}/ApplicableTradeTax[3]/ExemptionReasonCode`],
  ...adjustmentFields("allowances.0", "AllowanceCharge", `${S}/SpecifiedTradeAllowanceCharge`),
  ["allowances.0.percent", "AllowanceCharge/MultiplierFactorNumeric", `${S}/SpecifiedTradeAllowanceCharge/CalculationPercent`],
  ["allowances.0.baseAmount", "AllowanceCharge/BaseAmount", `${S}/SpecifiedTradeAllowanceCharge/BasisAmount`],
  ["allowances.0.vat.category", "AllowanceCharge/TaxCategory/ID", `${S}/SpecifiedTradeAllowanceCharge/CategoryTradeTax/CategoryCode`],
  ["allowances.0.vat.rate", "AllowanceCharge/TaxCategory/Percent", `${S}/SpecifiedTradeAllowanceCharge/CategoryTradeTax/RateApplicablePercent`],
  ...adjustmentFields("charges.0", "AllowanceCharge[2]", `${S}/SpecifiedTradeAllowanceCharge[2]`),
  ["charges.0.amount", "AllowanceCharge[2]/Amount", `${S}/SpecifiedTradeAllowanceCharge[2]/ActualAmount`],
  ["charges.0.vat.category", "AllowanceCharge[2]/TaxCategory/ID", `${S}/SpecifiedTradeAllowanceCharge[2]/CategoryTradeTax/CategoryCode`],
  ["charges.0.vat.rate", "AllowanceCharge[2]/TaxCategory/Percent", `${S}/SpecifiedTradeAllowanceCharge[2]/CategoryTradeTax/RateApplicablePercent`],
  ["prepaidAmount", "LegalMonetaryTotal/PrepaidAmount", `${S}/SpecifiedTradeSettlementHeaderMonetarySummation/TotalPrepaidAmount`],
  ["roundingAmount", "LegalMonetaryTotal/PayableRoundingAmount", `${S}/SpecifiedTradeSettlementHeaderMonetarySummation/RoundingAmount`],
  ["attachments.0.id", "AdditionalDocumentReference/ID", `${A}/AdditionalReferencedDocument/IssuerAssignedID`],
  ["attachments.0.description", "AdditionalDocumentReference/DocumentDescription", `${A}/AdditionalReferencedDocument/Name`],
  ["attachments.0.url", "AdditionalDocumentReference/Attachment/ExternalReference/URI", `${A}/AdditionalReferencedDocument/URIID`],
  ["attachments.1.id", "AdditionalDocumentReference[2]/ID", `${A}/AdditionalReferencedDocument[2]/IssuerAssignedID`],
  ["attachments.1.url", "AdditionalDocumentReference[2]/Attachment/ExternalReference/URI", `${A}/AdditionalReferencedDocument[2]/URIID`],
  ["attachments.2.id", "AdditionalDocumentReference[3]/ID", `${A}/AdditionalReferencedDocument[3]/IssuerAssignedID`],
  ["attachments.0.filename", "AdditionalDocumentReference/Attachment/EmbeddedDocumentBinaryObject/@filename", `${A}/AdditionalReferencedDocument/AttachmentBinaryObject/@filename`],
  ["attachments.0.mimeType", "AdditionalDocumentReference/Attachment/EmbeddedDocumentBinaryObject/@mimeCode", `${A}/AdditionalReferencedDocument/AttachmentBinaryObject/@mimeCode`],
  ["attachments.0.content", "AdditionalDocumentReference/Attachment/EmbeddedDocumentBinaryObject", `${A}/AdditionalReferencedDocument/AttachmentBinaryObject`],
]

const get = (value: any, path: Path): unknown => path.reduce((v, key) => v?.[key], value)
const leaves = (value: unknown, path: Path = []): Path[] =>
  typeof value === "object" && value !== null && !(value instanceof Uint8Array) ? Object.entries(value).flatMap(([k, v]) => leaves(v, [...path, Array.isArray(value) ? Number(k) : k])) : [path]

describe("fields", () => {
  const written = async (input: InvoiceInput, syntax: "ubl" | "cii", field: string, at: string) => {
    const { xml } = await createInvoice(input, { syntax, validate: false })
    const value = get(input, parse(field))
    const expected = value instanceof Uint8Array ? Buffer.from(value).toString("base64") : syntax === "cii" && /^\d{4}-\d\d-\d\d$/.test(String(value)) ? String(value).replaceAll("-", "") : String(value)
    const actual = read(xml, at)
    // 19 and "19.00" are the same number.
    return typeof value !== "object" && /rate|percent|amount/i.test(field) ? [Number(actual), Number(expected)] : [actual, expected]
  }

  it.each(FULL_FIELDS)("writes %s", async (field, ubl, cii) => {
    for (const [syntax, at] of [["ubl", ubl], ["cii", cii]] as const) {
      // Discounts are lines of the same text.
      const [actual, expected] = await written(field === "paymentTerms" ? { ...full, paymentDiscounts: [] } : full, syntax, field, at)
      expect(actual, `${syntax} ${at}`).toEqual(expected)
    }
  })

  it("covers every field of the full invoice", () => {
    // Lines 2 and 3 only repeat fields of line 1.
    // The payment method has no element of its own; the code says it. Notes with a subject and discounts have their own tests.
    const covered = new Set(["payment.method", "notes.2.text", "notes.2.subjectCode", ...leaves(full).map((p) => p.join(".")).filter((f) => f.startsWith("paymentDiscounts.")), ...FULL_FIELDS.map(([field]) => field.replace(/^lines\.\d/, "lines"))])
    expect(leaves(full).map((p) => p.join(".").replace(/^lines\.\d/, "lines")).filter((f) => !covered.has(f))).toEqual([])
  })

  it.each<[InvoiceInput, string, string, string]>([
    [directDebit, "payment.mandateId", "PaymentMeans/PaymentMandate/ID", `${S}/SpecifiedTradePaymentTerms/DirectDebitMandateID`],
    [directDebit, "payment.creditorId", `${SP}/PartyIdentification/ID`, `${S}/CreditorReferenceID`],
    [directDebit, "payment.debtorIban", "PaymentMeans/PaymentMandate/PayerFinancialAccount/ID", `${S}/SpecifiedTradeSettlementPaymentMeans/PayerPartyDebtorFinancialAccount/IBANID`],
    [directDebit, "payment.reference", "PaymentMeans/PaymentID", `${S}/PaymentReference`],
    [cash, "payment.code", "PaymentMeans/PaymentMeansCode", `${S}/SpecifiedTradeSettlementPaymentMeans/TypeCode`],
    [cash, "payment.text", "PaymentMeans/PaymentMeansCode/@name", `${S}/SpecifiedTradeSettlementPaymentMeans/Information`],
    [card, "payment.code", "PaymentMeans/PaymentMeansCode", `${S}/SpecifiedTradeSettlementPaymentMeans/TypeCode`],
    [card, "payment.cardNumber", "PaymentMeans/CardAccount/PrimaryAccountNumberID", `${S}/SpecifiedTradeSettlementPaymentMeans/ApplicableTradeSettlementFinancialCard/ID`],
    [card, "payment.cardholder", "PaymentMeans/CardAccount/HolderName", `${S}/SpecifiedTradeSettlementPaymentMeans/ApplicableTradeSettlementFinancialCard/CardholderName`],
    [card, "payment.reference", "PaymentMeans/PaymentID", `${S}/PaymentReference`],
    // Fields with another place in a UBL credit note.
    [{ ...full, typeCode: "381" }, "dueDate", "PaymentMeans/PaymentDueDate", `${S}/SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString`],
    [{ ...full, typeCode: "381" }, "taxPointDate", "TaxPointDate", `${S}/ApplicableTradeTax/TaxPointDate/DateString`],
    [{ ...full, typeCode: "381" }, "tenderReference", "OriginatorDocumentReference/ID", `${A}/AdditionalReferencedDocument[4]/IssuerAssignedID`],
    [{ ...full, typeCode: "381" }, "projectReference", "AdditionalDocumentReference/ID", `${A}/SpecifiedProcuringProject/ID`],
    [{ ...full, typeCode: "381" }, "lines.0.quantity", "CreditNoteLine/CreditedQuantity", `${L}/SpecifiedLineTradeDelivery/BilledQuantity`],
  ])("writes the fields of other payments and credit notes (%#)", async (input, field, ubl, cii) => {
    for (const [syntax, at] of [["ubl", ubl], ["cii", cii]] as const) {
      const [actual, expected] = await written(input, syntax, field, at)
      expect(actual, `${syntax} ${at}`).toEqual(expected)
    }
  })

  const both = (input: InvoiceInput) => Promise.all(SYNTAXES.map(async (syntax) => (await createInvoice(input, { syntax })).xml))

  it("writes the subject of a note", async () => {
    const [ubl, cii] = await both(full)
    // EN 16931 puts the code into the text in UBL, which has no element for it.
    expect(read(ubl!, "Note[3]")).toBe("#REG#Dritte Bemerkung")
    expect(read(cii!, "ExchangedDocument/IncludedNote[3]/Content")).toBe("Dritte Bemerkung")
    expect(read(cii!, "ExchangedDocument/IncludedNote[3]/SubjectCode")).toBe("REG")
    expect(await both({ ...minimal, notes: [{ text: "x" }] })).toEqual(await both({ ...minimal, notes: ["x"] }))
  })

  it("marks an invoiced object and a tender, which share an element with attachments", async () => {
    const [ubl, cii] = await both(full)
    expect(read(ubl!, "AdditionalDocumentReference[3]/DocumentTypeCode")).toBeUndefined()
    expect(read(ubl!, "AdditionalDocumentReference[4]/DocumentTypeCode")).toBe("130")
    expect(read(ubl!, "InvoiceLine/DocumentReference/DocumentTypeCode")).toBe("130")
    expect([3, 4, 5].map((i) => read(cii!, `${A}/AdditionalReferencedDocument[${i}]/TypeCode`))).toEqual(["916", "50", "130"])
    expect(read(cii!, `${L}/SpecifiedLineTradeSettlement/AdditionalReferencedDocument/TypeCode`)).toBe("130")
  })

  it.each([
    ["issue", "3", "5"],
    ["delivery", "35", "29"],
    ["payment", "432", "72"],
  ] as const)("writes the event that makes the VAT due: %s", async (taxPointEvent, inUbl, inCii) => {
    const lines = [...minimal.lines, { ...minimal.lines[0]!, vat: { category: "S" as const, rate: 7 } }]
    const [ubl, cii] = await both({ ...minimal, lines, taxPointEvent })
    expect(read(ubl!, "InvoicePeriod/DescriptionCode")).toBe(inUbl)
    for (const i of [1, 2]) expect(read(cii!, `${S}/ApplicableTradeTax[${i}]/DueDateTypeCode`)).toBe(inCii)
  })

  it("writes the seller's order number without the buyer's", async () => {
    const [ubl, cii] = await both({ ...minimal, salesOrderReference: "SO-1" })
    expect(read(ubl!, "OrderReference/ID")).toBe("")
    expect(read(ubl!, "OrderReference/SalesOrderID")).toBe("SO-1")
    expect(read(cii!, `${A}/BuyerOrderReferencedDocument`)).toBeUndefined()
  })

  it.each<[InvoiceInput["payment"], string]>([
    [{ method: "transfer", iban: "DE02120300000000202051" }, "58"],
    [{ method: "transfer", accountId: "0532013000" }, "30"],
    [{ method: "transfer", code: "42", iban: "DE02120300000000202051" }, "42"],
    [{ ...directDebit.payment, code: "49" } as InvoiceInput["payment"], "49"],
  ])("writes the payment code (%#)", async (payment, code) => {
    const [ubl, cii] = await both({ ...minimal, payment })
    expect(read(ubl!, "PaymentMeans/PaymentMeansCode")).toBe(code)
    expect(read(cii!, `${S}/SpecifiedTradeSettlementPaymentMeans/TypeCode`)).toBe(code)
  })

  it("writes the creditor identifier of the seller or the payee", async () => {
    const input: InvoiceInput = { ...directDebit, payee: { name: "Factoring Bank AG", identifier: { value: "F-1" } } }
    const [seller] = await both(input)
    expect(read(seller!, `${SP}/PartyIdentification/ID/@schemeID`)).toBe("SEPA")
    expect(read(seller!, "PayeeParty/PartyIdentification[2]")).toBeUndefined()
    const [payee, cii] = await both(set(input, ["payment", "creditorIdOwner"], "payee"))
    expect(read(payee!, `${SP}/PartyIdentification`)).toBeUndefined()
    expect(read(payee!, "PayeeParty/PartyIdentification[2]/ID")).toBe("DE98ZZZ09999999999")
    expect(read(payee!, "PayeeParty/PartyIdentification[2]/ID/@schemeID")).toBe("SEPA")
    expect(read(cii!, `${S}/CreditorReferenceID`)).toBe("DE98ZZZ09999999999")
  })

  it("repeats neither due date nor text for further accounts in a UBL credit note", async () => {
    const { xml } = await createInvoice({ ...full, typeCode: "381" }, { syntax: "ubl" })
    expect(xml.match(/<cbc:PaymentDueDate>/g)).toHaveLength(1)
    expect(xml.match(/name="Überweisung"/g)).toHaveLength(1)
    expect(xml.match(/<cac:PaymentMeans>/g)).toHaveLength(3)
  })

  it("accepts a reason code instead of a reason", async () => {
    const line = minimal.lines[0]!
    const input: InvoiceInput = {
      ...minimal,
      lines: [{ ...line, allowances: [{ reasonCode: "95", amount: 1 }], charges: [{ reasonCode: "FC", amount: 1 }] }, { ...line, vat: { category: "E", exemptionCode: "VATEX-EU-132" } }],
      allowances: [{ reasonCode: "95", amount: 1, vat: line.vat }],
      charges: [{ reasonCode: "FC", amount: 1, vat: line.vat }],
    }
    for (const xml of await both(input)) expect(xml).not.toMatch(/AllowanceChargeReason>|TaxExemptionReason>|ram:Reason>|ExemptionReason>/)
  })

  it("writes the currency of the second VAT total and the unit of the gross price", async () => {
    const [ubl, cii] = await Promise.all(SYNTAXES.map(async (syntax) => (await createInvoice(full, { syntax, validate: false })).xml))
    expect(read(ubl!, "TaxTotal[2]/TaxAmount/@currencyID")).toBe("PLN")
    expect(read(cii!, `${S}/SpecifiedTradeSettlementHeaderMonetarySummation/TaxTotalAmount[2]/@currencyID`)).toBe("PLN")
    expect(read(cii!, `${L}/SpecifiedLineTradeAgreement/GrossPriceProductTradePrice/BasisQuantity`)).toBe("100")
  })
})

// ---------------------------------------------------------------------------------------------

describe("VAT categories L, M and B", () => {
  const line = minimal.lines[0]!
  const italian = { postalCode: "00184", city: "Roma", country: "IT" }
  const split: InvoiceInput = { ...minimal, seller: { ...minimal.seller, vatId: "IT12345678901", address: italian }, buyer: { ...minimal.buyer, address: italian } }
  it.each<[string, InvoiceInput, string]>([
    ["L", { ...minimal, lines: [{ ...line, vat: { category: "L", rate: 7 } }, line] }, "79.80"],
    ["M", { ...minimal, lines: [{ ...line, vat: { category: "M", rate: "0.5" } }, line] }, "5.70"],
    ["M", { ...minimal, lines: [{ ...line, vat: { category: "M", rate: 0 } }] }, "0.00"],
    ["B", { ...split, lines: [{ ...line, vat: { category: "B", rate: 22 } }] }, "250.80"],
  ])("writes %s", async (category, input, tax) => {
    for (const syntax of SYNTAXES) {
      const { totals, report } = await createInvoice(input, { syntax })
      expect(report).toMatchObject({ valid: true, complete: true })
      expect(totals.vatBreakdown[0]).toMatchObject({ category, tax })
    }
  })

  // As in the guide of the Italian agency AgID: the buyer owes the seller the net amount only.
  it("states the VAT of B as already paid, once and beside an actual prepayment", async () => {
    const lines: InvoiceInput["lines"] = [{ ...line, quantity: 1, unitPrice: 100, vat: { category: "B", rate: 22 } }]
    for (const [input, prepaid, due] of [[{ ...split, lines }, "22.00", "100.00"], [{ ...split, lines, prepaidAmount: 30 }, "52.00", "70.00"]] as const) {
      const [ubl, cii] = await Promise.all(SYNTAXES.map((syntax) => createInvoice(input, { syntax })))
      expect(ubl!.totals).toMatchObject({ vat: "22.00", gross: "122.00", prepaid, due })
      expect([read(ubl!.xml, "LegalMonetaryTotal/PrepaidAmount"), read(ubl!.xml, "LegalMonetaryTotal/PayableAmount")]).toEqual([prepaid, due])
      const sums = `${S}/SpecifiedTradeSettlementHeaderMonetarySummation`
      expect([read(cii!.xml, `${sums}/TotalPrepaidAmount`), read(cii!.xml, `${sums}/DuePayableAmount`)]).toEqual([prepaid, due])
    }
  })

  it("treats an undefined rate as missing", () => {
    const input = set(minimal, ["lines", 0, "vat"], { category: "Z", rate: undefined }) as InvoiceInput
    expect(calculateTotals(input).due).toBe("1140.00")
  })

  it("rejects foreign items with B in UBL, whose rules do not accept them", async () => {
    const input: InvoiceInput = { ...split, lines: [{ ...line, originCountry: "CN", vat: { category: "B", rate: 22 } }] }
    await createInvoice(input, { syntax: "cii" })
    await createInvoice(set(input, ["lines", 0, "originCountry"], "IT"), { syntax: "ubl" })
    await expect(createInvoice(input, { syntax: "ubl" })).rejects.toMatchObject({ _tag: "beleglint/InvoiceInputError", issues: [{ path: ["lines", 0, "originCountry"], ruleId: "BR-B-01" }] })
  })

  it("rejects rate 0 for L in CII, whose rules do not accept it", async () => {
    const input: InvoiceInput = { ...minimal, lines: [{ ...line, vat: { category: "L", rate: "0.0" } }] }
    await createInvoice(input, { syntax: "ubl" })
    await expect(createInvoice(input, { syntax: "cii" })).rejects.toMatchObject({ _tag: "beleglint/InvoiceInputError", issues: [{ path: ["lines", 0, "vat", "rate"], ruleId: "BR-AF-05" }] })
  })
})

// ---------------------------------------------------------------------------------------------

describe("profile en16931", () => {
  const profile = "en16931"
  // Nothing German is required, neither in the types nor in the checks.
  it.each<[string, CoreInvoiceInput]>([
    ["core", core],
    ["everything", full],
    ["direct debit without details", { ...core, payment: { method: "sepa-direct-debit" } }],
    ["card without details", { ...core, payment: { method: "other", code: "48" } }],
    ["contact with a name only", { ...core, seller: { ...core.seller, contact: { name: "Erika Musterfrau" } } }],
  ])("writes %s", async (_, input) => {
    for (const syntax of SYNTAXES) {
      const { xml, report, issues } = await createInvoice(input, { syntax, profile })
      expect(report).toMatchObject({ valid: true, complete: true, ruleSet: { id: `en16931-${syntax === "cii" ? "cii" : "ubl-invoice"}` }, document: { specificationId: "urn:cen.eu:en16931:2017" } })
      expect(issues).toEqual([])
      expect(xml).not.toContain("peppol")
    }
  })

  it("writes every invoice type of EN 16931", async () => {
    for (const typeCode of [...INVOICE_CODES, ...CREDIT_NOTE_CODES]) {
      const credit = (CREDIT_NOTE_CODES as ReadonlyArray<string>).includes(typeCode)
      const input: CoreInvoiceInput = { ...core, typeCode, payment: minimal.payment }
      for (const syntax of SYNTAXES) {
        const { xml, report } = await createInvoice(input, { syntax, profile })
        expect(report).toMatchObject({ valid: true, ruleSet: { id: `en16931-${syntax === "cii" ? "cii" : credit ? "ubl-creditnote" : "ubl-invoice"}` } })
        expect(read(xml, syntax === "cii" ? "ExchangedDocument/TypeCode" : credit ? "CreditNoteTypeCode" : "InvoiceTypeCode")).toBe(typeCode)
      }
    }
  }, 60_000)

  it("writes valid invoices from random input", async () => {
    for (let seed = 1; seed <= 30; seed++) for (const syntax of SYNTAXES) await createInvoice(randomCoreInvoice(seed, syntax), { syntax, profile })
  }, 30_000)

  it("is not the default", async () => {
    // @ts-expect-error XRechnung needs more fields.
    await expect(createInvoice(core, { syntax: "ubl" })).rejects.toBeInstanceOf(InvoiceInputError)
    // @ts-expect-error The profile must be named, also if the type argument is.
    expect(() => calculateTotals<"en16931">(core)).toThrow(InvoiceInputError)
    // @ts-expect-error
    await expect(createInvoice<"en16931">(core, { syntax: "ubl" })).rejects.toBeInstanceOf(InvoiceInputError)
    // @ts-expect-error
    Beleglint.createInvoice<"en16931">(core, { syntax: "ubl" })
    expect(calculateTotals(core, { profile: "en16931" }).due).toBe("1356.60")
    Beleglint.createInvoice(core, { syntax: "ubl", profile: "en16931" })
    // @ts-expect-error A profile only known at run time needs the fields of every profile.
    await createInvoice(core, { syntax: "ubl", profile: "en16931" as Profile })
    const explicit = await createInvoice(minimal, { syntax: "ubl", profile: "xrechnung" })
    expect(explicit.xml).toBe((await createInvoice(minimal, { syntax: "ubl" })).xml)
  })

  it("rejects other profiles", async () => {
    await expect(createInvoice(core as InvoiceInput, { syntax: "cii", profile: "basic" as string as Profile })).rejects.toThrow('Unknown profile "basic". Use "xrechnung", "en16931", "peppol", or "extended".')
  })

  it("asks for the payment if a UBL credit note has a due date, which is part of it there", async () => {
    const input: CoreInvoiceInput = { ...core, typeCode: "381" }
    await createInvoice(input, { syntax: "cii", profile })
    await expect(createInvoice(input, { syntax: "ubl", profile })).rejects.toMatchObject({ issues: [{ path: ["payment"] }] })
  })

  // The rules of XRechnung are neither applied nor named.
  it.each<[string, unknown, string[]]>([
    ["buyer.address.country", undefined, ["buyer.address.country BR-11"]],
    ["seller.vatId", undefined, ["seller.vatId BR-CO-26", "seller.vatId BR-S-02"]],
    ["seller.contact", {}, ["seller.contact -"]],
    ["seller.electronicAddress", { value: "a@example.com" }, ["seller.electronicAddress.scheme BR-62"]],
    ["payment", { method: "transfer" }, ["payment.iban BR-61"]],
    ["notes", [""], ["notes[0] -"]],
    ["typeCode", "999", ["typeCode BR-CL-01"]],
    ["typeCode", 380, ["typeCode BR-CL-01"]],
    ["taxCurrency", { currency: "EUR", vat: 1 }, ["taxCurrency.currency -"]],
    ["lines.0.grossPrice", "100", ["lines[0].unitPrice -"]],
  ])("checks %s", (field, value, expected) => {
    expect(brief(inputIssues(set(core, parse(field), value), profile))).toEqual(expected)
  })
})

// ---------------------------------------------------------------------------------------------

// The rules are made up, see helpers/peppol.ts. packages/conformance creates these invoices with those of OpenPeppol.
describe("profile peppol", async () => {
  const options = { syntax: "ubl", profile: "peppol" } as const
  const validator = createValidator({ customRuleSets: await peppolRules([rules("3.0.22"), rules("3.1.0")]) })

  it("writes valid invoices and credit notes", async () => {
    for (const [input, syntax] of [[peppol, "invoice"], [peppolFull, "invoice"], [{ ...peppolFull, typeCode: "381" }, "creditnote"]] as const) {
      const { xml, report } = await createInvoice(input, { ...options, validator })
      expect(report).toMatchObject({ valid: true, complete: true, ruleSet: { id: `peppol-bis-billing-ubl-${syntax}` } })
      expect(xml).toContain("<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>")
      expect(xml).toContain("<cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>")
    }
    for (let seed = 1; seed <= 30; seed++) await createInvoice(randomPeppolInvoice(seed), { ...options, validator })
  }, 30_000)

  it("writes the fields like XRechnung, except for the scheme of the tax number", async () => {
    const input = { ...peppolFull, payment: peppolFull.payment! } as InvoiceInput
    const other = await createInvoice(input, { syntax: "ubl", validate: false })
    const { xml } = await createInvoice(peppolFull, { ...options, validate: false })
    expect(xml.replace("urn:fdc:peppol.eu:2017:poacc:billing:3.0", "urn:xeinkauf.de:kosit:xrechnung_3.0").replace("<cbc:ID>TAX<", "<cbc:ID>FC<")).toBe(other.xml)
  })

  it("does not return an invoice that the Peppol rules have not checked", async () => {
    const lax = { validate: () => validate("<x/>") }
    const plain = await validate((await createInvoice(core, { syntax: "ubl", profile: "en16931" })).xml)
    const wrong: unknown[] = [undefined, createValidator(), { validate: async () => plain }, { validate: async () => ({ ...plain, ruleSet: undefined }) }]
    for (const given of wrong) {
      const error = await createInvoice(peppol, { ...options, validator: given as typeof lax }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(NoMatchingRuleSet)
      expect(error).toMatchObject({ advice: { code: "peppol-rules" }, message: expect.stringContaining("loadPeppolRules") })
    }
    expect(await createInvoice(peppol, { ...options, validate: false })).not.toHaveProperty("report")
    // What is wrong with the input comes first.
    await expect(createInvoice(set(peppol, ["number"], undefined), { ...options, validator })).rejects.toBeInstanceOf(InvoiceInputError)
  })

  it("says if the rules are not the official ones", async () => {
    const { issues } = await createInvoice(peppol, { ...options, validator })
    expect(issues).toMatchObject([{ path: [], severity: "warning", message: expect.stringContaining("modified, not the rules as OpenPeppol published them") }])
  })

  it("is only UBL", async () => {
    // @ts-expect-error Also in the types.
    await expect(createInvoice(peppol, { ...options, syntax: "cii", validator })).rejects.toThrow(TypeError)
    // @ts-expect-error The rules are missing.
    await expect(createInvoice(peppol, options)).rejects.toBeInstanceOf(NoMatchingRuleSet)
    const { seller, buyer, lines } = peppol
    // @ts-expect-error One of the two references is needed.
    const less: PeppolInvoiceInput = { number: "1", issueDate: "2026-12-22", seller, buyer, lines }
    expect(brief(inputIssues(less, "peppol"))).toEqual(["buyerReference PEPPOL-EN16931-R003"])
  })

  it.each<[string, unknown, string[]]>([
    ["seller.electronicAddress", undefined, ["seller.electronicAddress PEPPOL-EN16931-R020"]],
    ["buyer.electronicAddress", undefined, ["buyer.electronicAddress PEPPOL-EN16931-R010"]],
    ["orderReference", undefined, ["buyerReference PEPPOL-EN16931-R003"]],
    ["notes", ["a", "b"], ["notes[1] PEPPOL-EN16931-R002"]],
    ["typeCode", "389", ["typeCode -"]],
    ["typeCode", "130", ["typeCode PEPPOL-EN16931-P0100"]],
    ["typeCode", "261", ["typeCode PEPPOL-EN16931-P0101"]],
    ["payment", { method: "other", code: "49" }, ["payment.code PEPPOL-EN16931-R061"]],
    ["payment", { method: "sepa-direct-debit" }, ["payment.mandateId PEPPOL-EN16931-R061"]],
    ["payment", { method: "sepa-direct-debit", mandateId: "1" }, []],
    ["payment", { method: "other", code: "48" }, []],
    ["seller.contact", undefined, []],
  ])("%s: %j", (field, value, expected) => expect(brief(inputIssues(set(peppol, parse(field), value), "peppol"))).toEqual(expected))

  it("allows several notes between Germans", () => expect(inputIssues(peppolFull, "peppol")).toEqual([]))

  it("writes what Peppol prescribes if there is only the seller's order number", async () => {
    const { orderReference: _, dueDate: _d, ...rest } = peppol
    for (const typeCode of ["380", "381"] as const) {
      const input = { ...rest, typeCode, buyerReference: "x", salesOrderReference: "SO-1" }
      const { xml } = await createInvoice(input, { ...options, validator })
      expect(xml).toMatch(/<cbc:ID>NA<\/cbc:ID>\s*<cbc:SalesOrderID>SO-1</)
      const { invoice, unmapped } = await readInvoice(xml)
      expect(unmapped).toEqual([])
      expect(invoice).toMatchObject({ salesOrderReference: "SO-1" })
      expect(invoice).not.toHaveProperty("orderReference")
      // Elsewhere, and without the seller's number, it is a number like any other.
      expect((await readInvoice(xml.replace("urn:fdc:peppol.eu:2017:poacc:billing:3.0", "urn:x"))).invoice.orderReference).toBe("NA")
      expect((await readInvoice(xml.replace(/<cbc:SalesOrderID>.*/, ""))).invoice.orderReference).toBe("NA")
    }
  })

  it("keeps the order number NA if it is the buyer's only reference", async () => {
    const { buyerReference: _, dueDate: _d, ...rest } = peppol
    for (const typeCode of ["380", "381"] as const) {
      const input = { ...rest, typeCode, orderReference: "NA", salesOrderReference: "SO-1" }
      const { xml } = await createInvoice(input, { ...options, validator })
      const { invoice, unmapped } = await readInvoice(xml)
      expect(unmapped).toEqual([])
      expect(invoice).toMatchObject({ orderReference: "NA", salesOrderReference: "SO-1" })
      expect(inputIssues({ ...input, orderReference: invoice.orderReference! }, "peppol")).toEqual([])
      // An empty buyer reference is none.
      const empty = xml.replace("<cac:OrderReference>", "<cbc:BuyerReference> </cbc:BuyerReference><cac:OrderReference>")
      expect((await readInvoice(empty)).invoice.orderReference).toBe("NA")
    }
  })

  it("does not take a rule set with a similar name for Peppol's", async () => {
    const [invoice] = await peppolRules(rules("3.0.22"))
    const similar = createValidator({ customRuleSets: [{ ...invoice!, ruleSet: { ...invoice!.ruleSet, id: "peppol-bis-billing-local" } }] })
    // The same name, but without the step with OpenPeppol's rules.
    const without = { validate: async (...args: Parameters<typeof validator.validate>) => { const r = await validator.validate(...args); return { ...r, steps: r.steps.slice(0, -1) } } }
    for (const other of [similar, without]) await expect(createInvoice(peppol, { ...options, validator: other })).rejects.toBeInstanceOf(NoMatchingRuleSet)
  })

  it("does not call other rules official when they reject the invoice", async () => {
    const error = await createInvoice({ ...peppol, number: "wrong" }, { ...options, validator }).catch((e: unknown) => e)
    expect(error).toMatchObject({ name: "InvoiceRejectedError", message: expect.stringMatching(/^The invoice breaks the rules, which are not the official ones:/) })
    expect((error as InvoiceRejectedError).issues).toContainEqual(expect.objectContaining({ severity: "warning", message: expect.stringContaining("Not checked with the official rules") }))
  })

  it("names no rule whose name depends on the version", () => {
    const line = { ...peppol.lines[0]!, vat: { category: "L", rate: -1 } }
    expect(brief(inputIssues({ ...peppol, lines: [line] }, "peppol"))).toEqual(["lines[0].vat.rate -"])
  })
})

describe("calculateTotals()", () => {
  const line = (over: object) => ({ ...minimal.lines[0]!, ...over })
  const totals = (over: object) => calculateTotals({ ...minimal, ...over })

  it("does not suffer from binary fractions", () => {
    // 1.005 × 100 is 100.49999999999999 with floats.
    expect(totals({ lines: [line({ quantity: 1, unitPrice: 1.005 })] }).net).toBe("1.01")
    expect(totals({ lines: [line({ quantity: 3, unitPrice: 0.1 }), line({ quantity: 1, unitPrice: "1.10" })] }).net).toBe("1.40")
  })

  it("rounds half away from zero, so a correction mirrors its invoice", () => {
    expect(totals({ lines: [line({ quantity: 1, unitPrice: "0.125" })] }).net).toBe("0.13")
    expect(totals({ lines: [line({ quantity: -1, unitPrice: "0.125" })] }).net).toBe("-0.13")
  })

  it("rounds VAT once for each rate, not for each line", () => {
    const three = Array.from({ length: 3 }, () => line({ quantity: 1, unitPrice: "0.13" }))
    expect(totals({ lines: three })).toMatchObject({ net: "0.39", vat: "0.07" }) // by line: 3 × 0.02 = 0.06
  })

  it("groups 19 and 19.00, and keeps categories with the same rate apart", () => {
    const vat = (v: object) => line({ quantity: 1, unitPrice: 10, vat: v })
    const { vatBreakdown } = totals({ lines: [vat({ category: "S", rate: 19 }), vat({ category: "S", rate: "19.00" }), vat({ category: "Z" }), vat({ category: "E", exemptionReason: "x" })] })
    expect(vatBreakdown.map((g) => [g.category, g.rate, g.taxable])).toEqual([["S", "19", "20.00"], ["Z", "0", "10.00"], ["E", "0", "10.00"]])
  })

  it("fills in the exemption unless the caller gives one", () => {
    const buyer = { ...minimal.buyer, vatId: "FR12345678901" }
    const vat = (v: object) => line({ vat: { category: "AE", ...v } })
    expect(totals({ buyer, lines: [vat({})] }).vatBreakdown[0]).toMatchObject({ exemptionReason: "Steuerschuldnerschaft des Leistungsempfängers", exemptionCode: "VATEX-EU-AE" })
    expect(totals({ buyer, lines: [vat({}), vat({ exemptionReason: "Reverse charge" })] }).vatBreakdown[0]).toMatchObject({ exemptionReason: "Reverse charge" })
  })

  it("agrees with a calculation in fractions", () => {
    type Fraction = [bigint, bigint]
    const fraction = (v: string | number): Fraction => {
      const [whole, part = ""] = String(v).split(".")
      return [BigInt(whole + part), 10n ** BigInt(part.length)]
    }
    const times = ([a, b]: Fraction, [c, d]: Fraction): Fraction => [a * c, b * d]
    const over = ([a, b]: Fraction, [c, d]: Fraction): Fraction => [a * d, b * c]
    const round = ([n, d]: Fraction): bigint => {
      const size = ((n < 0n ? -n : n) * 200n + d) / (2n * d)
      return n < 0n ? -size : size
    }
    const adjust = (list: ReadonlyArray<any> = []) => list.map((a) => (a.amount !== undefined ? round(fraction(a.amount)) : round(over(times(fraction(a.baseAmount), fraction(a.percent)), [100n, 1n]))))
    const add = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n)
    const cents = (s: string) => BigInt(s.replace(".", ""))
    for (let seed = 1; seed <= 500; seed++) {
      const invoice = randomInvoice(seed)
      const nets = invoice.lines.map((l) => round(over(times(fraction(l.quantity), fraction(l.unitPrice)), fraction(l.priceBaseQuantity ?? 1))) - add(adjust(l.allowances)) + add(adjust(l.charges)))
      const bases = new Map<string, bigint>()
      const put = (vat: any, amount: bigint) => bases.set(`${vat.category}${Number(vat.rate ?? 0)}`, (bases.get(`${vat.category}${Number(vat.rate ?? 0)}`) ?? 0n) + amount)
      invoice.lines.forEach((l, i) => put(l.vat, nets[i]!))
      const [allowances, charges] = [adjust(invoice.allowances), adjust(invoice.charges)]
      invoice.allowances?.forEach((a, i) => put(a.vat, -allowances[i]!))
      invoice.charges?.forEach((c, i) => put(c.vat, charges[i]!))
      const vat = add([...bases].map(([key, base]) => round(over(times([base, 100n], fraction(key.replace(/^\D+/, ""))), [100n, 1n]))))
      const net = add(nets) - add(allowances) + add(charges)
      const split = add([...bases].filter(([key]) => key.startsWith("B")).map(([key, base]) => round(over(times([base, 100n], fraction(key.replace(/^\D+/, ""))), [100n, 1n]))))
      const due = net + vat - split - round(fraction(invoice.prepaidAmount ?? 0)) + round(fraction(invoice.roundingAmount ?? 0))
      const actual = calculateTotals(invoice)
      expect([actual.net, actual.vat, actual.due].map(cents), `seed ${seed}`).toEqual([net, vat, due])
      expect(actual.lines.map((l) => cents(l.net))).toEqual(nets)
    }
  })

  it("rejects expected totals that differ by a cent", () => {
    expect(totals({ expectedTotals: { net: 1140, vat: "216.60", gross: "1356.6", due: "1356.60" } }).vat).toBe("216.60")
    const issues = inputIssues({ ...minimal, expectedTotals: { vat: "216.61" } })
    expect(issues).toEqual([{ path: ["expectedTotals", "vat"], exact: true, source: "totals", severity: "error", message: "Expected 216.61, but the invoice adds up to 216.60 (S 19 % of 1140.00 = 216.60)." }])
  })
})

// ---------------------------------------------------------------------------------------------

describe("input checks", () => {
  // [base, field to change, new value, expected issues]
  const AE = { category: "AE" }
  const K = { category: "K" }
  const O = { category: "O" }
  const { vatId: _, ...sellerWithoutVat } = minimal.seller
  const registered = { ...sellerWithoutVat, registrationId: { value: "HRB 1" } }
  const cases: Array<[InvoiceInput, string, unknown, string[]]> = [
    [minimal, "buyerReference", undefined, ["buyerReference BR-DE-15"]],
    [minimal, "buyerReference", " ", ["buyerReference PEPPOL-EN16931-R008"]],
    [minimal, "number", 42, ["number -"]],
    [minimal, "notes", ["a\u0000b"], ["notes[0] -"]],
    [minimal, "notes", ["a\ud800"], ["notes[0] -"]],
    [minimal, "notes", [{ text: "x", subjectCode: "Betreff" }], ["notes[0].subjectCode -"]],
    [minimal, "notes", [{ subjectCode: "REG" }], ["notes[0].text -"]],
    [minimal, "notes", [5], ["notes[0] -"]],
    [minimal, "typeCode", "71", ["typeCode -"]],
    [minimal, "taxPointDate", "18.12.2026", ["taxPointDate -"]],
    [minimal, "taxPointEvent", "432", ["taxPointEvent -"]],
    [full, "taxPointEvent", "issue", ["taxPointEvent BR-CO-03"]],
    [full, "invoicedObject", { scheme: "MG" }, ["invoicedObject.value -"]],
    [full, "invoicedObject.scheme", "Zähler", ["invoicedObject.scheme -"]],
    [full, "delivery.locationId.value", undefined, ["delivery.locationId.value -"]],
    [full, "lines.0.standardItemId.scheme", undefined, ["lines[0].standardItemId.scheme BR-64"]],
    [full, "lines.0.classifications.1.list", undefined, ["lines[0].classifications[1].list BR-65"]],
    [full, "lines.0.classifications.0.list", "CPV 2008", ["lines[0].classifications[0].list -"]],
    [full, "lines.0.originCountry", "China", ["lines[0].originCountry -"]],
    [full, "lines.0.attributes.1.value", undefined, ["lines[0].attributes[1].value BR-54"]],
    [full, "lines.0.attributes.0.name", undefined, ["lines[0].attributes[0].name BR-54"]],
    [full, "lines.0.invoicedObject.value", "", ["lines[0].invoicedObject.value PEPPOL-EN16931-R008"]],
    [minimal, "issueDate", new Date(0), ["issueDate -"]],
    [minimal, "issueDate", "2026-02-30", ["issueDate -"]],
    [minimal, "discount", 5, ["discount -"]],
    [minimal, "toString", 5, ["toString -"]],
    [minimal, "seller.address.zip", "10115", ["seller.address.zip -"]],
    [minimal, "seller.address.city", undefined, ["seller.address.city BR-DE-3"]],
    [minimal, "buyer.address.postalCode", undefined, ["buyer.address.postalCode BR-DE-9"]],
    [minimal, "buyer.address.country", "Germany", ["buyer.address.country -"]],
    [minimal, "seller.contact", undefined, ["seller.contact BR-DE-2"]],
    [minimal, "seller.contact.phone", undefined, ["seller.contact.phone BR-DE-6"]],
    [minimal, "buyer.contact", {}, ["buyer.contact -"]],
    [minimal, "buyer.electronicAddress", undefined, ["buyer.electronicAddress PEPPOL-EN16931-R010"]],
    [minimal, "payment", undefined, ["payment BR-DE-1"]],
    [minimal, "payment.method", "paypal", ["payment.method -"]],
    [minimal, "payment.iban", undefined, ["payment.iban BR-DE-23-a"]],
    [minimal, "payment.accountId", "0532013000", ["payment.iban -"]],
    [minimal, "payment", { method: "transfer", code: "58", accountId: "0532013000" }, ["payment.accountId -"]],
    [minimal, "payment.furtherAccounts", [{ accountId: "0532013000" }], ["payment.furtherAccounts[0].accountId -"]],
    [minimal, "payment.furtherAccounts", [{ bic: "COBADEFFXXX" }], ["payment.furtherAccounts[0].iban BR-DE-23-a"]],
    [minimal, "payment.code", "59", ["payment.code BR-DE-25-b"]],
    [minimal, "payment.code", "48", ["payment.code BR-DE-24-b"]],
    [directDebit, "payment.code", "58", ["payment.code -"]],
    [directDebit, "payment.mandateId", undefined, ["payment.mandateId PEPPOL-EN16931-R061"]],
    [cash, "payment.code", "58", ["payment.code BR-DE-23-a"]],
    [cash, "payment.code", "48", ["payment.code BR-DE-24-a"]],
    [cash, "payment.code", "59", ["payment.code BR-DE-25-a"]],
    [card, "payment.cardNumber", undefined, ["payment.cardNumber BR-51"]],
    [card, "payment.cardNumber", "4111111111111111", ["payment.cardNumber BR-51"]],
    [card, "payment.cardNumber", "hi", ["payment.cardNumber -"]],
    [card, "payment.cardNumber", "123", ["payment.cardNumber -"]],
    [card, "payment.cardNumber", "1234567", ["payment.cardNumber -"]],
    [minimal, "notes", [{ text: "x", subjectCode: "GS7" }], []],
    [card, "payment.cardNumber", 4711, ["payment.cardNumber -"]],
    [card, "payment.code", "58", ["payment.code -"]],
    [card, "payment.iban", "DE02120300000000202051", ["payment.iban -"]],
    [full, "payee.name", undefined, ["payee.name BR-17"]],
    [full, "payee.name", "Muster GmbH", ["payee.name BR-17"]],
    [full, "payee.name", "Muster", []],
    [full, "payee.identifier", { value: "4000001123452", scheme: "0088" }, ["payee.identifier BR-17"]],
    [full, "payee.identifier", { value: "4000001123452", scheme: "0002" }, []],
    [directDebit, "payment.creditorIdOwner", "payee", ["payment.creditorIdOwner -"]],
    [directDebit, "payment.creditorIdOwner", "buyer", ["payment.creditorIdOwner -"]],
    [minimal, "payment.code", "10", ["payment.code -"]],
    [minimal, "payment.code", "31", ["payment.code -"]],
    [minimal, "payment.code", "99", ["payment.code -"]],
    [minimal, "seller.vatId", "D", ["seller.vatId BR-CO-09"]],
    [minimal, "seller.vatId", "A 123", ["seller.vatId BR-CO-09"]],
    [minimal, "seller.vatId", " 123456", ["seller.vatId BR-CO-09"]],
    [full, "allowances.0.vat", { category: "S", rate: 0 }, ["allowances[0].vat.rate BR-S-06"]],
    [full, "charges.0.vat", { category: "L", rate: -1 }, ["charges[0].vat.rate BR-AF-07"]],
    [{ ...full, seller: { ...full.seller, vatId: "DE1" } }, "allowances.0.vat", { category: "O" }, ["seller.vatId BR-O-03", "buyer.vatId BR-O-03", "taxRepresentative BR-O-03", "lines[0].vat.category BR-O-11"]],
    [full, "payee.registrationId.value", "4000001987658", ["payee.registrationId BR-17"]],
    [full, "payee.identifier.scheme", "SEPA", ["payee.identifier -"]],
    [full, "payee.iban", "x", ["payee.iban -"]],
    [full, "taxRepresentative.name", undefined, ["taxRepresentative.name BR-18"]],
    [full, "taxRepresentative.address", undefined, ["taxRepresentative.address BR-19"]],
    [full, "taxRepresentative.address", { city: "Köln" }, ["taxRepresentative.address.country BR-20"]],
    [full, "taxRepresentative.vatId", undefined, ["taxRepresentative.vatId BR-56"]],
    [full, "taxCurrency.vat", undefined, ["taxCurrency.vat BR-53"]],
    [full, "taxCurrency.vat", "1.234", ["taxCurrency.vat -"]],
    [full, "taxCurrency.vat", "-1.23", ["taxCurrency.vat PEPPOL-EN16931-R055"]],
    [full, "taxCurrency.currency", undefined, ["taxCurrency.currency -"]],
    [full, "taxCurrency.currency", "EUR", ["taxCurrency.currency PEPPOL-EN16931-R005"]],
    [full, "lines.0.grossPrice", undefined, ["lines[0].grossPrice -"]],
    [full, "lines.0.grossPrice", "4.0001", ["lines[0].unitPrice PEPPOL-EN16931-R046"]],
    [full, "lines.0.grossPrice", -1, ["lines[0].grossPrice BR-28"]],
    [full, "lines.0.priceDiscount", undefined, ["lines[0].unitPrice PEPPOL-EN16931-R046"]],
    [full, "lines.0.priceDiscount", "-0.5433", ["lines[0].priceDiscount PEPPOL-EN16931-R044"]],
    [minimal, "lines.0.grossPrice", 95, []],
    [minimal, "lines", [], ["lines BR-16"]],
    [minimal, "lines", {}, ["lines -"]],
    [minimal, "lines.0.unit", undefined, ["lines[0].unit BR-23"]],
    [minimal, "lines.0.quantity", "1,5", ["lines[0].quantity -"]],
    [minimal, "lines.0.quantity", Number.NaN, ["lines[0].quantity -"]],
    [minimal, "lines.0.quantity", 1e21, ["lines[0].quantity -"]],
    [minimal, "lines.0.unitPrice", -1, ["lines[0].unitPrice BR-27"]],
    [minimal, "lines.0.priceBaseQuantity", 0, ["lines[0].priceBaseQuantity PEPPOL-EN16931-R121"]],
    [minimal, "lines.0.vat", undefined, ["lines[0].vat BR-CO-04"]],
    [minimal, "lines.0.vat", { category: "X" }, ["lines[0].vat.category -"]],
    [minimal, "lines.0.vat", { category: "S" }, ["lines[0].vat.rate -"]],
    [minimal, "lines.0.vat", { category: "S", rate: 0 }, ["lines[0].vat.rate BR-S-05"]],
    [minimal, "lines.0.vat", { category: "Z", rate: 0 }, ["lines[0].vat.rate -"]],
    [minimal, "lines.0.vat", { category: "E" }, ["lines[0].vat.exemptionReason BR-E-10"]],
    [minimal, "lines.0.vat", { category: "L" }, ["lines[0].vat.rate -"]],
    [minimal, "lines.0.vat", { category: "L", rate: -1 }, ["lines[0].vat.rate BR-AF-05"]],
    [minimal, "lines.0.vat", { category: "M", rate: 4, exemptionReason: "x" }, ["lines[0].vat.exemptionReason -"]],
    [{ ...minimal, seller: registered }, "lines.0.vat", { category: "M", rate: 4 }, ["seller.vatId BR-DE-16"]],
    [minimal, "lines.0.vat", { category: "B", rate: 22 }, ["seller.address.country BR-B-01", "buyer.address.country BR-B-01"]],
    [{ ...minimal, seller: registered, taxRepresentative: full.taxRepresentative! }, "lines.0.vat", { category: "G" }, []],
    [{ ...minimal, seller: registered, taxRepresentative: full.taxRepresentative! }, "lines.0.vat", O, ["taxRepresentative BR-O-02"]],
    [minimal, "lines.0.allowances", [{ reason: "x", amount: 0.1 + 0.2 }], ["lines[0].allowances[0].amount -"]],
    [minimal, "lines.0.allowances", [{ reason: "x", amount: "1.500" }], []],
    [minimal, "lines.0.allowances", [{ amount: 1 }], ["lines[0].allowances[0].reason BR-42"]],
    [minimal, "lines.0.allowances", [{ reason: "x", percent: 5 }], ["lines[0].allowances[0].baseAmount PEPPOL-EN16931-R041"]],
    [minimal, "lines.0.allowances", [{ reason: "x", percent: 5, baseAmount: 100, amount: 5 }], ["lines[0].allowances[0].amount PEPPOL-EN16931-R040"]],
    [minimal, "charges", [{ reason: "x", amount: 1 }], ["charges[0].vat -"]],
    [minimal, "period", {}, ["period BR-CO-19"]],
    [minimal, "period", { start: "2026-12-02", end: "2026-12-01" }, ["period.end BR-29"]],
    [full, "lines.0.period.start", "2026-11-30", ["lines[0].period.start PEPPOL-EN16931-R110"]],
    [full, "lines.0.period.end", "2027-01-01", ["lines[0].period.end PEPPOL-EN16931-R111"]],
    [full, "attachments", [full.attachments![0], full.attachments![0]], ["attachments[1].filename BR-DE-22"]],
    [full, "attachments.0.filename", undefined, ["attachments[0].filename -"]],
    [full, "attachments.0.content", undefined, ["attachments[0].content -"]],
    [full, "attachments.1.id", undefined, ["attachments[1].id BR-52"]],
    [full, "attachments.0.content", "Tag;Stunden", ["attachments[0].content -"]],
    [full, "lines.1.id", "A1", ["lines[1].id -"]],
    [full, "lines.0.id", "2", ["lines[1].id -"]],
    [minimal, "seller", { ...sellerWithoutVat, taxNumber: "29/815/08154" }, ["seller.vatId BR-CO-26"]],
    [minimal, "seller", registered, ["seller.vatId BR-DE-16"]],
    [minimal, "lines.0.vat", AE, ["buyer.vatId BR-AE-02"]],
    [minimal, "lines.0.vat", K, ["buyer.vatId BR-IC-02", "delivery.address BR-IC-12"]],
    [{ ...minimal, seller: registered }, "lines.0.vat", { category: "G" }, ["seller.vatId BR-G-02"]],
    [minimal, "lines.0.vat", O, ["seller.vatId BR-O-02"]],
    [{ ...minimal, seller: registered }, "lines", [{ ...minimal.lines[0]!, vat: O }, { ...minimal.lines[0]!, vat: { category: "E", exemptionReason: "x" } }], ["seller.vatId BR-DE-16", "lines[1].vat.category BR-O-11"]],
    [full, "charges.0.vat", { category: "E", exemptionReason: "Anderer Grund" }, ["charges[0].vat.exemptionReason -"]],
    [directDebit, "seller.identifiers", [{ value: "DE98ZZZ09999999999", scheme: "SEPA" }], ["seller.identifiers[0] -"]],
  ]
  it.each(cases.map((c) => [`${c[1]} → ${c[3].join(", ") || "accepted"}`, c] as const))("%s", (_, [base, field, value, expected]) => {
    expect(brief(inputIssues(set(base, parse(field), value)))).toEqual(expected)
  })

  it("needs the creditor identifier if its owner is given", () => {
    const input = { ...core, payee: { name: "Factor" }, payment: { method: "sepa-direct-debit", mandateId: "ref" } }
    expect(brief(inputIssues(input, "en16931"))).toEqual([])
    for (const creditorIdOwner of ["seller", "payee"]) expect(brief(inputIssues(set(input, ["payment", "creditorIdOwner"], creditorIdOwner), "en16931"))).toEqual(["payment.creditorId -"])
  })

  it("survives holes in a list", () => {
    expect(brief(inputIssues({ ...minimal, lines: [, minimal.lines[0]] }))).toEqual(["lines[0] -"])
  })

  it.each([undefined, null, "x", [], 5])("survives %o", (input) => {
    expect(brief(inputIssues(input))).toEqual([" -"])
  })

  it("does not allow split payment beside the standard rate", () => {
    const lines = [{ ...minimal.lines[0]!, vat: { category: "B", rate: 22 } }, minimal.lines[0]!]
    expect(brief(inputIssues({ ...minimal, lines }))).toContain("lines[1].vat.category BR-B-02")
  })

  it("does not repeat a full card number", () => {
    for (const cardNumber of ["4111 1111 1111 1111", 4111111111111111, "41111111"]) expect(JSON.stringify(inputIssues(set(card, ["payment", "cardNumber"], cardNumber)))).not.toMatch(/4111/)
  })

  it("reports all problems at once", () => {
    const { buyerReference, payment, ...rest } = minimal
    expect(brief(inputIssues({ ...rest, lines: [{ ...minimal.lines[0], unit: undefined }] }))).toEqual(["buyerReference BR-DE-15", "payment BR-DE-1", "lines[0].unit BR-23"])
  })

  it("does not write a second preceding invoice to CII, which has no place for it", async () => {
    const input = { ...minimal, precedingInvoices: [{ number: "1" }, { number: "2" }] }
    await createInvoice(input, { syntax: "ubl" })
    await expect(createInvoice(input, { syntax: "cii" })).rejects.toMatchObject({ _tag: "beleglint/InvoiceInputError", issues: [{ path: ["precedingInvoices", 1] }] })
  })
})

// Each case is valid in one syntax and an input error in the other. The guide lists them.
describe("what only one syntax can hold", () => {
  const { buyerReference, payment: _, ...unpaid } = minimal
  const line = minimal.lines[0]!
  const one = (vat: object, over: object = {}) => ({ ...minimal, lines: [{ ...line, quantity: 1, unitPrice: 1000, vat, ...over }] })
  const correction = (vat: unknown) => ({ ...one({ category: "S", rate: 19 }, { quantity: -1, unitPrice: "0.03" }), taxCurrency: { currency: "GBP", vat } })
  const withPayee = (seller: object, payee: object) => ({ ...minimal, seller: { ...minimal.seller, ...seller }, payee: { name: "Factoring Bank AG", ...payee } })
  const zero = { category: "L", rate: 0 }
  const split = one({ category: "B", rate: 22 }, { originCountry: "CN" })
  const italian = { postalCode: "00184", city: "Roma", country: "IT" }

  it.each<[string, "ubl" | "cii", unknown, string, Profile?]>([
    ["a note that starts like a subject code", "cii", { ...minimal, notes: ["#REG#wörtlich"] }, "notes[0] BR-CL-08"],
    ["a note with a subject code inside", "cii", { ...minimal, notes: ["x", { text: "Auftrag #123# storniert" }] }, "notes[1].text BR-CL-08"],
    ["a note with a subject code across lines", "cii", { ...minimal, notes: ["#A\r\nB#", "#A\rB#"] }, "notes[0] BR-CL-08, notes[1] BR-CL-08"],
    ["a UBL credit note with a due date, but no payment", "cii", { ...unpaid, typeCode: "381" }, "payment -", "en16931"],
    ["a foreign item with split payment", "cii", { ...split, seller: { ...minimal.seller, vatId: "IT12345678901", address: italian }, buyer: { ...minimal.buyer, address: italian } }, "lines[0].originCountry BR-B-01"],
    ["a rate below 0.5 % (M)", "cii", one({ category: "M", rate: "0.25" }), "lines[0].vat.rate BR-CO-17"],
    ["a rate below 0.5 % (L)", "cii", one({ category: "L", rate: "0.499" }), "lines[0].vat.rate BR-CO-17"],
    ["a space before the VAT ID", "ubl", { ...minimal, seller: { ...minimal.seller, vatId: " DE123456789" } }, "seller.vatId BR-CO-09"],
    ["a payee with the seller's trading name", "cii", withPayee({ tradingName: "Muster" }, { name: "Muster" }), "payee.name BR-17"],
    ["a payee with the seller's identifier in another scheme", "cii", withPayee({ identifiers: [{ value: "123", scheme: "0088" }] }, { identifier: { value: "123", scheme: "0002" } }), "payee.identifier BR-17"],
    ["several preceding invoices", "ubl", { ...minimal, precedingInvoices: [{ number: "1" }, { number: "2" }] }, "precedingInvoices[1] -"],
    ["rate 0 for L in a line", "ubl", one(zero), "lines[0].vat.rate BR-AF-05"],
    ["rate 0 for L in an allowance", "ubl", { ...minimal, allowances: [{ reason: "x", amount: 1, vat: zero }] }, "allowances[0].vat.rate BR-AF-06"],
    ["rate 0 for L in a charge", "ubl", { ...minimal, charges: [{ reason: "x", amount: 1, vat: zero }] }, "charges[0].vat.rate BR-AF-07"],
    ["negative VAT that is zero in the second currency", "ubl", correction(0), "taxCurrency.vat PEPPOL-EN16931-R055"],
    ["zero VAT that is negative in the second currency", "ubl", { ...one({ category: "Z" }), taxCurrency: { currency: "GBP", vat: "-0.01" } }, "taxCurrency.vat PEPPOL-EN16931-R055"],
    ["a payee with the seller's registration ID in another scheme", "ubl", withPayee({ registrationId: { value: "123", scheme: "0088" } }, { registrationId: { value: "123", scheme: "0002" } }), "payee.registrationId BR-17"],
  ])("%s", async (_, accepting, input, expected, profile = "xrechnung") => {
    expect((await createInvoice(input as InvoiceInput, { syntax: accepting, profile })).report?.valid).toBe(true)
    const error = await createInvoice(input as InvoiceInput, { syntax: accepting === "ubl" ? "cii" : "ubl", profile }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(InvoiceInputError)
    expect(brief((error as InvoiceInputError).issues).join(", ")).toBe(expected)
  })

  it.each<[string, unknown, Profile?]>([
    ["number signs that are no subject code", { ...minimal, notes: ["#1", "#AB#", "#A\r\n#", "#\r\n\r\n#", "#ABCD#", "a # bc # d"] }],
    ["a small amount at a rate below 0.5 %", one({ category: "M", rate: "0.25" }, { unitPrice: "197.99" })],
    ["a rate of 0.5 %", one({ category: "M", rate: "0.5" })],
    ["VAT that is negative in both currencies", correction("-0.01")],
    ["negative VAT that is zero in the second currency, without XRechnung", correction(0), "en16931"],
  ])("both can hold %s", async (_, input, profile = "xrechnung") => {
    for (const syntax of SYNTAXES) expect((await createInvoice(input as InvoiceInput, { syntax, profile })).report?.valid).toBe(true)
  })

  it.each(["1000", "125"])("neither can hold a standard rate below 0.5 %% with VAT of 0.50 or more (%s)", async (unitPrice) => {
    for (const syntax of SYNTAXES) {
      const error = await createInvoice(one({ category: "S", rate: "0.4" }, { unitPrice }) as InvoiceInput, { syntax }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(InvoiceInputError)
      expect(brief((error as InvoiceInputError).issues)).toEqual(["lines[0].vat.rate BR-CO-17"])
      expect((error as InvoiceInputError).message).not.toContain("Use CII")
    }
  })

  // A rejection by the rules would mean that an input check is missing.
  it("is never left to the rules", async () => {
    for (let seed = 1; seed <= 60; seed++)
      for (const [made, syntax] of [["ubl", "cii"], ["cii", "ubl"]] as const) {
        const error = await createInvoice(randomInvoice(seed, made), { syntax }).then(() => undefined, (e: unknown) => e)
        if (error) expect(error, `seed ${seed}`).toBeInstanceOf(InvoiceInputError)
      }
  }, 30_000)
})

// The default rule sets can rename their rules. The invoice is written without the input checks here.
describe("the rule an input error names", () => {
  const madeUp = peppolRules([rules("3.0.22"), rules("3.1.0")])
  const line = { ...minimal.lines[0]!, quantity: 1, unitPrice: 1000 }
  const { vatId: _, ...noVatId } = minimal.seller
  const at = (place: string, vat: object, over: object = {}) => ({ ...minimal, ...over, ...(place === "lines" ? { lines: [{ ...line, vat }] } : { [place]: [{ reason: "x", amount: 3, vat }] }) })
  const cases = ["lines", "allowances", "charges"].flatMap((place) => [
    ...["S", "L", "M"].flatMap((category) => [-1, 0].map((rate) => [`rate ${rate} for ${category} in ${place}`, at(place, { category, rate })] as const)),
    ...[{ category: "S", rate: 7 }, { category: "Z" }, { category: "E", exemptionReason: "x" }, { category: "L", rate: 7 }, { category: "M", rate: 7 }, { category: "AE" }, { category: "K" }, { category: "G" }].map(
      (vat) => [`${vat.category} in ${place} without VAT IDs`, { ...at(place, vat), seller: { ...noVatId, registrationId: { value: "HRB 1" } } }] as const,
    ),
    [`O in ${place} with VAT IDs`, at(place, { category: "O" })] as const,
  ])
  it.each(cases)("is one that fires: %s", async (_, value) => {
    const input = value as unknown as CoreInvoiceInput
    for (const profile of ["xrechnung", "en16931", "extended"] as const)
      for (const syntax of profile === "extended" ? (["cii"] as const) : SYNTAXES) {
        const definition = profileOf(profile)
        const issues = checkInput(input, definition)
        const calculated = calculate(input, new Issues(definition))
        if (!issues.list.length) checkSyntax(input, calculated, syntax, issues)
        const { root, namespaces } = (syntax === "ubl" ? toUbl : toCii)(input, calculated, definition)
        const fired = (await validate(serialise(root, namespaces).xml)).findings.map((f) => f.ruleId)
        for (const { ruleId } of issues.list) if (ruleId) expect(fired, `${profile} ${syntax}`).toContain(ruleId)
      }
    const definition = profileOf("peppol")
    const validator = createValidator({ customRuleSets: await madeUp })
    // One day before the EN 16931 rules change, and that day.
    for (const issueDate of ["2027-02-21", "2027-02-22"]) {
      const issues = checkInput({ ...input, issueDate }, definition)
      const { root, namespaces } = toUbl({ ...input, issueDate }, calculate(input, new Issues(definition)), definition)
      const fired = (await validator.validate(serialise(root, namespaces).xml)).findings.map((f) => f.ruleId)
      for (const { ruleId } of issues.list) if (ruleId) expect(fired, `peppol ${issueDate}`).toContain(ruleId)
    }
  })
})

describe("findings of the official rules", () => {
  const cases: Array<[InvoiceInput, string, unknown, string]> = [
    [full, "notes.2.subjectCode", "XXX", "BR-CL-08"],
    [full, "invoicedObject.scheme", "NOPE", "BR-CL-07"],
    [full, "delivery.locationId.scheme", "9", "BR-CL-26"],
    [full, "lines.0.standardItemId.scheme", "9", "BR-CL-21"],
    [full, "lines.0.classifications.1.list", "NOPE", "BR-CL-13"],
    [full, "lines.0.originCountry", "XX", "BR-CL-15"],
    [full, "lines.0.invoicedObject.scheme", "NOPE", "BR-CL-07"],
    [{ ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", furtherAccounts: [{ iban: "x" }] } }, "payment.furtherAccounts.0.iban", "DE00", "BR-DE-19"],
    [full, "currency", "XXY", "BR-CL-04"],
    [full, "seller.address.country", "XX", "BR-CL-14"],
    [full, "buyer.electronicAddress.scheme", "NOPE", "BR-CL-25"],
    [full, "seller.vatId", "123456789", "BR-CO-09"],
    [full, "seller.identifiers.1.scheme", "9", "BR-CL-10"],
    [full, "buyer.registrationId.scheme", "9", "BR-CL-11"],
    [full, "lines.0.unit", "Stunde", "BR-CL-23"],
    [full, "lines.2.vat.exemptionCode", "NOPE", "BR-CL-22"],
    [full, "lines.0.charges.0.reasonCode", "ZZZZ", "BR-CL-20"],
    [full, "attachments.0.mimeType", "text/html", "BR-CL-24"],
    [minimal, "paymentTerms", "#SKONTO#", "BR-DE-18"],
    [minimal, "payment.iban", "DE00", "BR-DE-19"],
    [directDebit, "payment.debtorIban", "DE00", "BR-DE-20"],
    [cash, "payment.code", "99", "BR-CL-16"],
    [full, "taxCurrency.currency", "XXY", "BR-CL-05"],
    [full, "payee.identifier.scheme", "9", "BR-CL-10"],
    [full, "payee.registrationId.scheme", "9", "BR-CL-11"],
    [full, "taxRepresentative.vatId", "123456789", "BR-CO-09"],
    [full, "taxRepresentative.address.country", "XX", "BR-CL-14"],
    [minimal, "seller.contact.phone", "1", "BR-DE-27"],
    [minimal, "seller.contact.email", "x", "BR-DE-28"],
  ]
  it.each(cases.map((c) => [c[3], c[1], c] as const))("%s names the field %s", async (_ruleId, _field, [base, field, value, ruleId]) => {
    for (const syntax of SYNTAXES) {
      const issues = await createInvoice(set(base, parse(field), value), { syntax }).then(
        (r) => r.issues,
        (e) => (e as InvoiceRejectedError).issues,
      )
      expect(issues.filter((i) => i.ruleId === ruleId)).toMatchObject([{ path: parse(field), exact: true, source: "rule" }])
    }
  })

  it("rejects with the XML and the report", async () => {
    const error = await createInvoice(set(full, ["currency"], "XXY"), { syntax: "ubl" }).catch((e: unknown) => e as InvoiceRejectedError)
    expect(error).toBeInstanceOf(InvoiceRejectedError)
    expect(error).toMatchObject({ _tag: "beleglint/InvoiceRejectedError", report: { valid: false } })
    expect((error as InvoiceRejectedError).xml).toContain("XXY")
    expect((error as Error).message).toMatch(/currency: .*\[BR-CL-04\]/)
  })
})

describe("Effect API", () => {
  const layer = Beleglint.Validator.layer().pipe(Layer.provide(Beleglint.RuleFiles.layer(Beleglint.RuleFiles.fromSource(defaultRuleSource()))))
  it("creates invoices and fails with typed errors", async () => {
    const program = Effect.gen(function* () {
      const created = yield* Beleglint.createInvoice(minimal, { syntax: "ubl" })
      const wrong = yield* Beleglint.createInvoice(set(minimal, ["number"], undefined), { syntax: "ubl" }).pipe(Effect.catchTag("beleglint/InvoiceInputError", (e) => Effect.succeed(e.issues)))
      const rejected = yield* Beleglint.createInvoice(set(minimal, ["currency"], "XXY"), { syntax: "ubl" }).pipe(Effect.flip)
      return { created, wrong, rejected }
    })
    const { created, wrong, rejected } = await Effect.runPromise(program.pipe(Effect.provide(layer)))
    expect(created.totals.due).toBe("1356.60")
    expect(wrong).toMatchObject([{ path: ["number"], ruleId: "BR-02" }])
    expect(rejected._tag).toBe("beleglint/InvoiceRejectedError")
  })

  it("creates Peppol invoices only with the rules for them", async () => {
    const create = Beleglint.createInvoice(peppol, { syntax: "ubl", profile: "peppol" })
    expect(await Effect.runPromise(create.pipe(Effect.flip, Effect.provide(layer)))).toMatchObject({ _tag: "beleglint/NoMatchingRuleSet", advice: { code: "peppol-rules" } })
    const report = await validate((await createInvoice(core, { syntax: "ubl", profile: "en16931" })).xml)
    const other = Layer.succeed(Beleglint.Validator.Service, { validate: () => Effect.succeed(report) } as never)
    expect(await Effect.runPromise(create.pipe(Effect.flip, Effect.provide(other)))).toMatchObject({ _tag: "beleglint/NoMatchingRuleSet", advice: { code: "peppol-rules" } })
  })
})
