// InvoiceInput → UN/CEFACT Cross Industry Invoice D16B. The order of elements is that of the XML Schema.
import { lineId, type Path } from "./check.ts"
import { formatCents, money, normalise } from "./decimal.ts"
import { daysBetween, discountCents, discountTexts, termsWithDiscounts } from "./discounts.ts"
import type { ProfileDefinition } from "./profiles.ts"
import { compactIban, type Document, noteOf, paymentCode, paymentParts, percentPart, prepaidOf, toBase64 } from "./shared.ts"
import { adjustmentCents, type Calculated, rateOf } from "./totals.ts"
import { attr, group, leaf } from "./tree.ts"
import type { Adjustment, CoreAddress, CoreBuyer, CoreInvoiceInput, CoreSeller, DocumentReference, Identifier, Period, Vat } from "./types.ts"

const date = (name: string, iso: string | undefined, path: Path, type = "udt:DateTimeString") => group(name, [leaf(type, iso?.replaceAll("-", ""), path, { format: attr("102") })], path)

const address = (a: CoreAddress, path: Path) =>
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

/** An identifier with a scheme is a GlobalID; the schema wants the others first. */
const partyIds = (identifiers: ReadonlyArray<Identifier & { path: Path }>) => [
  ...identifiers.filter((id) => id.scheme === undefined).map((id) => leaf("ram:ID", id.value, [...id.path, "value"])),
  ...identifiers.filter((id) => id.scheme !== undefined).map((id) => leaf("ram:GlobalID", id.value, [...id.path, "value"], { schemeID: attr(id.scheme, [...id.path, "scheme"]) })),
]
const legalId = (id: Identifier | undefined, path: Path) => leaf("ram:ID", id?.value, [...path, "value"], { schemeID: attr(id?.scheme, [...path, "scheme"]) })
const registration = (value: string | undefined, scheme: string, at: Path) => group("ram:SpecifiedTaxRegistration", [leaf("ram:ID", value, at, { schemeID: attr(scheme) })], at)

const party = (name: string, p: CoreSeller | CoreBuyer, path: Path) => {
  const identifiers: ReadonlyArray<Identifier & { path: Path }> =
    "identifier" in p && p.identifier ? [{ ...p.identifier, path: [...path, "identifier"] }] : "identifiers" in p ? (p.identifiers ?? []).map((id, i) => ({ ...id, path: [...path, "identifiers", i] })) : []
  const contact = [...path, "contact"]
  return group(
    name,
    [
      partyIds(identifiers),
      leaf("ram:Name", p.name, [...path, "name"]),
      leaf("ram:Description", "legalInfo" in p ? p.legalInfo : undefined, [...path, "legalInfo"]),
      group("ram:SpecifiedLegalOrganization", [
        legalId(p.registrationId, [...path, "registrationId"]),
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
        leaf("ram:URIID", p.electronicAddress?.value, [...path, "electronicAddress", "value"], { schemeID: attr(p.electronicAddress?.scheme, [...path, "electronicAddress", "scheme"]) }),
      ]),
      registration(p.vatId, "VA", [...path, "vatId"]),
      registration("taxNumber" in p ? p.taxNumber : undefined, "FC", [...path, "taxNumber"]),
    ],
    path,
  )
}

/** An object the invoice or a line is about, marked with code 130. */
const objectReference = (id: Identifier | undefined, path: Path) =>
  id && group("ram:AdditionalReferencedDocument", [leaf("ram:IssuerAssignedID", id.value, [...path, "value"]), leaf("ram:TypeCode", "130"), leaf("ram:ReferenceTypeCode", id.scheme, [...path, "scheme"])], path)
const accounting = (id: string | undefined, path: Path) => group("ram:ReceivableSpecifiedTradeAccountingAccount", [leaf("ram:ID", id, path)], path)

/** UNTDID 2475 */
const TAX_POINT_EVENTS = { issue: "5", delivery: "29", payment: "72" } as const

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

