// InvoiceInput → UN/CEFACT Cross Industry Invoice D16B. The order of elements is that of the XML Schema.
import { lineId, type Path } from "./check.ts"
import { formatCents, money, normalise } from "./decimal.ts"
import { BUSINESS_PROCESS, compactIban, type Document, percentPart, SPECIFICATION, toBase64 } from "./shared.ts"
import { adjustmentCents, type Calculated, rateOf } from "./totals.ts"
import { attr, group, leaf } from "./tree.ts"
import type { Address, Adjustment, Buyer, Identifier, InvoiceInput, Period, Seller, Vat } from "./types.ts"

const date = (name: string, iso: string | undefined, path: Path, type = "udt:DateTimeString") => group(name, [leaf(type, iso?.replaceAll("-", ""), path, { format: attr("102") })], path)

const address = (a: Address, path: Path) =>
  group(
    "ram:PostalTradeAddress",
    [
      leaf("ram:PostcodeCode", a.postalCode, [...path, "postalCode"]),
      leaf("ram:LineOne", a.line1, [...path, "line1"]),
      leaf("ram:LineTwo", a.line2, [...path, "line2"]),
      leaf("ram:LineThree", a.line3, [...path, "line3"]),
      leaf("ram:CityName", a.city, [...path, "city"]),
      leaf("ram:CountryID", a.country, [...path, "country"]),
      leaf("ram:CountrySubDivisionName", a.subdivision, [...path, "subdivision"]),
    ],
    path,
  )

const party = (name: string, p: Seller | Buyer, path: Path) => {
  const identifiers: ReadonlyArray<Identifier & { path: Path }> =
    "identifier" in p && p.identifier ? [{ ...p.identifier, path: [...path, "identifier"] }] : "identifiers" in p ? (p.identifiers ?? []).map((id, i) => ({ ...id, path: [...path, "identifiers", i] })) : []
  const contact = [...path, "contact"]
  const registration = (value: string | undefined, scheme: string, at: Path) => group("ram:SpecifiedTaxRegistration", [leaf("ram:ID", value, at, { schemeID: attr(scheme) })], at)
  return group(
    name,
    [
      identifiers.filter((id) => id.scheme === undefined).map((id) => leaf("ram:ID", id.value, [...id.path, "value"])),
      identifiers.filter((id) => id.scheme !== undefined).map((id) => leaf("ram:GlobalID", id.value, [...id.path, "value"], { schemeID: attr(id.scheme, [...id.path, "scheme"]) })),
      leaf("ram:Name", p.name, [...path, "name"]),
      leaf("ram:Description", "legalInfo" in p ? p.legalInfo : undefined, [...path, "legalInfo"]),
      group("ram:SpecifiedLegalOrganization", [
        leaf("ram:ID", p.registrationId?.value, [...path, "registrationId", "value"], { schemeID: attr(p.registrationId?.scheme, [...path, "registrationId", "scheme"]) }),
        leaf("ram:TradingBusinessName", p.tradingName, [...path, "tradingName"]),
      ]),
      group(
        "ram:DefinedTradeContact",
        [
          leaf("ram:PersonName", p.contact?.name, [...contact, "name"]),
          group("ram:TelephoneUniversalCommunication", [leaf("ram:CompleteNumber", p.contact?.phone, [...contact, "phone"])]),
          group("ram:EmailURIUniversalCommunication", [leaf("ram:URIID", p.contact?.email, [...contact, "email"])]),
        ],
        contact,
      ),
      address(p.address, [...path, "address"]),
      group("ram:URIUniversalCommunication", [
        leaf("ram:URIID", p.electronicAddress.value, [...path, "electronicAddress", "value"], { schemeID: attr(p.electronicAddress.scheme, [...path, "electronicAddress", "scheme"]) }),
      ]),
      registration(p.vatId, "VA", [...path, "vatId"]),
      registration("taxNumber" in p ? p.taxNumber : undefined, "FC", [...path, "taxNumber"]),
    ],
    path,
  )
}

