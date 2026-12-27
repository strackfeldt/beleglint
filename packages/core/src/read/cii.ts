// UN/CEFACT Cross Industry Invoice → object: the reverse of create/cii.ts.
import type { Classification, Contact, CoreAddress, CoreInvoiceInput, CoreSeller, DocumentReference, Identifier, InvoiceNote, Line, Payee, Period, TaxRepresentative } from "../create/types.ts"
import type { At } from "./cursor.ts"
import { ciiTerms } from "./discounts.ts"
import type { Body } from "./read.ts"
import type { Received, ReceivedAttachment, ReceivedBuyer, ReceivedInvoice, ReceivedLine, ReceivedSeller, ReceivedVat, StatedTotals } from "./types.ts"
import { adjustment, adjustmentsOf, amountIn, base64, canBeVat, decimal, equals, fields, isoDate, isVat, list, payment, prepaidAmount, priceOf, taxCurrency, totalsIn, vatWith } from "./values.ts"

/** Dates are YYYYMMDD, which is format 102. Months and weeks (610, 616) are not dates. */
const date = (at: At, type = "udt:DateTimeString") => {
  const text = at.one(type)
  const format = text.one("@format")
  const read = (format.peek ?? "102") === "102" ? text.as((value) => (/^\d{8}$/.test(value) ? isoDate(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`) : undefined)) : undefined
  if (read === undefined) text.note("unsupported-value")
  else format.token()
  return read
}

const address = (at: At) =>
  fields<Received<CoreAddress>>({
    line1: at.one("ram:LineOne").text(),
    line2: at.one("ram:LineTwo").text(),
    line3: at.one("ram:LineThree").text(),
    postalCode: at.one("ram:PostcodeCode").token(),
    city: at.one("ram:CityName").text(),
    subdivision: at.one("ram:CountrySubDivisionName").text(),
    country: at.one("ram:CountryID").token(),
  })

const identifier = (at: At) => fields<Received<Identifier>>({ value: at.token(), scheme: at.one("@schemeID").token() })

/** A document with a number. Without one, a date or a line says nothing about which it is, and stays in `unmapped`. */
const documentReference = (at: At, withLine = false) => {
  const number = at.one("ram:IssuerAssignedID").token()
  if (number === undefined) return undefined
  return fields<Received<DocumentReference & { readonly lineId?: string }>>({ number, lineId: withLine ? at.one("ram:LineID").token() : undefined, issueDate: date(at.one("ram:FormattedIssueDateTime"), "qdt:DateTimeString") })
}

/** The first of several elements that EN 16931 uses for one term; the others are reported. */
const firstOf = (at: At, ...names: ReadonlyArray<string>) => at.one(names.find((name) => at.look(name).peek !== undefined) ?? names[0]!)

/** The number of a party with this scheme: "VA" for the VAT ID, "FC" for the tax number. */
const registration = (party: At, scheme: string) => {
  const id = party.oneOf(party.all("ram:SpecifiedTaxRegistration").filter((r) => r.look("ram:ID").look("@schemeID").peek === scheme)).one("ram:ID")
  const value = id.token()
  if (value !== undefined) id.one("@schemeID").token()
  return value
}

/** An identifier with a scheme is a GlobalID. */
const partyId = (at: At) => identifier(firstOf(at, "ram:GlobalID", "ram:ID"))

/** An object the invoice or a line is about, marked with code 130. */
const invoicedObject = (at: At) => {
  const value = at.one("ram:IssuerAssignedID").token()
  if (value === undefined) return undefined
  at.one("ram:TypeCode").expect(equals("130"))
  return fields<Received<Identifier>>({ value, scheme: at.one("ram:ReferenceTypeCode").token() })
}

const note = (at: At): string | Received<InvoiceNote> | undefined => {
  const [text, subjectCode] = [at.one("ram:Content").text(), at.one("ram:SubjectCode").token()]
  return subjectCode === undefined ? text : fields<Received<InvoiceNote>>({ text, subjectCode })
}

/** UNTDID 2475 */
const TAX_POINT_EVENTS: ReadonlyMap<string, CoreInvoiceInput["taxPointEvent"]> = new Map([["5", "issue"], ["29", "delivery"], ["72", "payment"]])

const party = (at: At) => {
  const organisation = at.one("ram:SpecifiedLegalOrganization")
  const contact = at.one("ram:DefinedTradeContact")
  const endpoint = at.one("ram:URIUniversalCommunication").one("ram:URIID")
  return {
    taxNumber: () => registration(at, "FC"),
    shared: {
      name: at.one("ram:Name").text(),
      tradingName: organisation.one("ram:TradingBusinessName").text(),
      address: address(at.one("ram:PostalTradeAddress")),
      vatId: registration(at, "VA"),
      registrationId: identifier(organisation.one("ram:ID")),
      electronicAddress: fields<Received<NonNullable<CoreSeller["electronicAddress"]>>>({ scheme: endpoint.one("@schemeID").token(), value: endpoint.token() }),
      contact: fields<Received<Contact>>({
        name: firstOf(contact, "ram:PersonName", "ram:DepartmentName").text(),
        phone: contact.one("ram:TelephoneUniversalCommunication").one("ram:CompleteNumber").token(),
        email: contact.one("ram:EmailURIUniversalCommunication").one("ram:URIID").token(),
      }),
    },
  }
}

const period = (at: At) => fields<Received<Period>>({ start: date(at.one("ram:StartDateTime")), end: date(at.one("ram:EndDateTime")) })

const isVatTax = (at: At) => canBeVat(at.look("ram:TypeCode"))
const tax = (at: At) => {
  at.one("ram:TypeCode").expect(isVat)
  return { category: at.one("ram:CategoryCode"), rate: at.one("ram:RateApplicablePercent"), reason: at.one("ram:ExemptionReason"), reasonCode: at.one("ram:ExemptionReasonCode") }
}

export const fromCii = (root: At): Body => {
  const context = root.one("rsm:ExchangedDocumentContext")
  const header = root.one("rsm:ExchangedDocument")
  const transaction = root.one("rsm:SupplyChainTradeTransaction")
  const agreement = transaction.one("ram:ApplicableHeaderTradeAgreement")
  const shipment = transaction.one("ram:ApplicableHeaderTradeDelivery")
  const settlement = transaction.one("ram:ApplicableHeaderTradeSettlement")
  const currency = settlement.one("ram:InvoiceCurrencyCode").token()
  const amount = amountIn(currency, root)

  const taxes = settlement.all("ram:ApplicableTradeTax")
  const vatBreakdown = taxes.flatMap((at) => {
    if (!isVatTax(at)) {
      at.skip()
      return []
    }
    const { category, rate, reason, reasonCode } = tax(at.enter())
    const entry = fields<StatedTotals["vatBreakdown"][number]>({
      category: category.token(),
      rate: rate.as(decimal),
      taxable: amount(at.one("ram:BasisAmount")),
      tax: amount(at.one("ram:CalculatedAmount")),
      exemptionReason: reason.text(),
      exemptionCode: reasonCode.token(),
    })
    return entry ? [entry] : []
  })
  const vat = vatWith(vatBreakdown)

  const adjustments = (at: At, charge: boolean, withVat: boolean) =>
    adjustmentsOf(at.all("ram:SpecifiedTradeAllowanceCharge"), charge, (a) => a.one("ram:ChargeIndicator").one("udt:Indicator"), (a) => {
      const read = adjustment({ amount: a.one("ram:ActualAmount"), percent: a.one("ram:CalculationPercent"), base: a.one("ram:BasisAmount"), reason: a.one("ram:Reason"), reasonCode: a.one("ram:ReasonCode") }, amount)
      const category = withVat ? vat(tax(a.which("ram:CategoryTradeTax", isVatTax))) : undefined
      return category ? { ...read, vat: category } : read
    })

  const specificationId = context.one("ram:GuidelineSpecifiedDocumentContextParameter").one("ram:ID").token()
  const issueDate = date(header.one("ram:IssueDateTime"))
  const sums = settlement.one("ram:SpecifiedTradeSettlementHeaderMonetarySummation")
  const countryOf = (name: string) => agreement.look(name).look("ram:PostalTradeAddress").look("ram:CountryID").peek
  const { mandateId, dueDate, paymentTerms, paymentDiscounts } = ciiTerms(
    settlement,
    { specificationId, issueDate, currency, due: decimal(sums.look("ram:DuePayableAmount").peek ?? ""), seller: countryOf("ram:SellerTradeParty"), buyer: countryOf("ram:BuyerTradeParty") },
    amount,
    date,
  )
  const creditorId = settlement.one("ram:CreditorReferenceID")
  const reference = settlement.one("ram:PaymentReference")
  const means = "ram:SpecifiedTradeSettlementPaymentMeans"
  const readMeans = (at: At) => {
    const account = at.one("ram:PayeePartyCreditorFinancialAccount")
    const card = at.one("ram:ApplicableTradeSettlementFinancialCard")
    return {
      code: at.one("ram:TypeCode"),
      text: at.one("ram:Information"),
      reference,
      account: {
        iban: account.one("ram:IBANID"),
        proprietary: account.one("ram:ProprietaryID"),
        bic: at.one("ram:PayeeSpecifiedCreditorFinancialInstitution").one("ram:BICID"),
        bicIsNamed: true,
        name: account.one("ram:AccountName"),
      },
      cardNumber: card.one("ram:ID"),
      cardholder: card.one("ram:CardholderName"),
      mandateId,
      debtorIban: at.one("ram:PayerPartyDebtorFinancialAccount").one("ram:IBANID"),
    }
  }
  // CII does not say whose creditor identifier it is.
  const paid = payment(settlement.first(means), settlement.all(means).slice(1), readMeans, { unknown: creditorId })

  /** Stated with each VAT rate, although it is for all. */
  const forAll = (places: ReadonlyArray<At>) => {
    const at = settlement.oneOf(places)
    return { at, others: places.filter((place) => !place.is(at)) }
  }
  const vatTaxes = taxes.filter(isVatTax)
  const pointDate = forAll(vatTaxes.flatMap((t) => t.all("ram:TaxPointDate")))
  const taxPointDate = date(pointDate.at, "udt:DateString")
  if (taxPointDate !== undefined) for (const other of pointDate.others) date(other.enter(), "udt:DateString")
  const pointEvent = forAll(vatTaxes.flatMap((t) => t.all("ram:DueDateTypeCode")))
  const eventCode = pointEvent.at.peek
  const taxPointEvent = pointEvent.at.as((code) => TAX_POINT_EVENTS.get(code))
  if (taxPointEvent !== undefined) for (const other of pointEvent.others) other.expect(equals(eventCode))

  const references = agreement.all("ram:AdditionalReferencedDocument")
  const typeOf = (reference: At) => reference.look("ram:TypeCode").peek
  const ofType = (at: At, all: ReadonlyArray<At>, type: string) => at.oneOf(all.filter((r) => typeOf(r) === type))
  // Not one too many of the kinds that have a field, but of a kind without one.
  for (const r of references) if (!["916", "50", "130"].includes(typeOf(r) ?? "")) r.enter()
  const tender = ofType(agreement, references, "50")
  const tenderReference = tender.one("ram:IssuerAssignedID").token()
  if (tenderReference !== undefined) tender.one("ram:TypeCode").token()
  const project = agreement.one("ram:SpecifiedProcuringProject")
  // The schema requires a name; EN 16931 only knows the reference.
  project.one("ram:Name").expect(equals("Project reference", project.look("ram:ID").peek))

  const lineTotals: Array<StatedTotals["lines"][number]> = []
  const lines = transaction.all("ram:IncludedSupplyChainTradeLineItem").flatMap((line): ReceivedLine[] => {
    const about = line.enter().one("ram:AssociatedDocumentLineDocument")
    // Groups repeat what their lines say, and information is not billed. Neither is a line of the invoice.
    if ((about.look("ram:LineStatusReasonCode").peek ?? "DETAIL") !== "DETAIL") return []
    const product = line.one("ram:SpecifiedTradeProduct")
    const terms = line.one("ram:SpecifiedLineTradeAgreement")
    const settled = line.one("ram:SpecifiedLineTradeSettlement")
    const id = about.one("ram:LineID").token()
    const order = terms.one("ram:BuyerOrderReferencedDocument")
    const delivered = line.one("ram:SpecifiedLineTradeDelivery")
    const quantity = delivered.one("ram:BilledQuantity")
    const unit = quantity.one("@unitCode").token()
    // EXTENDED can state other prices as well, each with a type. Only the one without applies (BR-FXEXT-13 and 14).
    const applies = (at: At) => !at.all("ram:TypeCode").length
    const price = terms.which("ram:NetPriceProductTradePrice", applies)
    const gross = terms.which("ram:GrossPriceProductTradePrice", applies)
    const discount = gross.one("ram:AppliedTradeAllowanceCharge")
    const net = amount(settled.one("ram:SpecifiedTradeSettlementLineMonetarySummation").one("ram:LineTotalAmount"))
    lineTotals.push(fields<StatedTotals["lines"][number]>({ id, net }) ?? {})
    return [
      fields<ReceivedLine>({
        id,
        name: product.one("ram:Name").text(),
        description: product.one("ram:Description").text(),
        quantity: quantity.as(decimal),
        unit,
        ...priceOf(
          {
            net: price.one("ram:ChargeAmount"),
            baseQuantity: price.one("ram:BasisQuantity"),
            gross: gross.one("ram:ChargeAmount"),
            grossBaseQuantity: gross.one("ram:BasisQuantity"),
            discount: discount.one("ram:ActualAmount"),
            indicator: discount.one("ram:ChargeIndicator").one("udt:Indicator"),
          },
          unit,
          amount,
        ),
        vat: vat(tax(settled.which("ram:ApplicableTradeTax", isVatTax))),
        allowances: list(adjustments(settled, false, false)),
        charges: list(adjustments(settled, true, false)),
        period: period(settled.one("ram:BillingSpecifiedPeriod")),
        note: about.one("ram:IncludedNote").one("ram:Content").text(),
        sellerItemId: product.one("ram:SellerAssignedID").token(),
        buyerItemId: product.one("ram:BuyerAssignedID").token(),
        standardItemId: identifier(product.one("ram:GlobalID")),
        classifications: list(
          product.all("ram:DesignatedProductClassification").map((c) => {
            const code = c.enter().one("ram:ClassCode")
            return fields<Received<Classification>>({ code: code.token(), list: code.one("@listID").token(), listVersion: code.one("@listVersionID").token() })
          }),
        ),
        originCountry: product.one("ram:OriginTradeCountry").one("ram:ID").token(),
        attributes: list(
          product.all("ram:ApplicableProductCharacteristic").map((a) => fields<Received<NonNullable<Line["attributes"]>[number]>>({ name: a.enter().one("ram:Description").text(), value: a.one("ram:Value").text() })),
        ),
        orderLineId: order.one("ram:LineID").token(),
        orderReference: documentReference(order),
        deliveryNoteReference: documentReference(delivered.one("ram:DeliveryNoteReferencedDocument"), true),
        invoicedObject: invoicedObject(ofType(settled, settled.all("ram:AdditionalReferencedDocument"), "130")),
        accountingReference: settled.one("ram:ReceivableSpecifiedTradeAccountingAccount").one("ram:ID").text(),
      }) ?? {},
    ]
  })

  const sellerAt = agreement.one("ram:SellerTradeParty")
  const seller = party(sellerAt)
  const buyerAt = agreement.one("ram:BuyerTradeParty")
  const shipTo = shipment.one("ram:ShipToTradeParty")
  const { own: ours, converted } = totalsIn(currency, settlement.look("ram:TaxCurrencyCode").peek, sums.all("ram:TaxTotalAmount"), (total) => total)
  const vatTotal = sums.oneOf(ours)
  // The total includes all taxes, so with another one it is not the VAT.
  const isAllVat = taxes.every(isVatTax)
  if (!isAllVat) for (const at of [...ours, ...converted]) at.note("conflict")
  const stated =
    fields<Omit<StatedTotals, "lines" | "vatBreakdown">>({
      lineTotal: amount(sums.one("ram:LineTotalAmount")),
      allowances: amount(sums.one("ram:AllowanceTotalAmount")),
      charges: amount(sums.one("ram:ChargeTotalAmount")),
      net: amount(sums.one("ram:TaxBasisTotalAmount")),
      vat: isAllVat ? amount(vatTotal) : undefined,
      gross: amount(sums.one("ram:GrandTotalAmount")),
      prepaid: amount(sums.one("ram:TotalPrepaidAmount")),
      rounding: amount(sums.one("ram:RoundingAmount")),
      due: amount(sums.one("ram:DuePayableAmount")),
    }) ?? {}
  const payee = settlement.one("ram:PayeeTradeParty")
  const representative = agreement.one("ram:SellerTaxRepresentativeTradeParty")
  const idIn = (at: At) => at.one("ram:IssuerAssignedID").token()
  const allowances = list(adjustments(settlement, false, true))
  const charges = list(adjustments(settlement, true, true))
  const invoice: ReceivedInvoice = {
    ...fields<Omit<ReceivedInvoice, "lines">>({
      number: header.one("ram:ID").token(),
      issueDate,
      typeCode: header.one("ram:TypeCode").token(),
      businessProcess: context.one("ram:BusinessProcessSpecifiedDocumentContextParameter").one("ram:ID").token(),
      currency,
      taxCurrency: taxCurrency(settlement.one("ram:TaxCurrencyCode"), currency, sums.oneOf(isAllVat ? converted : [])),
      buyerReference: agreement.one("ram:BuyerReference").token(),
      dueDate,
      paymentTerms,
      paymentDiscounts,
      notes: list(header.all("ram:IncludedNote").map((n) => note(n.enter()))),
      orderReference: idIn(agreement.one("ram:BuyerOrderReferencedDocument")),
      salesOrderReference: idIn(agreement.one("ram:SellerOrderReferencedDocument")),
      despatchAdviceReference: idIn(shipment.one("ram:DespatchAdviceReferencedDocument")),
      receivingAdviceReference: idIn(shipment.one("ram:ReceivingAdviceReferencedDocument")),
      deliveryNoteReference: documentReference(shipment.one("ram:DeliveryNoteReferencedDocument")),
      tenderReference,
      contractReference: idIn(agreement.one("ram:ContractReferencedDocument")),
      projectReference: project.one("ram:ID").token(),
      invoicedObject: invoicedObject(ofType(agreement, references, "130")),
      accountingReference: settlement.one("ram:ReceivableSpecifiedTradeAccountingAccount").one("ram:ID").text(),
      taxPointDate,
      taxPointEvent,
      precedingInvoices: list(
        settlement.all("ram:InvoiceReferencedDocument").map((r) => fields({ number: r.enter().one("ram:IssuerAssignedID").token(), issueDate: date(r.one("ram:FormattedIssueDateTime"), "qdt:DateTimeString") })),
      ),
      seller: fields<ReceivedSeller>({
        ...seller.shared,
        taxNumber: seller.taxNumber(),
        legalInfo: sellerAt.one("ram:Description").text(),
        identifiers: list([...sellerAt.all("ram:ID"), ...sellerAt.all("ram:GlobalID")].map((id) => identifier(id.enter()))),
      }),
      buyer: fields<ReceivedBuyer>({ ...party(buyerAt).shared, identifier: partyId(buyerAt) }),
      payee: fields<Received<Payee>>({ name: payee.one("ram:Name").text(), identifier: partyId(payee), registrationId: identifier(payee.one("ram:SpecifiedLegalOrganization").one("ram:ID")) }),
      taxRepresentative: fields<Received<TaxRepresentative>>({ name: representative.one("ram:Name").text(), vatId: registration(representative, "VA"), address: address(representative.one("ram:PostalTradeAddress")) }),
      delivery: fields<NonNullable<ReceivedInvoice["delivery"]>>({
        date: date(shipment.one("ram:ActualDeliverySupplyChainEvent").one("ram:OccurrenceDateTime")),
        name: shipTo.one("ram:Name").text(),
        locationId: partyId(shipTo),
        address: address(shipTo.one("ram:PostalTradeAddress")),
      }),
      period: period(settlement.one("ram:BillingSpecifiedPeriod")),
      payment: paid,
      allowances,
      charges,
      prepaidAmount: prepaidAmount(stated, vatBreakdown, [...lines, ...(allowances ?? []), ...(charges ?? [])] as ReadonlyArray<{ readonly vat?: ReceivedVat }>),
      roundingAmount: stated.rounding,
      attachments: list(
        references.filter((r) => typeOf(r) === "916").map((r) => {
          r.enter().one("ram:TypeCode").token()
          const file = r.one("ram:AttachmentBinaryObject")
          return fields<ReceivedAttachment>({
            id: r.one("ram:IssuerAssignedID").token(),
            description: r.one("ram:Name").text(),
            url: r.one("ram:URIID").token(),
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