/** An order or a delivery note, and the line in it. */
const document = (name: string, reference: DocumentReference | undefined, path: Path, lineId?: string, lineIdPath: Path = [...path, "lineId"]) =>
  group(name, [leaf("ram:IssuerAssignedID", reference?.number, [...path, "number"]), leaf("ram:LineID", lineId, lineIdPath), date("ram:FormattedIssueDateTime", reference?.issueDate, [...path, "issueDate"], "qdt:DateTimeString")], reference && path)

export const toCii = (invoice: CoreInvoiceInput, { lineNets, groups, totals }: Calculated, profile: ProfileDefinition): Document => {
  const currency = invoice.currency ?? "EUR"
  const { payment, payee, taxRepresentative, taxCurrency, delivery } = invoice
  const debit = payment?.method === "sepa-direct-debit" ? payment : undefined

  const lines = invoice.lines.map((l, i) => {
    const at: Path = ["lines", i]
    const baseQuantity = leaf("ram:BasisQuantity", l.priceBaseQuantity === undefined ? undefined : String(l.priceBaseQuantity), [...at, "priceBaseQuantity"], { unitCode: attr(l.unit, [...at, "unit"]) })
    return group(
      "ram:IncludedSupplyChainTradeLineItem",
      [
        group("ram:AssociatedDocumentLineDocument", [leaf("ram:LineID", lineId(l, i), [...at, "id"]), group("ram:IncludedNote", [leaf("ram:Content", l.note, [...at, "note"])])]),
        group("ram:SpecifiedTradeProduct", [
          leaf("ram:GlobalID", l.standardItemId?.value, [...at, "standardItemId", "value"], { schemeID: attr(l.standardItemId?.scheme, [...at, "standardItemId", "scheme"]) }),
          leaf("ram:SellerAssignedID", l.sellerItemId, [...at, "sellerItemId"]),
          leaf("ram:BuyerAssignedID", l.buyerItemId, [...at, "buyerItemId"]),
          leaf("ram:Name", l.name, [...at, "name"]),
          leaf("ram:Description", l.description, [...at, "description"]),
          (l.attributes ?? []).map((a, j) =>
            group("ram:ApplicableProductCharacteristic", [leaf("ram:Description", a.name, [...at, "attributes", j, "name"]), leaf("ram:Value", a.value, [...at, "attributes", j, "value"])], [...at, "attributes", j]),
          ),
          (l.classifications ?? []).map((c, j) =>
            group("ram:DesignatedProductClassification", [
              leaf("ram:ClassCode", c.code, [...at, "classifications", j, "code"], {
                listID: attr(c.list, [...at, "classifications", j, "list"]),
                listVersionID: attr(c.listVersion, [...at, "classifications", j, "listVersion"]),
              }),
            ]),
          ),
          group("ram:OriginTradeCountry", [leaf("ram:ID", l.originCountry, [...at, "originCountry"])]),
        ]),
        group("ram:SpecifiedLineTradeAgreement", [
          document("ram:BuyerOrderReferencedDocument", l.orderReference, [...at, "orderReference"], l.orderLineId, [...at, "orderLineId"]),
          l.grossPrice === undefined
            ? undefined
            : group("ram:GrossPriceProductTradePrice", [
                leaf("ram:ChargeAmount", String(l.grossPrice), [...at, "grossPrice"]),
                baseQuantity,
                l.priceDiscount === undefined
                  ? undefined
                  : group("ram:AppliedTradeAllowanceCharge", [
                      group("ram:ChargeIndicator", [leaf("udt:Indicator", "false")]),
                      leaf("ram:ActualAmount", String(l.priceDiscount), [...at, "priceDiscount"]),
                    ]),
              ]),
          group("ram:NetPriceProductTradePrice", [leaf("ram:ChargeAmount", String(l.unitPrice), [...at, "unitPrice"]), baseQuantity]),
        ]),
        group("ram:SpecifiedLineTradeDelivery", [
          leaf("ram:BilledQuantity", String(l.quantity), [...at, "quantity"], { unitCode: attr(l.unit, [...at, "unit"]) }),
          document("ram:DeliveryNoteReferencedDocument", l.deliveryNoteReference, [...at, "deliveryNoteReference"], l.deliveryNoteReference?.lineId),
        ]),
        group("ram:SpecifiedLineTradeSettlement", [
          tax("ram:ApplicableTradeTax", l.vat, [...at, "vat"]),
          period(l.period, [...at, "period"]),
          adjustments(l.allowances, false, at),
          adjustments(l.charges, true, at),
          group("ram:SpecifiedTradeSettlementLineMonetarySummation", [leaf("ram:LineTotalAmount", formatCents(lineNets[i]!))]),
          objectReference(l.invoicedObject, [...at, "invoicedObject"]),
          accounting(l.accountingReference, [...at, "accountingReference"]),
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
    taxRepresentative &&
      group(
        "ram:SellerTaxRepresentativeTradeParty",
        [
          leaf("ram:Name", taxRepresentative.name, ["taxRepresentative", "name"]),
          address(taxRepresentative.address, ["taxRepresentative", "address"]),
          registration(taxRepresentative.vatId, "VA", ["taxRepresentative", "vatId"]),
        ],
        ["taxRepresentative"],
      ),
    reference("ram:SellerOrderReferencedDocument", invoice.salesOrderReference, ["salesOrderReference"]),
    reference("ram:BuyerOrderReferencedDocument", invoice.orderReference, ["orderReference"]),
    reference("ram:ContractReferencedDocument", invoice.contractReference, ["contractReference"]),
    (invoice.attachments ?? []).map((a, i) =>
      group(
        "ram:AdditionalReferencedDocument",
        [
          leaf("ram:IssuerAssignedID", a.id, ["attachments", i, "id"]),
          leaf("ram:URIID", a.url, ["attachments", i, "url"]),
          leaf("ram:TypeCode", "916"),
          leaf("ram:Name", a.description, ["attachments", i, "description"]),
          leaf("ram:AttachmentBinaryObject", a.content && toBase64(a.content), ["attachments", i, "content"], {
            mimeCode: attr(a.mimeType, ["attachments", i, "mimeType"]),
            filename: attr(a.filename, ["attachments", i, "filename"]),
          }),
        ],
        ["attachments", i],
      ),
    ),
    invoice.tenderReference === undefined
      ? undefined
      : group("ram:AdditionalReferencedDocument", [leaf("ram:IssuerAssignedID", invoice.tenderReference, ["tenderReference"]), leaf("ram:TypeCode", "50")], ["tenderReference"]),
    objectReference(invoice.invoicedObject, ["invoicedObject"]),
    // The schema requires a name; EN 16931 only knows the reference.
    invoice.projectReference === undefined
      ? undefined
      : group("ram:SpecifiedProcuringProject", [leaf("ram:ID", invoice.projectReference, ["projectReference"]), leaf("ram:Name", "Project reference")], ["projectReference"]),
  ])

  // The element is mandatory even without content.
  const shipment = group("ram:ApplicableHeaderTradeDelivery", [
    group("ram:ShipToTradeParty", [...partyIds(delivery?.locationId ? [{ ...delivery.locationId, path: ["delivery", "locationId"] }] : []), leaf("ram:Name", delivery?.name, ["delivery", "name"]), delivery?.address ? address(delivery.address, ["delivery", "address"]) : undefined], ["delivery"]),
    group("ram:ActualDeliverySupplyChainEvent", [date("ram:OccurrenceDateTime", delivery?.date, ["delivery", "date"])], ["delivery", "date"]),
    reference("ram:DespatchAdviceReferencedDocument", invoice.despatchAdviceReference, ["despatchAdviceReference"]),
    reference("ram:ReceivingAdviceReferencedDocument", invoice.receivingAdviceReference, ["receivingAdviceReference"]),
    document("ram:DeliveryNoteReferencedDocument", invoice.deliveryNoteReference, ["deliveryNoteReference"]),
  ]) ?? { name: "ram:ApplicableHeaderTradeDelivery", path: ["delivery"], attributes: {}, children: [] }

  const settlement = group("ram:ApplicableHeaderTradeSettlement", [
    leaf("ram:CreditorReferenceID", debit?.creditorId, ["payment", "creditorId"]),
    leaf("ram:PaymentReference", payment?.reference, ["payment", "reference"]),
    leaf("ram:TaxCurrencyCode", taxCurrency?.currency, ["taxCurrency", "currency"]),
    leaf("ram:InvoiceCurrencyCode", currency, ["currency"]),
    payee &&
      group(
        "ram:PayeeTradeParty",
        [
          partyIds(payee.identifier ? [{ ...payee.identifier, path: ["payee", "identifier"] }] : []),
          leaf("ram:Name", payee.name, ["payee", "name"]),
          group("ram:SpecifiedLegalOrganization", [legalId(payee.registrationId, ["payee", "registrationId"])]),
        ],
        ["payee"],
      ),
    paymentParts(payment).map(({ payment, account, path, first }) => group(
      "ram:SpecifiedTradeSettlementPaymentMeans",
      [
        leaf("ram:TypeCode", paymentCode(payment), ["payment", payment.code === undefined ? "method" : "code"]),
        leaf("ram:Information", first ? payment.text : undefined, ["payment", "text"]),
        payment.method === "card"
          ? group("ram:ApplicableTradeSettlementFinancialCard", [leaf("ram:ID", payment.cardNumber, ["payment", "cardNumber"]), leaf("ram:CardholderName", payment.cardholder, ["payment", "cardholder"])])
          : undefined,
        group("ram:PayerPartyDebtorFinancialAccount", [leaf("ram:IBANID", debit?.debtorIban && compactIban(debit.debtorIban), ["payment", "debtorIban"])]),
        account &&
          group("ram:PayeePartyCreditorFinancialAccount", [
            leaf("ram:IBANID", account.iban && compactIban(account.iban), [...path, "iban"]),
            leaf("ram:AccountName", account.accountName, [...path, "accountName"]),
            leaf("ram:ProprietaryID", account.accountId, [...path, "accountId"]),
          ]),
        group("ram:PayeeSpecifiedCreditorFinancialInstitution", [leaf("ram:BICID", account?.bic, [...path, "bic"])]),
      ],
      path,
    )),
    groups.map((g, i) =>
      group(
        "ram:ApplicableTradeTax",
        [
          leaf("ram:CalculatedAmount", formatCents(g.tax)),
          leaf("ram:TypeCode", "VAT"),
          leaf("ram:ExemptionReason", g.reason?.text, g.reason?.path ?? [...g.path, "exemptionReason"]),
          leaf("ram:BasisAmount", formatCents(g.taxable)),
          leaf("ram:CategoryCode", g.category, [...g.path, "category"]),
          leaf("ram:ExemptionReasonCode", g.code?.text, g.code?.path ?? [...g.path, "exemptionCode"]),
          // The rules allow the date in one entry only, although it is for all.
          i === 0 ? date("ram:TaxPointDate", invoice.taxPointDate, ["taxPointDate"], "udt:DateString") : undefined,
          leaf("ram:DueDateTypeCode", invoice.taxPointEvent && TAX_POINT_EVENTS[invoice.taxPointEvent], ["taxPointEvent"]),
          leaf("ram:RateApplicablePercent", g.rate, [...g.path, "rate"]),
        ],
        g.path,
      ),
    ),
    period(invoice.period, ["period"]),
    adjustments(invoice.allowances, false, []),
    adjustments(invoice.charges, true, []),
    // One for each discount, and one for the full amount. Only that one has a due date, so it cannot be taken for another.
    profile.isExtended ? discountTexts(invoice, totals.due, profile).map((text, i) => {
      const at: Path = ["paymentDiscounts", i]
      const d = invoice.paymentDiscounts![i]!
      return group("ram:SpecifiedTradePaymentTerms", [
        leaf("ram:Description", text, at),
        group("ram:ApplicableTradePaymentDiscountTerms", [
          date("ram:BasisDateTime", invoice.issueDate, ["issueDate"]),
          leaf("ram:BasisPeriodMeasure", String(d.days === undefined ? daysBetween(invoice.issueDate, d.until) : Number(d.days)), [...at, d.days === undefined ? "until" : "days"], { unitCode: attr("DAY") }),
          leaf("ram:BasisAmount", money(d.baseAmount ?? totals.due), [...at, "baseAmount"]),
          leaf("ram:CalculationPercent", money(d.percent), [...at, "percent"]),
          leaf("ram:ActualDiscountAmount", formatCents(discountCents(d, totals.due)!), [...at, "amount"]),
        ], at),
      ], at)
    }) : undefined,
    group("ram:SpecifiedTradePaymentTerms", [
      leaf("ram:Description", profile.isExtended ? invoice.paymentTerms : termsWithDiscounts(invoice, totals.due, profile), [invoice.paymentTerms === undefined ? "paymentDiscounts" : "paymentTerms"]),
      date("ram:DueDateDateTime", invoice.dueDate, ["dueDate"]),
      leaf("ram:DirectDebitMandateID", debit?.mandateId, ["payment", "mandateId"]),
    ]),
    group("ram:SpecifiedTradeSettlementHeaderMonetarySummation", [
      leaf("ram:LineTotalAmount", totals.lineTotal),
      leaf("ram:ChargeTotalAmount", invoice.charges?.length ? totals.charges : undefined, ["charges"]),
      leaf("ram:AllowanceTotalAmount", invoice.allowances?.length ? totals.allowances : undefined, ["allowances"]),
      leaf("ram:TaxBasisTotalAmount", totals.net),
      leaf("ram:TaxTotalAmount", totals.vat, undefined, { currencyID: attr(currency, ["currency"]) }),
      leaf("ram:TaxTotalAmount", taxCurrency && money(taxCurrency.vat), ["taxCurrency", "vat"], { currencyID: attr(taxCurrency?.currency, ["taxCurrency", "currency"]) }),
      leaf("ram:RoundingAmount", invoice.roundingAmount === undefined ? undefined : totals.rounding, ["roundingAmount"]),
      leaf("ram:GrandTotalAmount", totals.gross),
      leaf("ram:TotalPrepaidAmount", prepaidOf(invoice, totals), ["prepaidAmount"]),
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
    accounting(invoice.accountingReference, ["accountingReference"]),
  ])

  return {
    root: group(
      "rsm:CrossIndustryInvoice",
      [
        group("rsm:ExchangedDocumentContext", [
          group("ram:BusinessProcessSpecifiedDocumentContextParameter", [leaf("ram:ID", invoice.businessProcess ?? profile.businessProcess, ["businessProcess"])]),
          group("ram:GuidelineSpecifiedDocumentContextParameter", [leaf("ram:ID", profile.specification)]),
        ]),
        group("rsm:ExchangedDocument", [
          leaf("ram:ID", invoice.number, ["number"]),
          leaf("ram:TypeCode", invoice.typeCode ?? "380", ["typeCode"]),
          date("ram:IssueDateTime", invoice.issueDate, ["issueDate"]),
          (invoice.notes ?? []).map(noteOf).map(({ text, subjectCode }, i) => group("ram:IncludedNote", [leaf("ram:Content", text, ["notes", i]), leaf("ram:SubjectCode", subjectCode, ["notes", i, "subjectCode"])])),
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
