// Invoice → UN/CEFACT CII D16B XML (element order per the CII D16B XSD).
import { amount, CREDITOR_ID, type Invoice, type Party } from "./model.ts"
import { el, t } from "./xml.ts"

const date = (name: string, iso: string) => el(name, t("udt:DateTimeString", iso.replace(/-/g, ""), { format: "102" }))

const party = (name: string, p: Party) =>
  el(
    name,
    [
      t("ram:Name", p.name),
      p.legalId ? el("ram:SpecifiedLegalOrganization", t("ram:ID", p.legalId)) : "",
      el(
        "ram:DefinedTradeContact",
        t("ram:PersonName", p.contact.name) + el("ram:TelephoneUniversalCommunication", t("ram:CompleteNumber", p.contact.phone)) + el("ram:EmailURIUniversalCommunication", t("ram:URIID", p.contact.email)),
      ),
      el("ram:PostalTradeAddress", t("ram:PostcodeCode", p.postcode) + t("ram:LineOne", p.street) + t("ram:CityName", p.city) + t("ram:CountryID", p.country)),
      el("ram:URIUniversalCommunication", t("ram:URIID", p.endpoint.id, { schemeID: p.endpoint.scheme })),
      p.vatId ? el("ram:SpecifiedTaxRegistration", t("ram:ID", p.vatId, { schemeID: "VA" })) : "",
      p.taxNumber ? el("ram:SpecifiedTaxRegistration", t("ram:ID", p.taxNumber, { schemeID: "FC" })) : "",
    ].join(""),
  )

