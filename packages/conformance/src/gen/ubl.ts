// Invoice → UBL 2.1 Invoice / CreditNote XML (element order per the UBL 2.1 XSD).
import { amount, CREDITOR_ID, type Invoice, type Party } from "./model.ts"
import { el, t } from "./xml.ts"


const party = (p: Party, creditorId?: string) =>
  el(
    "cac:Party",
    [
      t("cbc:EndpointID", p.endpoint.id, { schemeID: p.endpoint.scheme }),
      creditorId ? el("cac:PartyIdentification", t("cbc:ID", creditorId, { schemeID: "SEPA" })) : "",
      el("cac:PartyName", t("cbc:Name", p.name)),
      el(
        "cac:PostalAddress",
        [t("cbc:StreetName", p.street), t("cbc:CityName", p.city), t("cbc:PostalZone", p.postcode), el("cac:Country", t("cbc:IdentificationCode", p.country))].join(""),
      ),
      p.vatId ? el("cac:PartyTaxScheme", t("cbc:CompanyID", p.vatId) + el("cac:TaxScheme", t("cbc:ID", "VAT"))) : "",
      p.taxNumber ? el("cac:PartyTaxScheme", t("cbc:CompanyID", p.taxNumber) + el("cac:TaxScheme", t("cbc:ID", "FC"))) : "",
      el("cac:PartyLegalEntity", t("cbc:RegistrationName", p.name) + (p.legalId ? t("cbc:CompanyID", p.legalId) : "")),
      el("cac:Contact", t("cbc:Name", p.contact.name) + t("cbc:Telephone", p.contact.phone) + t("cbc:ElectronicMail", p.contact.email)),
    ].join(""),
  )

