// UBL 2.1 Invoice or CreditNote → object: the reverse of create/ubl.ts, in the same order.
import { isCreditNote } from "../create/codes.ts"
import type { Classification, Contact, CoreAddress, CoreInvoiceInput, CoreSeller, Identifier, InvoiceNote, Line, Payee, Period, TaxRepresentative } from "../create/types.ts"
import type { At } from "./cursor.ts"
import { isPeppolBilling, NO_ORDER } from "../unsupported.ts"
import { adjustment, adjustmentsOf, amountIn, base64, canBeVat, decimal, equals, fields, isoDate, isVat, list, payment, prepaidAmount, priceOf, taxCurrency, totalsIn, vatWith } from "./values.ts"
import { termsOf } from "./discounts.ts"
import type { Body } from "./read.ts"
import type { Received, ReceivedAttachment, ReceivedBuyer, ReceivedInvoice, ReceivedLine, ReceivedSeller, ReceivedVat, StatedTotals } from "./types.ts"

const address = (at: At) =>
  fields<Received<CoreAddress>>({
    line1: at.one("cbc:StreetName").text(),
    line2: at.one("cbc:AdditionalStreetName").text(),
    line3: at.one("cac:AddressLine").one("cbc:Line").text(),
    postalCode: at.one("cbc:PostalZone").token(),
    city: at.one("cbc:CityName").text(),
    subdivision: at.one("cbc:CountrySubentity").text(),
    country: at.one("cac:Country").one("cbc:IdentificationCode").token(),
  })

const identifier = (at: At) => fields<Received<Identifier>>({ value: at.token(), scheme: at.one("@schemeID").token() })

const isSepa = (identification: At) => identification.look("cbc:ID").one("@schemeID").peek === "SEPA"

const codeOf = (scheme: At) => scheme.look("cac:TaxScheme").look("cbc:ID")
const vatIdOf = (party: At) => {
  const registration = party.oneOf(party.all("cac:PartyTaxScheme").filter((s) => isVat(codeOf(s).peek ?? "")))
  codeOf(registration).expect(isVat)
  return registration.one("cbc:CompanyID").token()
}

/** @param taxSchemes what the scheme of the tax number may be */
const party = (at: At, taxSchemes: ReadonlyArray<string> = ["FC"]) => {
  const entity = at.one("cac:PartyLegalEntity")
  const contact = at.one("cac:Contact")
  const endpoint = at.one("cbc:EndpointID")
  const schemes = at.all("cac:PartyTaxScheme")
  const of = (wanted: (code: string) => boolean) => at.oneOf(schemes.filter((s) => wanted(codeOf(s).peek ?? "")))
  /** BT-32 may have any other scheme than "VAT", but only these say that it is a tax number. */
  const other = of((code) => /^(?:FC|TAX)$/i.test(code))
  return {
    entity,
    identifications: at.all("cac:PartyIdentification"),
    taxNumber: () => {
      codeOf(other).expect((code) => taxSchemes.includes(code))
      return other.one("cbc:CompanyID").token()
    },
    shared: {
      name: entity.one("cbc:RegistrationName").text(),
      tradingName: at.one("cac:PartyName").one("cbc:Name").text(),
      address: address(at.one("cac:PostalAddress")),
      vatId: vatIdOf(at),
      registrationId: identifier(entity.one("cbc:CompanyID")),
      electronicAddress: fields<Received<NonNullable<CoreSeller["electronicAddress"]>>>({ scheme: endpoint.one("@schemeID").token(), value: endpoint.token() }),
      contact: fields<Received<Contact>>({ name: contact.one("cbc:Name").text(), phone: contact.one("cbc:Telephone").token(), email: contact.one("cbc:ElectronicMail").token() }),
    },
  }
}

const period = (at: At) => fields<Received<Period>>({ start: at.one("cbc:StartDate").as(isoDate), end: at.one("cbc:EndDate").as(isoDate) })

const isVatCategory = (at: At) => canBeVat(at.look("cac:TaxScheme").look("cbc:ID"))
const taxCategory = (at: At) => {
  at.one("cac:TaxScheme").one("cbc:ID").expect(isVat)
  return { category: at.one("cbc:ID"), rate: at.one("cbc:Percent"), reason: at.one("cbc:TaxExemptionReason"), reasonCode: at.one("cbc:TaxExemptionReasonCode") }
}

