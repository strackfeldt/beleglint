// InvoiceInput → UBL 2.1 Invoice or CreditNote. The order of elements is that of the XML Schema.
import { lineId, type Path } from "./check.ts"
import { formatCents, money, normalise } from "./decimal.ts"
import { BUSINESS_PROCESS, compactIban, type Document, percentPart, SPECIFICATION, toBase64 } from "./shared.ts"
import { adjustmentCents, type Calculated, rateOf } from "./totals.ts"
import { attr, group, leaf, type XmlNode } from "./tree.ts"
import type { Address, Adjustment, Buyer, InvoiceInput, Period, Seller, Vat } from "./types.ts"

const vatScheme = group("cac:TaxScheme", [leaf("cbc:ID", "VAT")])

const address = (name: string, a: Address, path: Path) =>
  group(
    name,
    [
      leaf("cbc:StreetName", a.line1, [...path, "line1"]),
      leaf("cbc:AdditionalStreetName", a.line2, [...path, "line2"]),
      leaf("cbc:CityName", a.city, [...path, "city"]),
      leaf("cbc:PostalZone", a.postalCode, [...path, "postalCode"]),
      leaf("cbc:CountrySubentity", a.subdivision, [...path, "subdivision"]),
      group("cac:AddressLine", [leaf("cbc:Line", a.line3, [...path, "line3"])]),
      group("cac:Country", [leaf("cbc:IdentificationCode", a.country, [...path, "country"])]),
    ],
    path,
  )

const party = (p: Seller | Buyer, path: Path, creditorId?: string) => {
  const identifiers = "identifier" in p && p.identifier ? [{ ...p.identifier, path: [...path, "identifier"] }] : "identifiers" in p ? (p.identifiers ?? []).map((id, i) => ({ ...id, path: [...path, "identifiers", i] })) : []
  const taxNumber = "taxNumber" in p ? p.taxNumber : undefined
  return group("cac:Party", [
    leaf("cbc:EndpointID", p.electronicAddress.value, [...path, "electronicAddress", "value"], { schemeID: attr(p.electronicAddress.scheme, [...path, "electronicAddress", "scheme"]) }),
    identifiers.map((id) => group("cac:PartyIdentification", [leaf("cbc:ID", id.value, [...id.path, "value"], { schemeID: attr(id.scheme, [...id.path, "scheme"]) })])),
    group("cac:PartyIdentification", [leaf("cbc:ID", creditorId, ["payment", "creditorId"], { schemeID: attr("SEPA") })]),
    group("cac:PartyName", [leaf("cbc:Name", p.tradingName, [...path, "tradingName"])]),
    address("cac:PostalAddress", p.address, [...path, "address"]),
    p.vatId === undefined ? undefined : group("cac:PartyTaxScheme", [leaf("cbc:CompanyID", p.vatId, [...path, "vatId"]), vatScheme], [...path, "vatId"]),
    taxNumber === undefined
      ? undefined
      : group("cac:PartyTaxScheme", [leaf("cbc:CompanyID", taxNumber, [...path, "taxNumber"]), group("cac:TaxScheme", [leaf("cbc:ID", "FC")])], [...path, "taxNumber"]),
    group("cac:PartyLegalEntity", [
      leaf("cbc:RegistrationName", p.name, [...path, "name"]),
      leaf("cbc:CompanyID", p.registrationId?.value, [...path, "registrationId", "value"], { schemeID: attr(p.registrationId?.scheme, [...path, "registrationId", "scheme"]) }),
      leaf("cbc:CompanyLegalForm", "legalInfo" in p ? p.legalInfo : undefined, [...path, "legalInfo"]),
    ]),
    group(
      "cac:Contact",
      [leaf("cbc:Name", p.contact?.name, [...path, "contact", "name"]), leaf("cbc:Telephone", p.contact?.phone, [...path, "contact", "phone"]), leaf("cbc:ElectronicMail", p.contact?.email, [...path, "contact", "email"])],
      [...path, "contact"],
    ),
  ])
}

const period = (p: Period | undefined, path: Path) => group("cac:InvoicePeriod", [leaf("cbc:StartDate", p?.start, [...path, "start"]), leaf("cbc:EndDate", p?.end, [...path, "end"])], path)

/** Lines and adjustments must not state a rate for category O; the breakdown must. */
const taxCategory = (name: string, vat: Vat, path: Path) =>
  group(name, [leaf("cbc:ID", vat.category, [...path, "category"]), vat.category === "O" ? undefined : leaf("cbc:Percent", rateOf(vat), [...path, "rate"]), vatScheme], path)

