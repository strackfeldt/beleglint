// UN/CEFACT Cross Industry Invoice → object: the reverse of create/cii.ts.
import type { Address, Contact, Identifier, Period, Seller } from "../create/types.ts"
import type { At } from "./cursor.ts"
import type { Body } from "./read.ts"
import type { Received, ReceivedBuyer, ReceivedInvoice, ReceivedLine, ReceivedSeller, StatedTotals } from "./types.ts"
import { adjustment, adjustmentsOf, amountIn, base64, canBeVat, decimal, equals, fields, isoDate, isVat, list, payment, priceOf, totalsIn, vatWith } from "./values.ts"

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
  fields<Received<Address>>({
    line1: at.one("ram:LineOne").text(),
    line2: at.one("ram:LineTwo").text(),
    line3: at.one("ram:LineThree").text(),
    postalCode: at.one("ram:PostcodeCode").token(),
    city: at.one("ram:CityName").text(),
    subdivision: at.one("ram:CountrySubDivisionName").text(),
    country: at.one("ram:CountryID").token(),
  })

const identifier = (at: At) => fields<Received<Identifier>>({ value: at.token(), scheme: at.one("@schemeID").token() })

/** The first of several elements that EN 16931 uses for one term; the others are reported. */
const firstOf = (at: At, ...names: ReadonlyArray<string>) => at.one(names.find((name) => at.look(name).peek !== undefined) ?? names[0]!)

