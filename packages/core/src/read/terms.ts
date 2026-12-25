// EN 16931 terms whose content does not always fit InvoiceInput, even in a valid invoice, by path below
// the root element. They only label what is reported. BT-90 in UBL and BT-111 depend on a value next
// to them and are labelled by the readers.
type Terms = Readonly<Record<string, string>>

export const UBL_TERMS: Terms = {
  "cbc:TaxCurrencyCode": "BT-6",
  "cac:PaymentMeans/cbc:PaymentMeansCode/@name": "BT-82",
  "cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID": "BT-84",
  "cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:Name": "BT-85",
  "cac:PaymentMeans/cac:PayeeFinancialAccount/cac:FinancialInstitutionBranch/cbc:ID": "BT-86",
  "cac:PaymentMeans/cac:PaymentMandate/cac:PayerFinancialAccount/cbc:ID": "BT-91",
  "cac:PaymentMeans/cac:CardAccount/cbc:PrimaryAccountNumberID": "BT-87",
  "cac:PaymentMeans/cac:CardAccount/cbc:HolderName": "BT-88",
  "cac:PaymentMeans/cac:PaymentMandate/cbc:ID": "BT-89",
  "cac:InvoiceLine/cac:Price/cac:AllowanceCharge/cbc:Amount": "BT-147",
  "cac:InvoiceLine/cac:Price/cac:AllowanceCharge/cbc:BaseAmount": "BT-148",
  "cac:InvoiceLine/cac:Item/cac:ClassifiedTaxCategory/cbc:ID": "BT-151",
  "cac:CreditNoteLine/cac:Price/cac:AllowanceCharge/cbc:Amount": "BT-147",
  "cac:CreditNoteLine/cac:Price/cac:AllowanceCharge/cbc:BaseAmount": "BT-148",
  "cac:CreditNoteLine/cac:Item/cac:ClassifiedTaxCategory/cbc:ID": "BT-151",
}

export const CII_TERMS: Terms = {
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:TaxCurrencyCode": "BT-6",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:Information": "BT-82",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:IBANID": "BT-84",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:ProprietaryID": "BT-84",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:AccountName": "BT-85",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeeSpecifiedCreditorFinancialInstitution/ram:BICID": "BT-86",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayerPartyDebtorFinancialAccount/ram:IBANID": "BT-91",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayerPartyDebtorFinancialAccount/ram:ProprietaryID": "BT-91",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:ApplicableTradeSettlementFinancialCard/ram:ID": "BT-87",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:ApplicableTradeSettlementFinancialCard/ram:CardholderName": "BT-88",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradePaymentTerms/ram:DirectDebitMandateID": "BT-89",
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:CreditorReferenceID": "BT-90",
  "rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem/ram:SpecifiedLineTradeAgreement/ram:GrossPriceProductTradePrice/ram:AppliedTradeAllowanceCharge/ram:ActualAmount": "BT-147",
  "rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem/ram:SpecifiedLineTradeAgreement/ram:GrossPriceProductTradePrice/ram:ChargeAmount": "BT-148",
  "rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem/ram:SpecifiedLineTradeSettlement/ram:ApplicableTradeTax/ram:CategoryCode": "BT-151",
}