const period = (p: Period | undefined, path: Path) =>
  group("ram:BillingSpecifiedPeriod", [date("ram:StartDateTime", p?.start, [...path, "start"]), date("ram:EndDateTime", p?.end, [...path, "end"])], path)

/** Lines and adjustments must not state a rate for category O; the breakdown must. */
const tax = (name: string, vat: Vat, path: Path) =>
  group(name, [leaf("ram:TypeCode", "VAT"), leaf("ram:CategoryCode", vat.category, [...path, "category"]), vat.category === "O" ? undefined : leaf("ram:RateApplicablePercent", rateOf(vat), [...path, "rate"])], path)

const adjustments = (list: ReadonlyArray<Adjustment & { readonly vat?: Vat }> | undefined, charge: boolean, path: Path) =>
  (list ?? []).map((a, i) => {
    const at = [...path, charge ? "charges" : "allowances", i]
    const percent = percentPart(a)
    return group(
      "ram:SpecifiedTradeAllowanceCharge",
      [
        group("ram:ChargeIndicator", [leaf("udt:Indicator", String(charge))]),
        leaf("ram:CalculationPercent", percent && normalise(percent.percent), [...at, "percent"]),
        leaf("ram:BasisAmount", percent && money(percent.baseAmount), [...at, "baseAmount"]),
        leaf("ram:ActualAmount", formatCents(adjustmentCents(a)), [...at, percent ? "percent" : "amount"]),
        leaf("ram:ReasonCode", a.reasonCode, [...at, "reasonCode"]),
        leaf("ram:Reason", a.reason, [...at, "reason"]),
        a.vat ? tax("ram:CategoryTradeTax", a.vat, [...at, "vat"]) : undefined,
      ],
      at,
    )
  })