const party = (at: At) => {
  const organisation = at.one("ram:SpecifiedLegalOrganization")
  const contact = at.one("ram:DefinedTradeContact")
  const endpoint = at.one("ram:URIUniversalCommunication").one("ram:URIID")
  const registrations = at.all("ram:SpecifiedTaxRegistration")
  const registration = (scheme: string) => {
    const id = at.oneOf(registrations.filter((r) => r.look("ram:ID").look("@schemeID").peek === scheme)).one("ram:ID")
    return () => {
      const value = id.token()
      if (value !== undefined) id.one("@schemeID").token()
      return value
    }
  }
  const [vatId, taxNumber] = [registration("VA"), registration("FC")]
  return {
    taxNumber,
    shared: {
      name: at.one("ram:Name").text(),
      tradingName: organisation.one("ram:TradingBusinessName").text(),
      address: address(at.one("ram:PostalTradeAddress")),
      vatId: vatId(),
      registrationId: identifier(organisation.one("ram:ID")),
      electronicAddress: fields<Received<Seller["electronicAddress"]>>({ scheme: endpoint.one("@schemeID").token(), value: endpoint.token() }),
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

  const terms = settlement.all("ram:SpecifiedTradePaymentTerms")
  /** Several payment terms are allowed in newer versions, and each may state something else. */
  const term = (name: string) => settlement.oneOf(terms.flatMap((t) => t.enter().all(name)))
  const means = settlement.first("ram:SpecifiedTradeSettlementPaymentMeans")
  const account = means.one("ram:PayeePartyCreditorFinancialAccount")
  const paid = payment({
    code: means.one("ram:TypeCode"),
    text: means.one("ram:Information"),
    reference: settlement.one("ram:PaymentReference"),
    iban: account.one("ram:IBANID"),
    bic: means.one("ram:PayeeSpecifiedCreditorFinancialInstitution").one("ram:BICID"),
    bicIsNamed: true,
    accountName: account.one("ram:AccountName"),
    mandateId: term("ram:DirectDebitMandateID"),
    creditorId: settlement.one("ram:CreditorReferenceID"),
    debtorIban: means.one("ram:PayerPartyDebtorFinancialAccount").one("ram:IBANID"),
  })

  const references = agreement.all("ram:AdditionalReferencedDocument")
  const typeOf = (reference: At) => reference.look("ram:TypeCode").peek
  for (const r of references) if (typeOf(r) !== "916") r.enter().look("ram:IssuerAssignedID").note("no-field", typeOf(r) === "50" ? "BT-17" : typeOf(r) === "130" ? "BT-18" : undefined)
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
    const quantity = line.one("ram:SpecifiedLineTradeDelivery").one("ram:BilledQuantity")
    const unit = quantity.one("@unitCode").token()
    const price = terms.one("ram:NetPriceProductTradePrice")
    const net = amount(settled.one("ram:SpecifiedTradeSettlementLineMonetarySummation").one("ram:LineTotalAmount"))
    lineTotals.push(fields<StatedTotals["lines"][number]>({ id, net }) ?? {})
    return [
      fields<ReceivedLine>({
        id,
        name: product.one("ram:Name").text(),
        description: product.one("ram:Description").text(),
        quantity: quantity.as(decimal),
        unit,
        ...priceOf(price.one("ram:ChargeAmount"), price.one("ram:BasisQuantity"), unit, amount),
        vat: vat(tax(settled.which("ram:ApplicableTradeTax", isVatTax))),
        allowances: list(adjustments(settled, false, false)),
        charges: list(adjustments(settled, true, false)),
        period: period(settled.one("ram:BillingSpecifiedPeriod")),
        note: about.one("ram:IncludedNote").one("ram:Content").text(),
        sellerItemId: product.one("ram:SellerAssignedID").token(),
        buyerItemId: product.one("ram:BuyerAssignedID").token(),
        orderLineId: terms.one("ram:BuyerOrderReferencedDocument").one("ram:LineID").token(),
      }) ?? {},
    ]
  })

  const sellerAt = agreement.one("ram:SellerTradeParty")
  const seller = party(sellerAt)
  const buyerAt = agreement.one("ram:BuyerTradeParty")
  const shipTo = shipment.one("ram:ShipToTradeParty")
  const sums = settlement.one("ram:SpecifiedTradeSettlementHeaderMonetarySummation")
  const ours = totalsIn(currency, settlement.look("ram:TaxCurrencyCode").peek, sums.all("ram:TaxTotalAmount"), (total) => total)
  const vatTotal = sums.oneOf(ours)
  // The total includes all taxes, so with another one it is not the VAT.
  const isAllVat = taxes.every(isVatTax)
  if (!isAllVat) for (const at of ours) at.note("conflict")
  const prepaid = amount(sums.one("ram:TotalPrepaidAmount"))
  const rounding = amount(sums.one("ram:RoundingAmount"))
  const invoice: ReceivedInvoice = {
    ...fields<Omit<ReceivedInvoice, "lines">>({
      number: header.one("ram:ID").token(),
      issueDate: date(header.one("ram:IssueDateTime")),
      typeCode: header.one("ram:TypeCode").token(),
      currency,
      buyerReference: agreement.one("ram:BuyerReference").token(),
      dueDate: date(term("ram:DueDateDateTime")),
      paymentTerms: term("ram:Description").text(),
      notes: list(header.all("ram:IncludedNote").map((note) => note.enter().one("ram:Content").text())),
      orderReference: agreement.one("ram:BuyerOrderReferencedDocument").one("ram:IssuerAssignedID").token(),
      contractReference: agreement.one("ram:ContractReferencedDocument").one("ram:IssuerAssignedID").token(),
      projectReference: project.one("ram:ID").token(),
      precedingInvoices: list(
        settlement.all("ram:InvoiceReferencedDocument").map((r) => fields({ number: r.enter().one("ram:IssuerAssignedID").token(), issueDate: date(r.one("ram:FormattedIssueDateTime"), "qdt:DateTimeString") })),
      ),
      seller: fields<ReceivedSeller>({
        ...seller.shared,
        taxNumber: seller.taxNumber(),
        legalInfo: sellerAt.one("ram:Description").text(),
        identifiers: list([...sellerAt.all("ram:ID"), ...sellerAt.all("ram:GlobalID")].map((id) => identifier(id.enter()))),
      }),
      buyer: fields<ReceivedBuyer>({ ...party(buyerAt).shared, identifier: identifier(firstOf(buyerAt, "ram:GlobalID", "ram:ID")) }),
      delivery: fields({
        date: date(shipment.one("ram:ActualDeliverySupplyChainEvent").one("ram:OccurrenceDateTime")),
        name: shipTo.one("ram:Name").text(),
        address: address(shipTo.one("ram:PostalTradeAddress")),
      }),
      period: period(settlement.one("ram:BillingSpecifiedPeriod")),
      payment: paid,
      allowances: list(adjustments(settlement, false, true)),
      charges: list(adjustments(settlement, true, true)),
      prepaidAmount: prepaid,
      roundingAmount: rounding,
      attachments: list(
        references.filter((r) => typeOf(r) === "916").map((r) => {
          r.enter().one("ram:TypeCode").token()
          const file = r.one("ram:AttachmentBinaryObject")
          return fields({
            id: r.one("ram:IssuerAssignedID").token(),
            description: r.one("ram:Name").text(),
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
    specificationId: context.one("ram:GuidelineSpecifiedDocumentContextParameter").one("ram:ID").token(),
    businessProcess: context.one("ram:BusinessProcessSpecifiedDocumentContextParameter").one("ram:ID").token(),
    invoice,
    totals: {
      lines: lineTotals,
      vatBreakdown,
      ...fields<Omit<StatedTotals, "lines" | "vatBreakdown">>({
        lineTotal: amount(sums.one("ram:LineTotalAmount")),
        allowances: amount(sums.one("ram:AllowanceTotalAmount")),
        charges: amount(sums.one("ram:ChargeTotalAmount")),
        net: amount(sums.one("ram:TaxBasisTotalAmount")),
        vat: isAllVat ? amount(vatTotal) : undefined,
        gross: amount(sums.one("ram:GrandTotalAmount")),
        prepaid,
        rounding,
        due: amount(sums.one("ram:DuePayableAmount")),
      }),
    },
  }
}
