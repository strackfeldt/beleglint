// UBL 2.1 Invoice or CreditNote → object: the reverse of create/ubl.ts, in the same order.
import type { Address, Contact, Identifier, Period, Seller } from "../create/types.ts"
import type { At } from "./cursor.ts"
import { adjustment, adjustmentsOf, amountIn, base64, canBeVat, decimal, equals, fields, isoDate, isVat, list, payment, priceOf, totalsIn, vatWith } from "./values.ts"
import type { Body } from "./read.ts"
import type { Received, ReceivedBuyer, ReceivedInvoice, ReceivedLine, ReceivedSeller, StatedTotals } from "./types.ts"

const address = (at: At) =>
  fields<Received<Address>>({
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

const party = (at: At) => {
  const entity = at.one("cac:PartyLegalEntity")
  const contact = at.one("cac:Contact")
  const endpoint = at.one("cbc:EndpointID")
  const schemes = at.all("cac:PartyTaxScheme")
  const codeOf = (scheme: At) => scheme.look("cac:TaxScheme").look("cbc:ID")
  const of = (wanted: (code: string) => boolean) => at.oneOf(schemes.filter((s) => wanted(codeOf(s).peek ?? "")))
  /** BT-32 may have any other scheme than "VAT", but only these say that it is a tax number. */
  const [vat, other] = [of(isVat), of((code) => /^(?:FC|TAX)$/i.test(code))]
  codeOf(vat).expect(isVat)
  return {
    entity,
    identifications: at.all("cac:PartyIdentification"),
    taxNumber: () => {
      codeOf(other).expect(equals("FC"))
      return other.one("cbc:CompanyID").token()
    },
    shared: {
      name: entity.one("cbc:RegistrationName").text(),
      tradingName: at.one("cac:PartyName").one("cbc:Name").text(),
      address: address(at.one("cac:PostalAddress")),
      vatId: vat.one("cbc:CompanyID").token(),
      registrationId: identifier(entity.one("cbc:CompanyID")),
      electronicAddress: fields<Received<Seller["electronicAddress"]>>({ scheme: endpoint.one("@schemeID").token(), value: endpoint.token() }),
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

/** UNTDID 1001 codes that EN 16931 allows in a CreditNote (BR-CL-01). Of them, an Invoice may only have 81. */
const CREDIT_NOTES = new Set("81 83 261 262 296 308 381 396 420 458 502 503 532".split(" "))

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
  const ours = totalsIn(currency, root.look("cbc:TaxCurrencyCode").peek, taxTotals, (total) => total.look("cbc:TaxAmount"))
  const detailed = ours.filter((total) => total.all("cac:TaxSubtotal").length)
  const taxTotal = root.oneOf(detailed.length ? detailed : ours)
  // A total that includes another tax is not the VAT.
  const vatTotal = taxTotal.one("cbc:TaxAmount")
  const isAllVat = taxTotal.all("cac:TaxSubtotal").every(isVatSubtotal)
  if (!isAllVat) vatTotal.note("conflict")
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

  const means = root.first("cac:PaymentMeans")
  const account = means.one("cac:PayeeFinancialAccount")
  const mandate = means.one("cac:PaymentMandate")
  const seller = party(root.one("cac:AccountingSupplierParty").one("cac:Party"))
  const buyerAt = root.one("cac:AccountingCustomerParty").one("cac:Party")
  const buyer = party(buyerAt)
  const creditor = root.oneOf(seller.identifications.filter(isSepa)).one("cbc:ID")
  creditor.note("no-field", "BT-90")
  const code = means.one("cbc:PaymentMeansCode")
  const paid = payment({
    code,
    text: code.one("@name"),
    reference: means.one("cbc:PaymentID"),
    iban: account.one("cbc:ID"),
    bic: account.one("cac:FinancialInstitutionBranch").one("cbc:ID"),
    bicIsNamed: false,
    accountName: account.one("cbc:Name"),
    mandateId: mandate.one("cbc:ID"),
    creditorId: creditor,
    debtorIban: mandate.one("cac:PayerFinancialAccount").one("cbc:ID"),
  })

  const delivery = root.one("cac:Delivery")
  const references = root.all("cac:AdditionalDocumentReference")
  const typeOf = (reference: At) => reference.look("cbc:DocumentTypeCode").peek ?? "916"
  for (const r of references) if (typeOf(r) === "130") r.enter().look("cbc:ID").note("no-field", "BT-18")
  // A credit note has no ProjectReference; EN 16931 puts the project here, marked with code 50.
  const project = credit ? root.oneOf(references.filter((r) => typeOf(r) === "50")) : root.one("cac:ProjectReference")
  if (credit) project.one("cbc:DocumentTypeCode").expect(equals("50"))
  const type = root.one(credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode")
  const isContradiction = type.peek !== undefined && (credit ? !CREDIT_NOTES.has(type.peek) : type.peek !== "81" && CREDIT_NOTES.has(type.peek))
  if (isContradiction) type.note("conflict")

  const lineTotals: Array<StatedTotals["lines"][number]> = []
  const lines = root.all(credit ? "cac:CreditNoteLine" : "cac:InvoiceLine").map((line): ReceivedLine => {
    const id = line.enter().one("cbc:ID").token()
    const quantity = line.one(credit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity")
    const unit = quantity.one("@unitCode").token()
    const item = line.one("cac:Item")
    const price = line.one("cac:Price")
    lineTotals.push(fields<StatedTotals["lines"][number]>({ id, net: amount(line.one("cbc:LineExtensionAmount")) }) ?? {})
    return (
      fields<ReceivedLine>({
        id,
        name: item.one("cbc:Name").text(),
        description: item.one("cbc:Description").text(),
        quantity: quantity.as(decimal),
        unit,
        ...priceOf(price.one("cbc:PriceAmount"), price.one("cbc:BaseQuantity"), unit, amount),
        vat: vat(taxCategory(item.which("cac:ClassifiedTaxCategory", isVatCategory))),
        allowances: list(adjustments(line, false, false)),
        charges: list(adjustments(line, true, false)),
        period: period(line.one("cac:InvoicePeriod")),
        note: line.one("cbc:Note").text(),
        sellerItemId: item.one("cac:SellersItemIdentification").one("cbc:ID").token(),
        buyerItemId: item.one("cac:BuyersItemIdentification").one("cbc:ID").token(),
        orderLineId: line.one("cac:OrderLineReference").one("cbc:LineID").token(),
      }) ?? {}
    )
  })

  const sums = root.one("cac:LegalMonetaryTotal")
  const prepaid = amount(sums.one("cbc:PrepaidAmount"))
  const rounding = amount(sums.one("cbc:PayableRoundingAmount"))
  const invoice: ReceivedInvoice = {
    ...fields<Omit<ReceivedInvoice, "lines">>({
      number: root.one("cbc:ID").token(),
      issueDate: root.one("cbc:IssueDate").as(isoDate),
      typeCode: isContradiction ? undefined : type.token(),
      currency,
      buyerReference: root.one("cbc:BuyerReference").token(),
      dueDate: (credit ? root.oneOf(root.all("cac:PaymentMeans").flatMap((m) => m.all("cbc:PaymentDueDate"))) : root.one("cbc:DueDate")).as(isoDate),
      paymentTerms: root.one("cac:PaymentTerms").one("cbc:Note").text(),
      notes: list(root.all("cbc:Note").map((note) => note.enter().text())),
      orderReference: root.one("cac:OrderReference").one("cbc:ID").token(),
      contractReference: root.one("cac:ContractDocumentReference").one("cbc:ID").token(),
      projectReference: project.one("cbc:ID").token(),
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
      delivery: fields({
        date: delivery.one("cbc:ActualDeliveryDate").as(isoDate),
        name: delivery.one("cac:DeliveryParty").one("cac:PartyName").one("cbc:Name").text(),
        address: address(delivery.one("cac:DeliveryLocation").one("cac:Address")),
      }),
      period: period(root.one("cac:InvoicePeriod")),
      payment: paid,
      allowances: list(adjustments(root, false, true)),
      charges: list(adjustments(root, true, true)),
      prepaidAmount: prepaid,
      roundingAmount: rounding,
      attachments: list(
        references.filter((r) => typeOf(r) === "916").map((r) => {
          r.enter().one("cbc:DocumentTypeCode").token()
          const file = r.one("cac:Attachment").one("cbc:EmbeddedDocumentBinaryObject")
          return fields({
            id: r.one("cbc:ID").token(),
            description: r.one("cbc:DocumentDescription").text(),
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
    specificationId: root.one("cbc:CustomizationID").token(),
    businessProcess: root.one("cbc:ProfileID").token(),
    invoice,
    totals: {
      lines: lineTotals,
      vatBreakdown,
      ...fields<Omit<StatedTotals, "lines" | "vatBreakdown">>({
        lineTotal: amount(sums.one("cbc:LineExtensionAmount")),
        allowances: amount(sums.one("cbc:AllowanceTotalAmount")),
        charges: amount(sums.one("cbc:ChargeTotalAmount")),
        net: amount(sums.one("cbc:TaxExclusiveAmount")),
        vat: isAllVat ? amount(vatTotal) : undefined,
        gross: amount(sums.one("cbc:TaxInclusiveAmount")),
        prepaid,
        rounding,
        due: amount(sums.one("cbc:PayableAmount")),
      }),
    },
  }
}