export const toCii = (invoice: InvoiceInput, { lineNets, groups, totals }: Calculated): Document => {
  const currency = invoice.currency ?? "EUR"
  const { payment, delivery } = invoice

  const lines = invoice.lines.map((l, i) => {
    const at: Path = ["lines", i]
    return group(
      "ram:IncludedSupplyChainTradeLineItem",
      [
        group("ram:AssociatedDocumentLineDocument", [leaf("ram:LineID", lineId(l, i), [...at, "id"]), group("ram:IncludedNote", [leaf("ram:Content", l.note, [...at, "note"])])]),
        group("ram:SpecifiedTradeProduct", [
          leaf("ram:SellerAssignedID", l.sellerItemId, [...at, "sellerItemId"]),
          leaf("ram:BuyerAssignedID", l.buyerItemId, [...at, "buyerItemId"]),
          leaf("ram:Name", l.name, [...at, "name"]),
          leaf("ram:Description", l.description, [...at, "description"]),
        ]),
        group("ram:SpecifiedLineTradeAgreement", [
          group("ram:BuyerOrderReferencedDocument", [leaf("ram:LineID", l.orderLineId, [...at, "orderLineId"])]),
          group("ram:NetPriceProductTradePrice", [
            leaf("ram:ChargeAmount", String(l.unitPrice), [...at, "unitPrice"]),
            leaf("ram:BasisQuantity", l.priceBaseQuantity === undefined ? undefined : String(l.priceBaseQuantity), [...at, "priceBaseQuantity"], { unitCode: attr(l.unit, [...at, "unit"]) }),
          ]),
        ]),
        group("ram:SpecifiedLineTradeDelivery", [leaf("ram:BilledQuantity", String(l.quantity), [...at, "quantity"], { unitCode: attr(l.unit, [...at, "unit"]) })]),
        group("ram:SpecifiedLineTradeSettlement", [
          tax("ram:ApplicableTradeTax", l.vat, [...at, "vat"]),
          period(l.period, [...at, "period"]),
          adjustments(l.allowances, false, at),
          adjustments(l.charges, true, at),
          group("ram:SpecifiedTradeSettlementLineMonetarySummation", [leaf("ram:LineTotalAmount", formatCents(lineNets[i]!))]),
        ]),
      ],
      at,
    )
  })

  const reference = (name: string, value: string | undefined, path: Path) => group(name, [leaf("ram:IssuerAssignedID", value, path)], path)
  const agreement = group("ram:ApplicableHeaderTradeAgreement", [
    leaf("ram:BuyerReference", invoice.buyerReference, ["buyerReference"]),
    party("ram:SellerTradeParty", invoice.seller, ["seller"]),
    party("ram:BuyerTradeParty", invoice.buyer, ["buyer"]),
    reference("ram:BuyerOrderReferencedDocument", invoice.orderReference, ["orderReference"]),
    reference("ram:ContractReferencedDocument", invoice.contractReference, ["contractReference"]),
    (invoice.attachments ?? []).map((a, i) =>
      group(
        "ram:AdditionalReferencedDocument",
        [
          leaf("ram:IssuerAssignedID", a.id, ["attachments", i, "id"]),
          leaf("ram:TypeCode", "916"),
          leaf("ram:Name", a.description, ["attachments", i, "description"]),
          leaf("ram:AttachmentBinaryObject", toBase64(a.content), ["attachments", i, "content"], {
            mimeCode: attr(a.mimeType, ["attachments", i, "mimeType"]),
            filename: attr(a.filename, ["attachments", i, "filename"]),
          }),
        ],
        ["attachments", i],
      ),
    ),
    // The schema requires a name; EN 16931 only knows the reference.
    invoice.projectReference === undefined
      ? undefined
      : group("ram:SpecifiedProcuringProject", [leaf("ram:ID", invoice.projectReference, ["projectReference"]), leaf("ram:Name", "Project reference")], ["projectReference"]),
  ])

  // The element is mandatory even without content.
  const shipment = group("ram:ApplicableHeaderTradeDelivery", [
    group("ram:ShipToTradeParty", [leaf("ram:Name", delivery?.name, ["delivery", "name"]), delivery?.address ? address(delivery.address, ["delivery", "address"]) : undefined], ["delivery"]),
    group("ram:ActualDeliverySupplyChainEvent", [date("ram:OccurrenceDateTime", delivery?.date, ["delivery", "date"])], ["delivery", "date"]),
  ]) ?? { name: "ram:ApplicableHeaderTradeDelivery", path: ["delivery"], attributes: {}, children: [] }

  const settlement = group("ram:ApplicableHeaderTradeSettlement", [
    leaf("ram:CreditorReferenceID", payment.method === "sepa-direct-debit" ? payment.creditorId : undefined, ["payment", "creditorId"]),
    leaf("ram:PaymentReference", payment.reference, ["payment", "reference"]),
    leaf("ram:InvoiceCurrencyCode", currency, ["currency"]),
    group(
      "ram:SpecifiedTradeSettlementPaymentMeans",
      [
        leaf("ram:TypeCode", payment.method === "transfer" ? (payment.code ?? "58") : payment.method === "sepa-direct-debit" ? "59" : payment.code, ["payment", payment.method === "sepa-direct-debit" ? "method" : "code"]),
        leaf("ram:Information", payment.method === "other" ? payment.text : undefined, ["payment", "text"]),
        payment.method === "sepa-direct-debit" ? group("ram:PayerPartyDebtorFinancialAccount", [leaf("ram:IBANID", compactIban(payment.debtorIban), ["payment", "debtorIban"])]) : undefined,
        payment.method === "transfer"
          ? group("ram:PayeePartyCreditorFinancialAccount", [leaf("ram:IBANID", compactIban(payment.iban), ["payment", "iban"]), leaf("ram:AccountName", payment.accountName, ["payment", "accountName"])])
          : undefined,
        payment.method === "transfer" ? group("ram:PayeeSpecifiedCreditorFinancialInstitution", [leaf("ram:BICID", payment.bic, ["payment", "bic"])]) : undefined,
      ],
      ["payment"],
    ),
    groups.map((g) =>
      group(
        "ram:ApplicableTradeTax",
        [
          leaf("ram:CalculatedAmount", formatCents(g.tax)),
          leaf("ram:TypeCode", "VAT"),
          leaf("ram:ExemptionReason", g.reason?.text, g.reason?.path ?? [...g.path, "exemptionReason"]),
          leaf("ram:BasisAmount", formatCents(g.taxable)),
          leaf("ram:CategoryCode", g.category, [...g.path, "category"]),
          leaf("ram:ExemptionReasonCode", g.code?.text, g.code?.path ?? [...g.path, "exemptionCode"]),
          leaf("ram:RateApplicablePercent", g.rate, [...g.path, "rate"]),
        ],
        g.path,
      ),
    ),
    period(invoice.period, ["period"]),
    adjustments(invoice.allowances, false, []),
    adjustments(invoice.charges, true, []),
    group("ram:SpecifiedTradePaymentTerms", [
      leaf("ram:Description", invoice.paymentTerms, ["paymentTerms"]),
      date("ram:DueDateDateTime", invoice.dueDate, ["dueDate"]),
      leaf("ram:DirectDebitMandateID", payment.method === "sepa-direct-debit" ? payment.mandateId : undefined, ["payment", "mandateId"]),
    ]),
    group("ram:SpecifiedTradeSettlementHeaderMonetarySummation", [
      leaf("ram:LineTotalAmount", totals.lineTotal),
      leaf("ram:ChargeTotalAmount", invoice.charges?.length ? totals.charges : undefined, ["charges"]),
      leaf("ram:AllowanceTotalAmount", invoice.allowances?.length ? totals.allowances : undefined, ["allowances"]),
      leaf("ram:TaxBasisTotalAmount", totals.net),
      leaf("ram:TaxTotalAmount", totals.vat, undefined, { currencyID: attr(currency, ["currency"]) }),
      leaf("ram:RoundingAmount", invoice.roundingAmount === undefined ? undefined : totals.rounding, ["roundingAmount"]),
      leaf("ram:GrandTotalAmount", totals.gross),
      leaf("ram:TotalPrepaidAmount", invoice.prepaidAmount === undefined ? undefined : totals.prepaid, ["prepaidAmount"]),
      leaf("ram:DuePayableAmount", totals.due),
    ]),
    (invoice.precedingInvoices ?? []).map((p, i) =>
      group(
        "ram:InvoiceReferencedDocument",
        [
          leaf("ram:IssuerAssignedID", p.number, ["precedingInvoices", i, "number"]),
          date("ram:FormattedIssueDateTime", p.issueDate, ["precedingInvoices", i, "issueDate"], "qdt:DateTimeString"),
        ],
        ["precedingInvoices", i],
      ),
    ),
  ])

  return {
    root: group(
      "rsm:CrossIndustryInvoice",
      [
        group("rsm:ExchangedDocumentContext", [
          group("ram:BusinessProcessSpecifiedDocumentContextParameter", [leaf("ram:ID", BUSINESS_PROCESS)]),
          group("ram:GuidelineSpecifiedDocumentContextParameter", [leaf("ram:ID", SPECIFICATION)]),
        ]),
        group("rsm:ExchangedDocument", [
          leaf("ram:ID", invoice.number, ["number"]),
          leaf("ram:TypeCode", invoice.typeCode ?? "380", ["typeCode"]),
          date("ram:IssueDateTime", invoice.issueDate, ["issueDate"]),
          (invoice.notes ?? []).map((note, i) => group("ram:IncludedNote", [leaf("ram:Content", note, ["notes", i])])),
        ]),
        group("rsm:SupplyChainTradeTransaction", [lines, agreement, shipment, settlement]),
      ],
      [],
    )!,
    namespaces: {
      "xmlns:rsm": "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
      "xmlns:ram": "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
      "xmlns:qdt": "urn:un:unece:uncefact:data:standard:QualifiedDataType:100",
      "xmlns:udt": "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
    },
  }
}
