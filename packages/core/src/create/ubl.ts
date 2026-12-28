// InvoiceInput → UBL 2.1 Invoice or CreditNote. The order of elements is that of the XML Schema.
import { lineId, type Path } from "./check.ts"
import { formatCents, money, normalise } from "./decimal.ts"
import { termsWithDiscounts } from "./discounts.ts"
import type { ProfileDefinition } from "./profiles.ts"
import { isCreditNote } from "./codes.ts"
import { compactIban, creditorIdOf, type Document, noteOf, paymentCode, paymentParts, percentPart, prepaidOf, toBase64 } from "./shared.ts"
import { adjustmentCents, type Calculated, rateOf } from "./totals.ts"
import { attr, group, leaf, type XmlNode } from "./tree.ts"
import type { Adjustment, CoreAddress, CoreBuyer, CoreInvoiceInput, CoreSeller, Identifier, Period, Vat } from "./types.ts"

const vatScheme = group("cac:TaxScheme", [leaf("cbc:ID", "VAT")])

const address = (name: string, a: CoreAddress, path: Path) =>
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

const identification = (id: Identifier, path: Path) => group("cac:PartyIdentification", [leaf("cbc:ID", id.value, [...path, "value"], { schemeID: attr(id.scheme, [...path, "scheme"]) })])
const registration = (id: Identifier | undefined, path: Path) => leaf("cbc:CompanyID", id?.value, [...path, "value"], { schemeID: attr(id?.scheme, [...path, "scheme"]) })
const vatRegistration = (vatId: string, path: Path) => group("cac:PartyTaxScheme", [leaf("cbc:CompanyID", vatId, path), vatScheme], path)

/** The creditor identifier (BT-90) has no element of its own; it is an ID of its owner with this scheme. */
const creditor = (id: string | undefined) => group("cac:PartyIdentification", [leaf("cbc:ID", id, ["payment", "creditorId"], { schemeID: attr("SEPA") })])

const party = (p: CoreSeller | CoreBuyer, path: Path, creditorId?: string, taxNumberScheme = "FC") => {
  const identifiers = "identifier" in p && p.identifier ? [{ ...p.identifier, path: [...path, "identifier"] }] : "identifiers" in p ? (p.identifiers ?? []).map((id, i) => ({ ...id, path: [...path, "identifiers", i] })) : []
  const taxNumber = "taxNumber" in p ? p.taxNumber : undefined
  return group("cac:Party", [
    leaf("cbc:EndpointID", p.electronicAddress?.value, [...path, "electronicAddress", "value"], { schemeID: attr(p.electronicAddress?.scheme, [...path, "electronicAddress", "scheme"]) }),
    identifiers.map((id) => identification(id, id.path)),
    creditor(creditorId),
    group("cac:PartyName", [leaf("cbc:Name", p.tradingName, [...path, "tradingName"])]),
    address("cac:PostalAddress", p.address, [...path, "address"]),
    p.vatId === undefined ? undefined : vatRegistration(p.vatId, [...path, "vatId"]),
    taxNumber === undefined
      ? undefined
      : group("cac:PartyTaxScheme", [leaf("cbc:CompanyID", taxNumber, [...path, "taxNumber"]), group("cac:TaxScheme", [leaf("cbc:ID", taxNumberScheme)])], [...path, "taxNumber"]),
    group("cac:PartyLegalEntity", [
      leaf("cbc:RegistrationName", p.name, [...path, "name"]),
      registration(p.registrationId, [...path, "registrationId"]),
      leaf("cbc:CompanyLegalForm", "legalInfo" in p ? p.legalInfo : undefined, [...path, "legalInfo"]),
    ]),
    group(
      "cac:Contact",
      [leaf("cbc:Name", p.contact?.name, [...path, "contact", "name"]), leaf("cbc:Telephone", p.contact?.phone, [...path, "contact", "phone"]), leaf("cbc:ElectronicMail", p.contact?.email, [...path, "contact", "email"])],
      [...path, "contact"],
    ),
  ])
}

/** An object the invoice or a line is about, marked with code 130. */
const objectReference = (name: string, id: Identifier | undefined, path: Path) =>
  id && group(name, [leaf("cbc:ID", id.value, [...path, "value"], { schemeID: attr(id.scheme, [...path, "scheme"]) }), leaf("cbc:DocumentTypeCode", "130")], path)