export const toCii = (inv: Invoice): string => {
  const cur = { currencyID: inv.currency }
  const tradeTax = (category: string, rate: number, extra: { calculated?: number; basis?: number; reason?: string; code?: string } = {}) =>
    el(
      "ram:ApplicableTradeTax",
      [
        extra.calculated !== undefined ? t("ram:CalculatedAmount", amount(extra.calculated)) : "",
        t("ram:TypeCode", "VAT"),
        extra.reason ? t("ram:ExemptionReason", extra.reason) : "",
        extra.basis !== undefined ? t("ram:BasisAmount", amount(extra.basis)) : "",
        t("ram:CategoryCode", category),
        extra.code ? t("ram:ExemptionReasonCode", extra.code) : "",
        // XRechnung BR-DE-14 wants BT-119 in the breakdown even for "O" (lines must omit it, BR-O-05).
        category === "O" && extra.basis === undefined ? "" : t("ram:RateApplicablePercent", String(rate)),
      ].join(""),
    )
  const ac = (charge: boolean, amt: number, reason: string, reasonCode?: string, tax?: { category: string; rate: number }) =>
    el(
      "ram:SpecifiedTradeAllowanceCharge",
      [
        el("ram:ChargeIndicator", t("udt:Indicator", String(charge))),
        t("ram:ActualAmount", amount(amt)),
        reasonCode ? t("ram:ReasonCode", reasonCode) : "",
        t("ram:Reason", reason),
        tax ? el("ram:CategoryTradeTax", t("ram:TypeCode", "VAT") + t("ram:CategoryCode", tax.category) + (tax.category === "O" ? "" : t("ram:RateApplicablePercent", String(tax.rate)))) : "",
      ].join(""),
    )
  const lines = inv.lines.map((l) =>
    el(
      "ram:IncludedSupplyChainTradeLineItem",
      [
        el("ram:AssociatedDocumentLineDocument", t("ram:LineID", l.id)),
        el("ram:SpecifiedTradeProduct", t("ram:Name", l.name)),
        el(
          "ram:SpecifiedLineTradeAgreement",
          el("ram:NetPriceProductTradePrice", t("ram:ChargeAmount", amount(l.price)) + (l.baseQuantity !== 1 ? t("ram:BasisQuantity", String(l.baseQuantity), { unitCode: l.unitCode }) : "")),
        ),
        el("ram:SpecifiedLineTradeDelivery", t("ram:BilledQuantity", String(l.quantity), { unitCode: l.unitCode })),
        el(
          "ram:SpecifiedLineTradeSettlement",
          [
            tradeTax(l.category, l.rate),
            l.period ? el("ram:BillingSpecifiedPeriod", date("ram:StartDateTime", l.period.start) + date("ram:EndDateTime", l.period.end)) : "",
            l.allowance ? ac(false, l.allowance.amount, l.allowance.reason) : "",
            l.charge ? ac(true, l.charge.amount, l.charge.reason) : "",
            el("ram:SpecifiedTradeSettlementLineMonetarySummation", t("ram:LineTotalAmount", amount(l.net))),
          ].join(""),
        ),
      ].join(""),
    ),
  )
  const tx = [
    ...lines,
    el(
      "ram:ApplicableHeaderTradeAgreement",
      [
        t("ram:BuyerReference", inv.buyerReference),
        party("ram:SellerTradeParty", inv.seller),
        party("ram:BuyerTradeParty", inv.buyer),
        inv.orderReference ? el("ram:BuyerOrderReferencedDocument", t("ram:IssuerAssignedID", inv.orderReference)) : "",
      ].join(""),
    ),
    el(
      "ram:ApplicableHeaderTradeDelivery",
      inv.delivery
        ? el(
            "ram:ShipToTradeParty",
            el("ram:PostalTradeAddress", t("ram:PostcodeCode", inv.delivery.postcode) + t("ram:LineOne", inv.delivery.street) + t("ram:CityName", inv.delivery.city) + t("ram:CountryID", inv.delivery.country)),
          ) + (inv.delivery.date ? el("ram:ActualDeliverySupplyChainEvent", date("ram:OccurrenceDateTime", inv.delivery.date)) : "")
        : "",
    ),
    el(
      "ram:ApplicableHeaderTradeSettlement",
      [
        inv.paymentMeans.code === "59" ? t("ram:CreditorReferenceID", CREDITOR_ID) : "",
        t("ram:InvoiceCurrencyCode", inv.currency),
        el(
          "ram:SpecifiedTradeSettlementPaymentMeans",
          t("ram:TypeCode", inv.paymentMeans.code) +
            (inv.paymentMeans.code === "59"
              ? el("ram:PayerPartyDebtorFinancialAccount", t("ram:IBANID", inv.paymentMeans.iban))
              : ["58", "30"].includes(inv.paymentMeans.code)
                ? el("ram:PayeePartyCreditorFinancialAccount", t("ram:IBANID", inv.paymentMeans.iban))
                : ""),
        ),
        ...inv.vat.map((v) =>
          tradeTax(v.category, v.rate, { calculated: v.tax, basis: v.taxable, ...(v.exemptionReason ? { reason: v.exemptionReason } : {}), ...(v.exemptionCode ? { code: v.exemptionCode } : {}) }),
        ),
        inv.period ? el("ram:BillingSpecifiedPeriod", date("ram:StartDateTime", inv.period.start) + date("ram:EndDateTime", inv.period.end)) : "",
        ...inv.docAllowancesCharges.map((d) => ac(d.charge, d.amount, d.reason, d.reasonCode, { category: d.category, rate: d.rate })),
        el(
          "ram:SpecifiedTradePaymentTerms",
          (inv.paymentTerms ? t("ram:Description", inv.paymentTerms) : "") + date("ram:DueDateDateTime", inv.dueDate) + (inv.paymentMeans.code === "59" ? t("ram:DirectDebitMandateID", "MANDATE-1") : ""),
        ),
        el(
          "ram:SpecifiedTradeSettlementHeaderMonetarySummation",
          [
            t("ram:LineTotalAmount", amount(inv.totals.lineTotal)),
            inv.totals.charges ? t("ram:ChargeTotalAmount", amount(inv.totals.charges)) : "",
            inv.totals.allowances ? t("ram:AllowanceTotalAmount", amount(inv.totals.allowances)) : "",
            t("ram:TaxBasisTotalAmount", amount(inv.totals.taxExclusive)),
            t("ram:TaxTotalAmount", amount(inv.totals.tax), cur),
            t("ram:GrandTotalAmount", amount(inv.totals.taxInclusive)),
            inv.totals.prepaid ? t("ram:TotalPrepaidAmount", amount(inv.totals.prepaid)) : "",
            t("ram:DuePayableAmount", amount(inv.totals.payable)),
          ].join(""),
        ),
        inv.precedingInvoice ? el("ram:InvoiceReferencedDocument", t("ram:IssuerAssignedID", inv.precedingInvoice.id) + el("ram:FormattedIssueDateTime", t("qdt:DateTimeString", inv.precedingInvoice.date.replace(/-/g, ""), { format: "102" }))) : "",
      ].join(""),
    ),
  ].join("")
  const body = [
    el(
      "rsm:ExchangedDocumentContext",
      el("ram:BusinessProcessSpecifiedDocumentContextParameter", t("ram:ID", "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0")) + el("ram:GuidelineSpecifiedDocumentContextParameter", t("ram:ID", inv.specificationId)),
    ),
    el("rsm:ExchangedDocument", t("ram:ID", inv.number) + t("ram:TypeCode", inv.typeCode) + date("ram:IssueDateTime", inv.issueDate) + (inv.note ? el("ram:IncludedNote", t("ram:Content", inv.note)) : "")),
    el("rsm:SupplyChainTradeTransaction", tx),
  ].join("")
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">${body}</rsm:CrossIndustryInvoice>\n`
}