/** An object the invoice or a line is about. */
const invoicedObject = (at: At) => {
  const id = identifier(at.one("cbc:ID"))
  if (id) at.one("cbc:DocumentTypeCode").expect(equals("130"))
  return id
}

/** UBL has no element for the subject of a note: EN 16931 writes it as #REG#text. */
const note = (at: At): string | InvoiceNote | undefined => {
  const text = at.text()
  const [, subjectCode, rest] = /^\s*#([A-Z0-9]{3})#([^]*)$/.exec(text ?? "") ?? []
  return subjectCode !== undefined && rest!.trim() ? { text: rest!, subjectCode } : text
}

/** UNTDID 2005 */
const TAX_POINT_EVENTS: ReadonlyMap<string, CoreInvoiceInput["taxPointEvent"]> = new Map([["3", "issue"], ["35", "delivery"], ["432", "payment"]])

export const fromUbl = (root: At, credit: boolean): Body => {
  const currency = root.one("cbc:DocumentCurrencyCode").token()
  const amount = amountIn(currency, root)

  const isVatSubtotal = (subtotal: At) => isVatCategory(subtotal.look("cac:TaxCategory"))
  const taxTotals = root.all("cac:TaxTotal").filter((total) => {
    const subtotals = total.all("cac:TaxSubtotal")
    if (!subtotals.length || subtotals.some(isVatSubtotal)) return true
    // The total of another tax. All of it is reported.
    total.skip()
    return false
  })
  const { own: ours, converted } = totalsIn(currency, root.look("cbc:TaxCurrencyCode").peek, taxTotals, (total) => total.look("cbc:TaxAmount"))
  const detailed = ours.filter((total) => total.all("cac:TaxSubtotal").length)
  const taxTotal = root.oneOf(detailed.length ? detailed : ours)
  // A total that includes another tax is not the VAT.
  const vatTotal = taxTotal.one("cbc:TaxAmount")
  const isAllVat = taxTotal.all("cac:TaxSubtotal").every(isVatSubtotal)
  if (!isAllVat) vatTotal.note("conflict")
  const isConvertedVat = (total: At) => total.all("cac:TaxSubtotal").every(isVatSubtotal)
  for (const total of converted) if (!isConvertedVat(total)) total.look("cbc:TaxAmount").note("conflict")
  const vatBreakdown = taxTotal.all("cac:TaxSubtotal").flatMap((subtotal) => {
    if (!isVatSubtotal(subtotal)) {
      subtotal.skip()
      return []
    }
    const { category, rate, reason, reasonCode } = taxCategory(subtotal.enter().one("cac:TaxCategory"))
    const entry = fields<StatedTotals["vatBreakdown"][number]>({
      category: category.token(),
      rate: rate.as(decimal),
      taxable: amount(subtotal.one("cbc:TaxableAmount")),
      tax: amount(subtotal.one("cbc:TaxAmount")),
      exemptionReason: reason.text(),
      exemptionCode: reasonCode.token(),
    })
    return entry ? [entry] : []
  })
  const vat = vatWith(vatBreakdown)

  const adjustments = (at: At, charge: boolean, withVat: boolean) =>
    adjustmentsOf(at.all("cac:AllowanceCharge"), charge, (a) => a.one("cbc:ChargeIndicator"), (a) => {
      const read = adjustment({ amount: a.one("cbc:Amount"), percent: a.one("cbc:MultiplierFactorNumeric"), base: a.one("cbc:BaseAmount"), reason: a.one("cbc:AllowanceChargeReason"), reasonCode: a.one("cbc:AllowanceChargeReasonCode") }, amount)
      const category = withVat ? vat(taxCategory(a.which("cac:TaxCategory", isVatCategory))) : undefined
      return category ? { ...read, vat: category } : read
    })

  const isPeppol = isPeppolBilling(root.look("cbc:CustomizationID").peek ?? "")
  // createInvoice writes the second one for Peppol, as OpenPeppol does.
  const seller = party(root.one("cac:AccountingSupplierParty").one("cac:Party"), isPeppol ? ["FC", "TAX"] : ["FC"])
  const buyerAt = root.one("cac:AccountingCustomerParty").one("cac:Party")
  const buyer = party(buyerAt)
  const payeeAt = root.one("cac:PayeeParty")
  const payeeIds = payeeAt.all("cac:PartyIdentification")
  const representative = root.one("cac:TaxRepresentativeParty")
  const creditorOf = (identifications: ReadonlyArray<At>) => {
    const id = root.oneOf(identifications.filter(isSepa)).one("cbc:ID")
    id.note("no-field", "BT-90")
    return id
  }
  const creditorIds = { seller: creditorOf(seller.identifications), payee: creditorOf(payeeIds) }
  const paid = payment(
    root.first("cac:PaymentMeans"),
    root.all("cac:PaymentMeans").slice(1),
    (at) => {
      const code = at.one("cbc:PaymentMeansCode")
      const account = at.one("cac:PayeeFinancialAccount")
      const card = at.one("cac:CardAccount")
      const mandate = at.one("cac:PaymentMandate")
      return {
        code,
        text: code.one("@name"),
        reference: at.one("cbc:PaymentID"),
        account: { iban: account.one("cbc:ID"), bic: account.one("cac:FinancialInstitutionBranch").one("cbc:ID"), bicIsNamed: false, name: account.one("cbc:Name") },
        cardNumber: card.one("cbc:PrimaryAccountNumberID"),
        cardholder: card.one("cbc:HolderName"),
        cardNetwork: card.one("cbc:NetworkID"),
        mandateId: mandate.one("cbc:ID"),
        debtorIban: mandate.one("cac:PayerFinancialAccount").one("cbc:ID"),
      }
    },
    creditorIds,
  )

  const delivery = root.one("cac:Delivery")
  const location = delivery.one("cac:DeliveryLocation")
  const order = root.one("cac:OrderReference")
  // Peppol requires a reference of the buyer, so without another one it is a number, not a missing one.
  const isWithoutOrder = isPeppol && root.look("cbc:BuyerReference").isClear && order.look("cbc:SalesOrderID").peek !== undefined && order.look("cbc:ID").peek === NO_ORDER
  if (isWithoutOrder) order.one("cbc:ID").expect(equals(NO_ORDER))
  const references = root.all("cac:AdditionalDocumentReference")
  const typeOf = (reference: At) => reference.look("cbc:DocumentTypeCode").peek ?? "916"
  // Not one too many of the kinds that have a field, but of a kind without one.
  for (const r of references) if (!["916", "130", ...(credit ? ["50"] : [])].includes(typeOf(r))) r.enter()
  // A credit note has no ProjectReference; EN 16931 puts the project here, marked with code 50.
  const project = credit ? root.oneOf(references.filter((r) => typeOf(r) === "50")) : root.one("cac:ProjectReference")
  if (credit) project.one("cbc:DocumentTypeCode").expect(equals("50"))
  const type = root.one(credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode")
  // EN 16931 allows 81 in both documents.
  const isContradiction = type.peek !== undefined && type.peek !== "81" && isCreditNote(type.peek) !== credit
  if (isContradiction) type.note("conflict")

  const lineTotals: Array<StatedTotals["lines"][number]> = []
  const lines = root.all(credit ? "cac:CreditNoteLine" : "cac:InvoiceLine").map((line): ReceivedLine => {
    const id = line.enter().one("cbc:ID").token()
    const quantity = line.one(credit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity")
    const unit = quantity.one("@unitCode").token()
    const item = line.one("cac:Item")
    const price = line.one("cac:Price")
    const discount = price.one("cac:AllowanceCharge")
    const standard = item.one("cac:StandardItemIdentification").one("cbc:ID")
    lineTotals.push(fields<StatedTotals["lines"][number]>({ id, net: amount(line.one("cbc:LineExtensionAmount")) }) ?? {})
    return (
      fields<ReceivedLine>({
        id,
        name: item.one("cbc:Name").text(),
        description: item.one("cbc:Description").text(),
        quantity: quantity.as(decimal),
        unit,
        ...priceOf({ net: price.one("cbc:PriceAmount"), baseQuantity: price.one("cbc:BaseQuantity"), gross: discount.one("cbc:BaseAmount"), discount: discount.one("cbc:Amount"), indicator: discount.one("cbc:ChargeIndicator") }, unit, amount),
        vat: vat(taxCategory(item.which("cac:ClassifiedTaxCategory", isVatCategory))),
        allowances: list(adjustments(line, false, false)),
        charges: list(adjustments(line, true, false)),
        period: period(line.one("cac:InvoicePeriod")),
        note: line.one("cbc:Note").text(),
        sellerItemId: item.one("cac:SellersItemIdentification").one("cbc:ID").token(),
        buyerItemId: item.one("cac:BuyersItemIdentification").one("cbc:ID").token(),
        standardItemId: identifier(standard),
        classifications: list(
          item.all("cac:CommodityClassification").map((c) => {
            const code = c.enter().one("cbc:ItemClassificationCode")
            return fields<Received<Classification>>({ code: code.token(), list: code.one("@listID").token(), listVersion: code.one("@listVersionID").token() })
          }),
        ),
        originCountry: item.one("cac:OriginCountry").one("cbc:IdentificationCode").token(),
        attributes: list(item.all("cac:AdditionalItemProperty").map((a) => fields<Received<NonNullable<Line["attributes"]>[number]>>({ name: a.enter().one("cbc:Name").text(), value: a.one("cbc:Value").text() }))),
        orderLineId: line.one("cac:OrderLineReference").one("cbc:LineID").token(),
        // Only ZUGFeRD EXTENDED has these two, and EXTENDED is only CII.
        orderReference: undefined,
        deliveryNoteReference: undefined,
        invoicedObject: invoicedObject(line.oneOf(line.all("cac:DocumentReference").filter((r) => typeOf(r) === "130"))),
        accountingReference: line.one("cbc:AccountingCost").text(),
      }) ?? {}
    )
  })

  const sums = root.one("cac:LegalMonetaryTotal")
  const stated =
    fields<Omit<StatedTotals, "lines" | "vatBreakdown">>({
      lineTotal: amount(sums.one("cbc:LineExtensionAmount")),
      allowances: amount(sums.one("cbc:AllowanceTotalAmount")),
      charges: amount(sums.one("cbc:ChargeTotalAmount")),
      net: amount(sums.one("cbc:TaxExclusiveAmount")),
      vat: isAllVat ? amount(vatTotal) : undefined,
      gross: amount(sums.one("cbc:TaxInclusiveAmount")),
      prepaid: amount(sums.one("cbc:PrepaidAmount")),
      rounding: amount(sums.one("cbc:PayableRoundingAmount")),
      due: amount(sums.one("cbc:PayableAmount")),
    }) ?? {}
  const countryOf = (party: string) => root.look(party).look("cac:Party").look("cac:PostalAddress").look("cac:Country").look("cbc:IdentificationCode").peek
  const allowances = list(adjustments(root, false, true))
  const charges = list(adjustments(root, true, true))
  const specificationId = root.one("cbc:CustomizationID").token()
  const issueDate = root.one("cbc:IssueDate").as(isoDate)
  const { paymentTerms, paymentDiscounts } = termsOf(root.one("cac:PaymentTerms").one("cbc:Note").text(), {
    specificationId, issueDate, currency, due: stated.due, seller: countryOf("cac:AccountingSupplierParty"), buyer: countryOf("cac:AccountingCustomerParty"),
  })
  const invoice: ReceivedInvoice = {
    ...fields<Omit<ReceivedInvoice, "lines">>({
      number: root.one("cbc:ID").token(),
      issueDate,
      typeCode: isContradiction ? undefined : type.token(),
      businessProcess: root.one("cbc:ProfileID").token(),
      currency,
      taxCurrency: taxCurrency(root.one("cbc:TaxCurrencyCode"), currency, root.oneOf(converted.filter(isConvertedVat)).one("cbc:TaxAmount")),
      buyerReference: root.one("cbc:BuyerReference").token(),
      dueDate: (credit ? root.oneOf(root.all("cac:PaymentMeans").flatMap((m) => m.all("cbc:PaymentDueDate"))) : root.one("cbc:DueDate")).as(isoDate),
      paymentTerms,
      paymentDiscounts,
      notes: list(root.all("cbc:Note").map((n) => note(n.enter()))),
      orderReference: isWithoutOrder ? undefined : order.one("cbc:ID").token(),
      salesOrderReference: order.one("cbc:SalesOrderID").token(),
      despatchAdviceReference: root.one("cac:DespatchDocumentReference").one("cbc:ID").token(),
      receivingAdviceReference: root.one("cac:ReceiptDocumentReference").one("cbc:ID").token(),
      deliveryNoteReference: undefined,
      tenderReference: root.one("cac:OriginatorDocumentReference").one("cbc:ID").token(),
      contractReference: root.one("cac:ContractDocumentReference").one("cbc:ID").token(),
      projectReference: project.one("cbc:ID").token(),
      invoicedObject: invoicedObject(root.oneOf(references.filter((r) => typeOf(r) === "130"))),
      accountingReference: root.one("cbc:AccountingCost").text(),
      taxPointDate: root.one("cbc:TaxPointDate").as(isoDate),
      taxPointEvent: root.one("cac:InvoicePeriod").one("cbc:DescriptionCode").as((code) => TAX_POINT_EVENTS.get(code)),
      precedingInvoices: list(
        root.all("cac:BillingReference").map((r) => {
          const preceding = r.enter().one("cac:InvoiceDocumentReference")
          return fields({ number: preceding.one("cbc:ID").token(), issueDate: preceding.one("cbc:IssueDate").as(isoDate) })
        }),
      ),
      seller: fields<ReceivedSeller>({
        ...seller.shared,
        taxNumber: seller.taxNumber(),
        legalInfo: seller.entity.one("cbc:CompanyLegalForm").text(),
        identifiers: list(seller.identifications.filter((i) => !isSepa(i)).map((i) => identifier(i.enter().one("cbc:ID")))),
      }),
      buyer: fields<ReceivedBuyer>({ ...buyer.shared, identifier: identifier(buyerAt.one("cac:PartyIdentification").one("cbc:ID")) }),
      payee: fields<Received<Payee>>({
        name: payeeAt.one("cac:PartyName").one("cbc:Name").text(),
        identifier: identifier(root.oneOf(payeeIds.filter((i) => !isSepa(i))).one("cbc:ID")),
        registrationId: identifier(payeeAt.one("cac:PartyLegalEntity").one("cbc:CompanyID")),
      }),
      taxRepresentative: fields<Received<TaxRepresentative>>({
        name: representative.one("cac:PartyName").one("cbc:Name").text(),
        vatId: vatIdOf(representative),
        address: address(representative.one("cac:PostalAddress")),
      }),
      delivery: fields<NonNullable<ReceivedInvoice["delivery"]>>({
        date: delivery.one("cbc:ActualDeliveryDate").as(isoDate),
        name: delivery.one("cac:DeliveryParty").one("cac:PartyName").one("cbc:Name").text(),
        locationId: identifier(location.one("cbc:ID")),
        address: address(location.one("cac:Address")),
      }),
      period: period(root.one("cac:InvoicePeriod")),
      payment: paid,
      allowances,
      charges,
      prepaidAmount: prepaidAmount(stated, vatBreakdown, [...lines, ...(allowances ?? []), ...(charges ?? [])] as ReadonlyArray<{ readonly vat?: ReceivedVat }>),
      roundingAmount: stated.rounding,
      attachments: list(
        references.filter((r) => typeOf(r) === "916").map((r) => {
          r.enter().one("cbc:DocumentTypeCode").token()
          const attachment = r.one("cac:Attachment")
          const file = attachment.one("cbc:EmbeddedDocumentBinaryObject")
          return fields<ReceivedAttachment>({
            id: r.one("cbc:ID").token(),
            description: r.one("cbc:DocumentDescription").text(),
            url: attachment.one("cac:ExternalReference").one("cbc:URI").token(),
            filename: file.one("@filename").text(),
            mimeType: file.one("@mimeCode").token(),
            content: file.as(base64),
          })
        }),
      ),
    }),
    lines,
  }
  return {
    specificationId,
    invoice,
    totals: {
      lines: lineTotals,
      vatBreakdown,
      ...stated,
    },
  }
}