export const toUbl = (invoice: InvoiceInput, { lineNets, groups, totals }: Calculated): Document => {
  const credit = invoice.typeCode === "381"
  const currency = invoice.currency ?? "EUR"
  const amount = (name: string, value: string | undefined, path?: Path) => leaf(name, value, path, { currencyID: attr(currency, ["currency"]) })

  const adjustments = (list: ReadonlyArray<Adjustment & { readonly vat?: Vat }> | undefined, charge: boolean, path: Path) =>
    (list ?? []).map((a, i) => {
      const at = [...path, charge ? "charges" : "allowances", i]
      const percent = percentPart(a)
      return group(
        "cac:AllowanceCharge",
        [
          leaf("cbc:ChargeIndicator", String(charge)),
          leaf("cbc:AllowanceChargeReasonCode", a.reasonCode, [...at, "reasonCode"]),
          leaf("cbc:AllowanceChargeReason", a.reason, [...at, "reason"]),
          leaf("cbc:MultiplierFactorNumeric", percent && normalise(percent.percent), [...at, "percent"]),
          amount("cbc:Amount", formatCents(adjustmentCents(a)), [...at, percent ? "percent" : "amount"]),
          amount("cbc:BaseAmount", percent && money(percent.baseAmount), [...at, "baseAmount"]),
          a.vat ? taxCategory("cac:TaxCategory", a.vat, [...at, "vat"]) : undefined,
        ],
        at,
      )
    })

  const { payment, delivery } = invoice
  const paymentMeans = group(
    "cac:PaymentMeans",
    [
      leaf(
        "cbc:PaymentMeansCode",
        payment.method === "transfer" ? (payment.code ?? "58") : payment.method === "sepa-direct-debit" ? "59" : payment.code,
        ["payment", payment.method === "sepa-direct-debit" ? "method" : "code"],
        { name: attr(payment.method === "other" ? payment.text : undefined, ["payment", "text"]) },
      ),
      credit ? leaf("cbc:PaymentDueDate", invoice.dueDate, ["dueDate"]) : undefined,
      leaf("cbc:PaymentID", payment.reference, ["payment", "reference"]),
      payment.method === "transfer"
        ? group("cac:PayeeFinancialAccount", [
            leaf("cbc:ID", compactIban(payment.iban), ["payment", "iban"]),
            leaf("cbc:Name", payment.accountName, ["payment", "accountName"]),
            group("cac:FinancialInstitutionBranch", [leaf("cbc:ID", payment.bic, ["payment", "bic"])]),
          ])
        : undefined,
      payment.method === "sepa-direct-debit"
        ? group("cac:PaymentMandate", [
            leaf("cbc:ID", payment.mandateId, ["payment", "mandateId"]),
            group("cac:PayerFinancialAccount", [leaf("cbc:ID", compactIban(payment.debtorIban), ["payment", "debtorIban"])]),
          ])
        : undefined,
    ],
    ["payment"],
  )

  const body: ReadonlyArray<XmlNode | undefined | ReadonlyArray<XmlNode | undefined>> = [
    leaf("cbc:CustomizationID", SPECIFICATION),
    leaf("cbc:ProfileID", BUSINESS_PROCESS),
    leaf("cbc:ID", invoice.number, ["number"]),
    leaf("cbc:IssueDate", invoice.issueDate, ["issueDate"]),
    credit ? undefined : leaf("cbc:DueDate", invoice.dueDate, ["dueDate"]),
    leaf(credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode", invoice.typeCode ?? "380", ["typeCode"]),
    (invoice.notes ?? []).map((note, i) => leaf("cbc:Note", note, ["notes", i])),
    leaf("cbc:DocumentCurrencyCode", currency, ["currency"]),
    leaf("cbc:BuyerReference", invoice.buyerReference, ["buyerReference"]),
    period(invoice.period, ["period"]),
    group("cac:OrderReference", [leaf("cbc:ID", invoice.orderReference, ["orderReference"])]),
    (invoice.precedingInvoices ?? []).map((p, i) =>
      group("cac:BillingReference", [
        group("cac:InvoiceDocumentReference", [leaf("cbc:ID", p.number, ["precedingInvoices", i, "number"]), leaf("cbc:IssueDate", p.issueDate, ["precedingInvoices", i, "issueDate"])], ["precedingInvoices", i]),
      ]),
    ),
    group("cac:ContractDocumentReference", [leaf("cbc:ID", invoice.contractReference, ["contractReference"])]),
    // A credit note has no ProjectReference; EN 16931 puts the project here, marked with code 50.
    credit && invoice.projectReference !== undefined
      ? group("cac:AdditionalDocumentReference", [leaf("cbc:ID", invoice.projectReference, ["projectReference"]), leaf("cbc:DocumentTypeCode", "50")], ["projectReference"])
      : undefined,
    (invoice.attachments ?? []).map((a, i) =>
      group(
        "cac:AdditionalDocumentReference",
        [
          leaf("cbc:ID", a.id, ["attachments", i, "id"]),
          leaf("cbc:DocumentDescription", a.description, ["attachments", i, "description"]),
          group("cac:Attachment", [
            leaf("cbc:EmbeddedDocumentBinaryObject", toBase64(a.content), ["attachments", i, "content"], {
              mimeCode: attr(a.mimeType, ["attachments", i, "mimeType"]),
              filename: attr(a.filename, ["attachments", i, "filename"]),
            }),
          ]),
        ],
        ["attachments", i],
      ),
    ),
    credit ? undefined : group("cac:ProjectReference", [leaf("cbc:ID", invoice.projectReference, ["projectReference"])]),
    group("cac:AccountingSupplierParty", [party(invoice.seller, ["seller"], payment.method === "sepa-direct-debit" ? payment.creditorId : undefined)], ["seller"]),
    group("cac:AccountingCustomerParty", [party(invoice.buyer, ["buyer"])], ["buyer"]),
    group(
      "cac:Delivery",
      [
        leaf("cbc:ActualDeliveryDate", delivery?.date, ["delivery", "date"]),
        delivery?.address ? group("cac:DeliveryLocation", [address("cac:Address", delivery.address, ["delivery", "address"])]) : undefined,
        group("cac:DeliveryParty", [group("cac:PartyName", [leaf("cbc:Name", delivery?.name, ["delivery", "name"])])]),
      ],
      ["delivery"],
    ),
    paymentMeans,
    group("cac:PaymentTerms", [leaf("cbc:Note", invoice.paymentTerms, ["paymentTerms"])]),
    adjustments(invoice.allowances, false, []),
    adjustments(invoice.charges, true, []),
    group("cac:TaxTotal", [
      amount("cbc:TaxAmount", totals.vat),
      groups.map((g) =>
        group(
          "cac:TaxSubtotal",
          [
            amount("cbc:TaxableAmount", formatCents(g.taxable)),
            amount("cbc:TaxAmount", formatCents(g.tax)),
            group("cac:TaxCategory", [
              leaf("cbc:ID", g.category, [...g.path, "category"]),
              leaf("cbc:Percent", g.rate, [...g.path, "rate"]),
              leaf("cbc:TaxExemptionReasonCode", g.code?.text, g.code?.path ?? [...g.path, "exemptionCode"]),
              leaf("cbc:TaxExemptionReason", g.reason?.text, g.reason?.path ?? [...g.path, "exemptionReason"]),
              vatScheme,
            ]),
          ],
          g.path,
        ),
      ),
    ]),
    group("cac:LegalMonetaryTotal", [
      amount("cbc:LineExtensionAmount", totals.lineTotal),
      amount("cbc:TaxExclusiveAmount", totals.net),
      amount("cbc:TaxInclusiveAmount", totals.gross),
      amount("cbc:AllowanceTotalAmount", invoice.allowances?.length ? totals.allowances : undefined, ["allowances"]),
      amount("cbc:ChargeTotalAmount", invoice.charges?.length ? totals.charges : undefined, ["charges"]),
      amount("cbc:PrepaidAmount", invoice.prepaidAmount === undefined ? undefined : totals.prepaid, ["prepaidAmount"]),
      amount("cbc:PayableRoundingAmount", invoice.roundingAmount === undefined ? undefined : totals.rounding, ["roundingAmount"]),
      amount("cbc:PayableAmount", totals.due),
    ]),
    invoice.lines.map((l, i) => {
      const at: Path = ["lines", i]
      return group(
        credit ? "cac:CreditNoteLine" : "cac:InvoiceLine",
        [
          leaf("cbc:ID", lineId(l, i), [...at, "id"]),
          leaf("cbc:Note", l.note, [...at, "note"]),
          leaf(credit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity", String(l.quantity), [...at, "quantity"], { unitCode: attr(l.unit, [...at, "unit"]) }),
          amount("cbc:LineExtensionAmount", formatCents(lineNets[i]!)),
          period(l.period, [...at, "period"]),
          group("cac:OrderLineReference", [leaf("cbc:LineID", l.orderLineId, [...at, "orderLineId"])]),
          adjustments(l.allowances, false, at),
          adjustments(l.charges, true, at),
          group("cac:Item", [
            leaf("cbc:Description", l.description, [...at, "description"]),
            leaf("cbc:Name", l.name, [...at, "name"]),
            group("cac:BuyersItemIdentification", [leaf("cbc:ID", l.buyerItemId, [...at, "buyerItemId"])]),
            group("cac:SellersItemIdentification", [leaf("cbc:ID", l.sellerItemId, [...at, "sellerItemId"])]),
            taxCategory("cac:ClassifiedTaxCategory", l.vat, [...at, "vat"]),
          ]),
          group("cac:Price", [
            amount("cbc:PriceAmount", String(l.unitPrice), [...at, "unitPrice"]),
            leaf("cbc:BaseQuantity", l.priceBaseQuantity === undefined ? undefined : String(l.priceBaseQuantity), [...at, "priceBaseQuantity"], { unitCode: attr(l.unit, [...at, "unit"]) }),
          ]),
        ],
        at,
      )
    }),
  ]
  return {
    root: group(credit ? "CreditNote" : "Invoice", body, [])!,
    namespaces: {
      xmlns: `urn:oasis:names:specification:ubl:schema:xsd:${credit ? "CreditNote" : "Invoice"}-2`,
      "xmlns:cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
      "xmlns:cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
    },
  }
}