/** UNTDID 2005 */
const TAX_POINT_EVENTS = { issue: "3", delivery: "35", payment: "432" } as const

const period = (p: Period | undefined, path: Path, event?: keyof typeof TAX_POINT_EVENTS) =>
  group("cac:InvoicePeriod", [leaf("cbc:StartDate", p?.start, [...path, "start"]), leaf("cbc:EndDate", p?.end, [...path, "end"]), leaf("cbc:DescriptionCode", event && TAX_POINT_EVENTS[event], ["taxPointEvent"])], path)

/** Lines and adjustments must not state a rate for category O; the breakdown must. */
const taxCategory = (name: string, vat: Vat, path: Path) =>
  group(name, [leaf("cbc:ID", vat.category, [...path, "category"]), vat.category === "O" ? undefined : leaf("cbc:Percent", rateOf(vat), [...path, "rate"]), vatScheme], path)

export const toUbl = (invoice: CoreInvoiceInput, { lineNets, groups, totals }: Calculated, profile: ProfileDefinition): Document => {
  const credit = isCreditNote(invoice.typeCode)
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

  const { payment, payee, taxRepresentative, taxCurrency, delivery } = invoice
  // The rules allow the due date and the text only once, not once for each account.
  const paymentMeans = paymentParts(payment).map(({ payment, account, path, first }) => group(
    "cac:PaymentMeans",
    [
      leaf(
        "cbc:PaymentMeansCode",
        paymentCode(payment),
        ["payment", payment.code === undefined ? "method" : "code"],
        { name: attr(first ? payment.text : undefined, ["payment", "text"]) },
      ),
      credit && first ? leaf("cbc:PaymentDueDate", invoice.dueDate, ["dueDate"]) : undefined,
      leaf("cbc:PaymentID", payment.reference, ["payment", "reference"]),
      payment.method === "card"
        ? group("cac:CardAccount", [
            leaf("cbc:PrimaryAccountNumberID", payment.cardNumber, ["payment", "cardNumber"]),
            // The schema requires the card network; EN 16931 does not know it.
            leaf("cbc:NetworkID", "NA"),
            leaf("cbc:HolderName", payment.cardholder, ["payment", "cardholder"]),
          ])
        : undefined,
      account
        ? group("cac:PayeeFinancialAccount", [
            account.iban === undefined ? leaf("cbc:ID", account.accountId, [...path, "accountId"]) : leaf("cbc:ID", compactIban(account.iban), [...path, "iban"]),
            leaf("cbc:Name", account.accountName, [...path, "accountName"]),
            group("cac:FinancialInstitutionBranch", [leaf("cbc:ID", account.bic, [...path, "bic"])]),
          ])
        : undefined,
      payment.method === "sepa-direct-debit"
        ? group("cac:PaymentMandate", [
            leaf("cbc:ID", payment.mandateId, ["payment", "mandateId"]),
            group("cac:PayerFinancialAccount", [leaf("cbc:ID", payment.debtorIban && compactIban(payment.debtorIban), ["payment", "debtorIban"])]),
          ])
        : undefined,
    ],
    path,
  ))

  const reference = (name: string, id: string | undefined, path: Path) => group(name, [leaf("cbc:ID", id, path)], path)
  const tender = reference("cac:OriginatorDocumentReference", invoice.tenderReference, ["tenderReference"])

  const body: ReadonlyArray<XmlNode | undefined | ReadonlyArray<XmlNode | undefined>> = [
    leaf("cbc:CustomizationID", profile.specification),
    leaf("cbc:ProfileID", invoice.businessProcess ?? profile.businessProcess, ["businessProcess"]),
    leaf("cbc:ID", invoice.number, ["number"]),
    leaf("cbc:IssueDate", invoice.issueDate, ["issueDate"]),
    credit ? undefined : leaf("cbc:DueDate", invoice.dueDate, ["dueDate"]),
    credit ? leaf("cbc:TaxPointDate", invoice.taxPointDate, ["taxPointDate"]) : undefined,
    leaf(credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode", invoice.typeCode ?? "380", ["typeCode"]),
    (invoice.notes ?? []).map(noteOf).map(({ text, subjectCode }, i) =>
      subjectCode === undefined ? leaf("cbc:Note", text, ["notes", i]) : leaf("cbc:Note", `#${subjectCode}#${text}`, ["notes", i, "subjectCode"]),
    ),
    credit ? undefined : leaf("cbc:TaxPointDate", invoice.taxPointDate, ["taxPointDate"]),
    leaf("cbc:DocumentCurrencyCode", currency, ["currency"]),
    leaf("cbc:TaxCurrencyCode", taxCurrency?.currency, ["taxCurrency", "currency"]),
    leaf("cbc:AccountingCost", invoice.accountingReference, ["accountingReference"]),
    leaf("cbc:BuyerReference", invoice.buyerReference, ["buyerReference"]),
    period(invoice.period, ["period"], invoice.taxPointEvent),
    group("cac:OrderReference", [
      // The schema requires the buyer's number before the seller's. The rules let it be empty here, except in Peppol.
      leaf("cbc:ID", invoice.orderReference ?? (invoice.salesOrderReference === undefined ? undefined : (profile.noOrder ?? "")), ["orderReference"]),
      leaf("cbc:SalesOrderID", invoice.salesOrderReference, ["salesOrderReference"]),
    ]),
    (invoice.precedingInvoices ?? []).map((p, i) =>
      group("cac:BillingReference", [
        group("cac:InvoiceDocumentReference", [leaf("cbc:ID", p.number, ["precedingInvoices", i, "number"]), leaf("cbc:IssueDate", p.issueDate, ["precedingInvoices", i, "issueDate"])], ["precedingInvoices", i]),
      ]),
    ),
    reference("cac:DespatchDocumentReference", invoice.despatchAdviceReference, ["despatchAdviceReference"]),
    reference("cac:ReceiptDocumentReference", invoice.receivingAdviceReference, ["receivingAdviceReference"]),
    credit ? undefined : tender,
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
            leaf("cbc:EmbeddedDocumentBinaryObject", a.content && toBase64(a.content), ["attachments", i, "content"], {
              mimeCode: attr(a.mimeType, ["attachments", i, "mimeType"]),
              filename: attr(a.filename, ["attachments", i, "filename"]),
            }),
            group("cac:ExternalReference", [leaf("cbc:URI", a.url, ["attachments", i, "url"])]),
          ]),
        ],
        ["attachments", i],
      ),
    ),
    objectReference("cac:AdditionalDocumentReference", invoice.invoicedObject, ["invoicedObject"]),
    credit ? tender : undefined,
    credit ? undefined : group("cac:ProjectReference", [leaf("cbc:ID", invoice.projectReference, ["projectReference"])]),
    group("cac:AccountingSupplierParty", [party(invoice.seller, ["seller"], creditorIdOf("seller", payment), profile.taxNumberScheme)], ["seller"]),
    group("cac:AccountingCustomerParty", [party(invoice.buyer, ["buyer"])], ["buyer"]),
    payee &&
      group(
        "cac:PayeeParty",
        [
          payee.identifier && identification(payee.identifier, ["payee", "identifier"]),
          creditor(creditorIdOf("payee", payment)),
          group("cac:PartyName", [leaf("cbc:Name", payee.name, ["payee", "name"])]),
          group("cac:PartyLegalEntity", [registration(payee.registrationId, ["payee", "registrationId"])]),
        ],
        ["payee"],
      ),
    taxRepresentative &&
      group(
        "cac:TaxRepresentativeParty",
        [
          group("cac:PartyName", [leaf("cbc:Name", taxRepresentative.name, ["taxRepresentative", "name"])]),
          address("cac:PostalAddress", taxRepresentative.address, ["taxRepresentative", "address"]),
          vatRegistration(taxRepresentative.vatId, ["taxRepresentative", "vatId"]),
        ],
        ["taxRepresentative"],
      ),
    group(
      "cac:Delivery",
      [
        leaf("cbc:ActualDeliveryDate", delivery?.date, ["delivery", "date"]),
        group("cac:DeliveryLocation", [
          leaf("cbc:ID", delivery?.locationId?.value, ["delivery", "locationId", "value"], { schemeID: attr(delivery?.locationId?.scheme, ["delivery", "locationId", "scheme"]) }),
          delivery?.address && address("cac:Address", delivery.address, ["delivery", "address"]),
        ]),
        group("cac:DeliveryParty", [group("cac:PartyName", [leaf("cbc:Name", delivery?.name, ["delivery", "name"])])]),
      ],
      ["delivery"],
    ),
    paymentMeans,
    group("cac:PaymentTerms", [leaf("cbc:Note", termsWithDiscounts(invoice, totals.due, profile), [invoice.paymentTerms === undefined ? "paymentDiscounts" : "paymentTerms"])]),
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
    taxCurrency &&
      group("cac:TaxTotal", [leaf("cbc:TaxAmount", money(taxCurrency.vat), ["taxCurrency", "vat"], { currencyID: attr(taxCurrency.currency, ["taxCurrency", "currency"]) })], ["taxCurrency"]),
    group("cac:LegalMonetaryTotal", [
      amount("cbc:LineExtensionAmount", totals.lineTotal),
      amount("cbc:TaxExclusiveAmount", totals.net),
      amount("cbc:TaxInclusiveAmount", totals.gross),
      amount("cbc:AllowanceTotalAmount", invoice.allowances?.length ? totals.allowances : undefined, ["allowances"]),
      amount("cbc:ChargeTotalAmount", invoice.charges?.length ? totals.charges : undefined, ["charges"]),
      amount("cbc:PrepaidAmount", prepaidOf(invoice, totals), ["prepaidAmount"]),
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
          leaf("cbc:AccountingCost", l.accountingReference, [...at, "accountingReference"]),
          period(l.period, [...at, "period"]),
          group("cac:OrderLineReference", [leaf("cbc:LineID", l.orderLineId, [...at, "orderLineId"])]),
          objectReference("cac:DocumentReference", l.invoicedObject, [...at, "invoicedObject"]),
          adjustments(l.allowances, false, at),
          adjustments(l.charges, true, at),
          group("cac:Item", [
            leaf("cbc:Description", l.description, [...at, "description"]),
            leaf("cbc:Name", l.name, [...at, "name"]),
            group("cac:BuyersItemIdentification", [leaf("cbc:ID", l.buyerItemId, [...at, "buyerItemId"])]),
            group("cac:SellersItemIdentification", [leaf("cbc:ID", l.sellerItemId, [...at, "sellerItemId"])]),
            group("cac:StandardItemIdentification", [
              leaf("cbc:ID", l.standardItemId?.value, [...at, "standardItemId", "value"], { schemeID: attr(l.standardItemId?.scheme, [...at, "standardItemId", "scheme"]) }),
            ]),
            group("cac:OriginCountry", [leaf("cbc:IdentificationCode", l.originCountry, [...at, "originCountry"])]),
            (l.classifications ?? []).map((c, j) =>
              group("cac:CommodityClassification", [
                leaf("cbc:ItemClassificationCode", c.code, [...at, "classifications", j, "code"], {
                  listID: attr(c.list, [...at, "classifications", j, "list"]),
                  listVersionID: attr(c.listVersion, [...at, "classifications", j, "listVersion"]),
                }),
              ]),
            ),
            taxCategory("cac:ClassifiedTaxCategory", l.vat, [...at, "vat"]),
            (l.attributes ?? []).map((a, j) =>
              group("cac:AdditionalItemProperty", [leaf("cbc:Name", a.name, [...at, "attributes", j, "name"]), leaf("cbc:Value", a.value, [...at, "attributes", j, "value"])], [...at, "attributes", j]),
            ),
          ]),
          group("cac:Price", [
            amount("cbc:PriceAmount", String(l.unitPrice), [...at, "unitPrice"]),
            leaf("cbc:BaseQuantity", l.priceBaseQuantity === undefined ? undefined : String(l.priceBaseQuantity), [...at, "priceBaseQuantity"], { unitCode: attr(l.unit, [...at, "unit"]) }),
            l.grossPrice === undefined
              ? undefined
              : group("cac:AllowanceCharge", [
                  leaf("cbc:ChargeIndicator", "false"),
                  // The schema requires the discount, even if there is none.
                  amount("cbc:Amount", String(l.priceDiscount ?? 0), [...at, "priceDiscount"]),
                  amount("cbc:BaseAmount", String(l.grossPrice), [...at, "grossPrice"]),
                ]),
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