export const toUbl = (inv: Invoice): string => {
  const credit = inv.typeCode === "381"
  const root = credit ? "CreditNote" : "Invoice"
  const ns = credit ? "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" : "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  const cur = { currencyID: inv.currency }
  const taxCategory = (name: string, category: string, rate: number, exemption?: { reason?: string; code?: string }, breakdown = false) =>
    el(
      name,
      [
        t("cbc:ID", category),
        category === "O" && !breakdown ? "" : t("cbc:Percent", String(rate)),
        exemption?.code ? t("cbc:TaxExemptionReasonCode", exemption.code) : "",
        exemption?.reason ? t("cbc:TaxExemptionReason", exemption.reason) : "",
        el("cac:TaxScheme", t("cbc:ID", "VAT")),
      ].join(""),
    )
  const lineEl = credit ? "cac:CreditNoteLine" : "cac:InvoiceLine"
  const qtyEl = credit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity"
  const body = [
    t("cbc:CustomizationID", inv.specificationId),
    t("cbc:ProfileID", "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"),
    t("cbc:ID", inv.number),
    t("cbc:IssueDate", inv.issueDate),
    credit ? "" : t("cbc:DueDate", inv.dueDate),
    t(credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode", inv.typeCode),
    inv.note ? t("cbc:Note", inv.note) : "",
    t("cbc:DocumentCurrencyCode", inv.currency),
    t("cbc:BuyerReference", inv.buyerReference),
    inv.period ? el("cac:InvoicePeriod", t("cbc:StartDate", inv.period.start) + t("cbc:EndDate", inv.period.end)) : "",
    inv.orderReference ? el("cac:OrderReference", t("cbc:ID", inv.orderReference)) : "",
    inv.precedingInvoice ? el("cac:BillingReference", el("cac:InvoiceDocumentReference", t("cbc:ID", inv.precedingInvoice.id) + t("cbc:IssueDate", inv.precedingInvoice.date))) : "",
    el("cac:AccountingSupplierParty", party(inv.seller, inv.paymentMeans.code === "59" ? CREDITOR_ID : undefined)),
    el("cac:AccountingCustomerParty", party(inv.buyer)),
    inv.delivery
      ? el(
          "cac:Delivery",
          (inv.delivery.date ? t("cbc:ActualDeliveryDate", inv.delivery.date) : "") +
            el(
              "cac:DeliveryLocation",
              el("cac:Address", t("cbc:StreetName", inv.delivery.street) + t("cbc:CityName", inv.delivery.city) + t("cbc:PostalZone", inv.delivery.postcode) + el("cac:Country", t("cbc:IdentificationCode", inv.delivery.country))),
            ),
        )
      : "",
    el(
      "cac:PaymentMeans",
      t("cbc:PaymentMeansCode", inv.paymentMeans.code) +
        (["58", "30"].includes(inv.paymentMeans.code) ? el("cac:PayeeFinancialAccount", t("cbc:ID", inv.paymentMeans.iban)) : "") +
        (inv.paymentMeans.code === "59" ? el("cac:PaymentMandate", t("cbc:ID", "MANDATE-1") + el("cac:PayerFinancialAccount", t("cbc:ID", inv.paymentMeans.iban))) : ""),
    ),
    inv.paymentTerms ? el("cac:PaymentTerms", t("cbc:Note", inv.paymentTerms)) : "",
    ...inv.docAllowancesCharges.map((d) =>
      el(
        "cac:AllowanceCharge",
        [
          t("cbc:ChargeIndicator", String(d.charge)),
          t("cbc:AllowanceChargeReasonCode", d.reasonCode),
          t("cbc:AllowanceChargeReason", d.reason),
          t("cbc:Amount", amount(d.amount), cur),
          taxCategory("cac:TaxCategory", d.category, d.rate),
        ].join(""),
      ),
    ),
    el(
      "cac:TaxTotal",
      t("cbc:TaxAmount", amount(inv.totals.tax), cur) +
        inv.vat
          .map((v) =>
            el(
              "cac:TaxSubtotal",
              t("cbc:TaxableAmount", amount(v.taxable), cur) +
                t("cbc:TaxAmount", amount(v.tax), cur) +
                taxCategory("cac:TaxCategory", v.category, v.rate, { ...(v.exemptionReason ? { reason: v.exemptionReason } : {}), ...(v.exemptionCode ? { code: v.exemptionCode } : {}) }, true),
            ),
          )
          .join(""),
    ),
    el(
      "cac:LegalMonetaryTotal",
      [
        t("cbc:LineExtensionAmount", amount(inv.totals.lineTotal), cur),
        t("cbc:TaxExclusiveAmount", amount(inv.totals.taxExclusive), cur),
        t("cbc:TaxInclusiveAmount", amount(inv.totals.taxInclusive), cur),
        inv.totals.allowances ? t("cbc:AllowanceTotalAmount", amount(inv.totals.allowances), cur) : "",
        inv.totals.charges ? t("cbc:ChargeTotalAmount", amount(inv.totals.charges), cur) : "",
        inv.totals.prepaid ? t("cbc:PrepaidAmount", amount(inv.totals.prepaid), cur) : "",
        t("cbc:PayableAmount", amount(inv.totals.payable), cur),
      ].join(""),
    ),
    ...inv.lines.map((l) =>
      el(
        lineEl,
        [
          t("cbc:ID", l.id),
          t(qtyEl, String(l.quantity), { unitCode: l.unitCode }),
          t("cbc:LineExtensionAmount", amount(l.net), cur),
          l.period ? el("cac:InvoicePeriod", t("cbc:StartDate", l.period.start) + t("cbc:EndDate", l.period.end)) : "",
          l.allowance
            ? el("cac:AllowanceCharge", t("cbc:ChargeIndicator", "false") + t("cbc:AllowanceChargeReason", l.allowance.reason) + t("cbc:Amount", amount(l.allowance.amount), cur))
            : "",
          l.charge ? el("cac:AllowanceCharge", t("cbc:ChargeIndicator", "true") + t("cbc:AllowanceChargeReason", l.charge.reason) + t("cbc:Amount", amount(l.charge.amount), cur)) : "",
          el("cac:Item", t("cbc:Name", l.name) + taxCategory("cac:ClassifiedTaxCategory", l.category, l.rate)),
          el("cac:Price", t("cbc:PriceAmount", amount(l.price), cur) + (l.baseQuantity !== 1 ? t("cbc:BaseQuantity", String(l.baseQuantity), { unitCode: l.unitCode }) : "")),
        ].join(""),
      ),
    ),
  ].join("")
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${ns}" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${body}</${root}>\n`
}
