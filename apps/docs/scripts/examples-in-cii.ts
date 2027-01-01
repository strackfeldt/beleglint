// The examples of the rules that UBL and CII share, in CII. rule-examples.ts has them in UBL; this writes the same invoice
// with the same mistake. It copies every value as it is and calculates nothing, because createInvoice would refuse the
// mistakes. check-examples.ts lets the official rules confirm each result.
import { type Node, parse } from "./example-checks.ts"
import type { Rule } from "./generate-rules.ts"
import { type Edit, type Example, examples, examplesForCii, find, type Lines, syntaxOf } from "./rule-examples.ts"

/** An element of the invoice in CII. `from` is the element of the UBL invoice that it stands for. */
interface Element { name: string; attributes: string; text?: string; children: ReadonlyArray<Element>; from?: Node | undefined }
type Child = Element | undefined | ReadonlyArray<Child>

const flat = (children: ReadonlyArray<Child>): Element[] => children.flatMap((c) => (c === undefined ? [] : Array.isArray(c) ? flat(c as ReadonlyArray<Child>) : [c as Element]))
/** There if the UBL invoice has the element `from`, even without content. */
const group = (name: string, from: Node | undefined, ...children: Child[]): Element | undefined => from && { name, attributes: "", children: flat(children), from }
/** There if it has content. */
const wrap = (name: string, ...children: Child[]): Element | undefined => {
  const all = flat(children)
  return all.length ? { name, attributes: "", children: all } : undefined
}
const fixed = (name: string, text: string): Element => ({ name, attributes: "", text, children: [] })
/** The value of an element. `attributes` are those it keeps. */
const leaf = (name: string, from: Node | undefined, attributes: ReadonlyArray<string> = [], text = from?.text ?? ""): Element | undefined =>
  from && { name, text, children: [], from, attributes: attributes.flatMap((a) => new RegExp(` ${a}="[^"]*"`).exec(from.attributes)?.[0] ?? []).join("") }

const all = (node: Node | undefined, path: string): Node[] => path.split("/").reduce<Node[]>((nodes, name) => nodes.flatMap((n) => n.children.filter((c) => c.name === name)), node ? [node] : [])
const one = (node: Node | undefined, path: string) => all(node, path)[0]
const has = (node: Node, attribute: string) => node.attributes.includes(` ${attribute}=`)

const date = (name: string, from: Node | undefined, type = "udt:DateTimeString") => {
  const value = leaf(type, from, [], from?.text.replace(/^(\d{4})-(\d\d)-(\d\d)/, "$1$2$3"))
  return wrap(name, value && { ...value, attributes: ' format="102"' })
}
const period = (from: Node | undefined) => group("ram:BillingSpecifiedPeriod", from, date("ram:StartDateTime", one(from, "cbc:StartDate")), date("ram:EndDateTime", one(from, "cbc:EndDate")))
const ids = (list: ReadonlyArray<Node>) => [...list.filter((id) => !has(id, "schemeID")).map((id) => leaf("ram:ID", id)), ...list.filter((id) => has(id, "schemeID")).map((id) => leaf("ram:GlobalID", id, ["schemeID"]))]
const address = (from: Node | undefined) =>
  group("ram:PostalTradeAddress", from, leaf("ram:PostcodeCode", one(from, "cbc:PostalZone")), leaf("ram:LineOne", one(from, "cbc:StreetName")), leaf("ram:CityName", one(from, "cbc:CityName")), leaf("ram:CountryID", one(from, "cac:Country/cbc:IdentificationCode")))
const registration = (party: Node | undefined) =>
  all(party, "cac:PartyTaxScheme").map((from) => {
    const id = leaf("ram:ID", one(from, "cbc:CompanyID"))
    return group("ram:SpecifiedTaxRegistration", from, id && { ...id, attributes: ` schemeID="${one(from, "cac:TaxScheme/cbc:ID")?.text === "VAT" ? "VA" : "FC"}"` })
  })
const party = (name: string, from: Node | undefined) => {
  const contact = one(from, "cac:Contact")
  return group(
    name,
    from,
    ids(all(from, "cac:PartyIdentification/cbc:ID").filter((id) => !id.attributes.includes('"SEPA"'))),
    leaf("ram:Name", one(from, "cac:PartyLegalEntity/cbc:RegistrationName")),
    wrap("ram:SpecifiedLegalOrganization", leaf("ram:ID", one(from, "cac:PartyLegalEntity/cbc:CompanyID"), ["schemeID"])),
    group("ram:DefinedTradeContact", contact, leaf("ram:PersonName", one(contact, "cbc:Name")), wrap("ram:TelephoneUniversalCommunication", leaf("ram:CompleteNumber", one(contact, "cbc:Telephone"))), wrap("ram:EmailURIUniversalCommunication", leaf("ram:URIID", one(contact, "cbc:ElectronicMail")))),
    address(one(from, "cac:PostalAddress")),
    wrap("ram:URIUniversalCommunication", leaf("ram:URIID", one(from, "cbc:EndpointID"), ["schemeID"])),
    registration(from),
  )
}
const category = (name: string, from: Node | undefined) => group(name, from, leaf("ram:TypeCode", one(from, "cac:TaxScheme/cbc:ID")), leaf("ram:CategoryCode", one(from, "cbc:ID")), leaf("ram:RateApplicablePercent", one(from, "cbc:Percent")))
const adjustment = (from: Node) =>
  group(
    "ram:SpecifiedTradeAllowanceCharge",
    from,
    wrap("ram:ChargeIndicator", leaf("udt:Indicator", one(from, "cbc:ChargeIndicator"))),
    leaf("ram:CalculationPercent", one(from, "cbc:MultiplierFactorNumeric")),
    leaf("ram:BasisAmount", one(from, "cbc:BaseAmount")),
    leaf("ram:ActualAmount", one(from, "cbc:Amount")),
    leaf("ram:ReasonCode", one(from, "cbc:AllowanceChargeReasonCode")),
    leaf("ram:Reason", one(from, "cbc:AllowanceChargeReason")),
    category("ram:CategoryTradeTax", one(from, "cac:TaxCategory")),
  )
const reference = (name: string, from: Node | undefined, ...more: Child[]) => group(name, from, leaf("ram:IssuerAssignedID", one(from, "cbc:ID")), ...more)
/** Code 130 is for an object that the invoice is about, 916 for a supporting document. */
const document = (from: Node) => {
  const type = one(from, "cbc:DocumentTypeCode")
  const id = one(from, "cbc:ID")
  const file = one(from, "cac:Attachment/cbc:EmbeddedDocumentBinaryObject")
  const scheme = id && /schemeID="([^"]*)"/.exec(id.attributes)?.[1]
  return reference("ram:AdditionalReferencedDocument", from, leaf("ram:URIID", one(from, "cac:Attachment/cac:ExternalReference/cbc:URI")), one(from, "cac:Attachment") ? fixed("ram:TypeCode", "916") : leaf("ram:TypeCode", type), leaf("ram:AttachmentBinaryObject", file, ["mimeCode", "filename"]), scheme === undefined ? undefined : leaf("ram:ReferenceTypeCode", id, [], scheme))
}

const line = (from: Node) => {
  const item = one(from, "cac:Item")
  const price = one(from, "cac:Price")
  const discount = one(price, "cac:AllowanceCharge")
  const quantity = leaf("ram:BasisQuantity", one(price, "cbc:BaseQuantity"), ["unitCode"])
  return group(
    "ram:IncludedSupplyChainTradeLineItem",
    from,
    { name: "ram:AssociatedDocumentLineDocument", attributes: "", children: flat([leaf("ram:LineID", one(from, "cbc:ID"))]) },
    group(
      "ram:SpecifiedTradeProduct",
      item,
      leaf("ram:GlobalID", one(item, "cac:StandardItemIdentification/cbc:ID"), ["schemeID"]),
      leaf("ram:Name", one(item, "cbc:Name")),
      all(item, "cac:AdditionalItemProperty").map((p) => group("ram:ApplicableProductCharacteristic", p, leaf("ram:Description", one(p, "cbc:Name")), leaf("ram:Value", one(p, "cbc:Value")))),
      all(item, "cac:CommodityClassification").map((c) => group("ram:DesignatedProductClassification", c, leaf("ram:ClassCode", one(c, "cbc:ItemClassificationCode"), ["listID"]))),
      wrap("ram:OriginTradeCountry", leaf("ram:ID", one(item, "cac:OriginCountry/cbc:IdentificationCode"))),
    ),
    group(
      "ram:SpecifiedLineTradeAgreement",
      price,
      group("ram:GrossPriceProductTradePrice", discount, leaf("ram:ChargeAmount", one(discount, "cbc:BaseAmount")), quantity, wrap("ram:AppliedTradeAllowanceCharge", wrap("ram:ChargeIndicator", leaf("udt:Indicator", one(discount, "cbc:ChargeIndicator"))), leaf("ram:ActualAmount", one(discount, "cbc:Amount")))),
      group("ram:NetPriceProductTradePrice", price, leaf("ram:ChargeAmount", one(price, "cbc:PriceAmount")), quantity),
    ),
    { name: "ram:SpecifiedLineTradeDelivery", attributes: "", children: flat([leaf("ram:BilledQuantity", one(from, "cbc:InvoicedQuantity"), ["unitCode"])]) },
    {
      name: "ram:SpecifiedLineTradeSettlement",
      attributes: "",
      children: flat([
        category("ram:ApplicableTradeTax", one(item, "cac:ClassifiedTaxCategory")),
        period(one(from, "cac:InvoicePeriod")),
        all(from, "cac:AllowanceCharge").map(adjustment),
        wrap("ram:SpecifiedTradeSettlementLineMonetarySummation", leaf("ram:LineTotalAmount", one(from, "cbc:LineExtensionAmount"))),
        all(from, "cac:DocumentReference").map(document),
      ]),
    },
  )
}

const invoice = (ubl: Node): Element => {
  const value = (path: string) => one(ubl, path)
  const seller = value("cac:AccountingSupplierParty/cac:Party")
  const payee = value("cac:PayeeParty")
  const representative = value("cac:TaxRepresentativeParty")
  const place = value("cac:Delivery/cac:DeliveryLocation")
  const means = value("cac:PaymentMeans")
  const totals = value("cac:LegalMonetaryTotal")
  const note = value("cbc:Note")
  const [, subject, content] = /^#([A-Z]{3})#(.*)$/.exec(note?.text ?? "") ?? []
  const documents = all(ubl, "cac:AdditionalDocumentReference")
  const groups = all(ubl, "cac:TaxTotal/cac:TaxSubtotal")
  return {
    name: "rsm:CrossIndustryInvoice",
    attributes: ' xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"',
    children: flat([
      { name: "rsm:ExchangedDocumentContext", attributes: "", children: flat([wrap("ram:BusinessProcessSpecifiedDocumentContextParameter", leaf("ram:ID", value("cbc:ProfileID"))), wrap("ram:GuidelineSpecifiedDocumentContextParameter", leaf("ram:ID", value("cbc:CustomizationID")))]) },
      wrap(
        "rsm:ExchangedDocument",
        leaf("ram:ID", value("cbc:ID")),
        leaf("ram:TypeCode", value("cbc:InvoiceTypeCode")),
        date("ram:IssueDateTime", value("cbc:IssueDate")),
        group("ram:IncludedNote", note, leaf("ram:Content", note, [], content), subject === undefined ? undefined : leaf("ram:SubjectCode", note, [], subject)),
      ),
      wrap(
        "rsm:SupplyChainTradeTransaction",
        all(ubl, "cac:InvoiceLine").map(line),
        wrap(
          "ram:ApplicableHeaderTradeAgreement",
          leaf("ram:BuyerReference", value("cbc:BuyerReference")),
          party("ram:SellerTradeParty", seller),
          party("ram:BuyerTradeParty", value("cac:AccountingCustomerParty/cac:Party")),
          group("ram:SellerTaxRepresentativeTradeParty", representative, leaf("ram:Name", one(representative, "cac:PartyName/cbc:Name")), address(one(representative, "cac:PostalAddress")), registration(representative)),
          reference("ram:ContractReferencedDocument", value("cac:ContractDocumentReference")),
          documents.map(document),
          reference("ram:AdditionalReferencedDocument", value("cac:OriginatorDocumentReference"), fixed("ram:TypeCode", "50")),
        ),
        {
          name: "ram:ApplicableHeaderTradeDelivery",
          attributes: "",
          children: flat([
            group("ram:ShipToTradeParty", place, ids(all(place, "cbc:ID")), address(one(place, "cac:Address"))),
            wrap("ram:ActualDeliverySupplyChainEvent", date("ram:OccurrenceDateTime", value("cac:Delivery/cbc:ActualDeliveryDate"))),
          ]),
        },
        wrap(
          "ram:ApplicableHeaderTradeSettlement",
          leaf("ram:CreditorReferenceID", all(seller, "cac:PartyIdentification/cbc:ID").find((id) => id.attributes.includes('"SEPA"'))),
          leaf("ram:TaxCurrencyCode", value("cbc:TaxCurrencyCode")),
          leaf("ram:InvoiceCurrencyCode", value("cbc:DocumentCurrencyCode")),
          group("ram:PayeeTradeParty", payee, leaf("ram:Name", one(payee, "cac:PartyName/cbc:Name"))),
          group(
            "ram:SpecifiedTradeSettlementPaymentMeans",
            means,
            leaf("ram:TypeCode", one(means, "cbc:PaymentMeansCode")),
            group("ram:ApplicableTradeSettlementFinancialCard", one(means, "cac:CardAccount"), leaf("ram:ID", one(means, "cac:CardAccount/cbc:PrimaryAccountNumberID"))),
            group("ram:PayerPartyDebtorFinancialAccount", one(means, "cac:PaymentMandate/cac:PayerFinancialAccount"), leaf("ram:IBANID", one(means, "cac:PaymentMandate/cac:PayerFinancialAccount/cbc:ID"))),
            group("ram:PayeePartyCreditorFinancialAccount", one(means, "cac:PayeeFinancialAccount"), leaf("ram:IBANID", one(means, "cac:PayeeFinancialAccount/cbc:ID"))),
          ),
          groups.map((from, i) => {
            const vat = one(from, "cac:TaxCategory")
            return group(
              "ram:ApplicableTradeTax",
              from,
              leaf("ram:CalculatedAmount", one(from, "cbc:TaxAmount")),
              leaf("ram:TypeCode", one(vat, "cac:TaxScheme/cbc:ID")),
              leaf("ram:ExemptionReason", one(vat, "cbc:TaxExemptionReason")),
              leaf("ram:BasisAmount", one(from, "cbc:TaxableAmount")),
              leaf("ram:CategoryCode", one(vat, "cbc:ID")),
              leaf("ram:ExemptionReasonCode", one(vat, "cbc:TaxExemptionReasonCode")),
              i === 0 ? leaf("ram:DueDateTypeCode", value("cac:InvoicePeriod/cbc:DescriptionCode")) : undefined,
              leaf("ram:RateApplicablePercent", one(vat, "cbc:Percent")),
            )
          }),
          period(value("cac:InvoicePeriod")),
          all(ubl, "cac:AllowanceCharge").map(adjustment),
          wrap("ram:SpecifiedTradePaymentTerms", leaf("ram:Description", value("cac:PaymentTerms/cbc:Note")), date("ram:DueDateDateTime", value("cbc:DueDate")), leaf("ram:DirectDebitMandateID", one(means, "cac:PaymentMandate/cbc:ID"))),
          group(
            "ram:SpecifiedTradeSettlementHeaderMonetarySummation",
            totals,
            leaf("ram:LineTotalAmount", one(totals, "cbc:LineExtensionAmount")),
            leaf("ram:ChargeTotalAmount", one(totals, "cbc:ChargeTotalAmount")),
            leaf("ram:AllowanceTotalAmount", one(totals, "cbc:AllowanceTotalAmount")),
            leaf("ram:TaxBasisTotalAmount", one(totals, "cbc:TaxExclusiveAmount")),
            all(ubl, "cac:TaxTotal/cbc:TaxAmount").map((amount) => leaf("ram:TaxTotalAmount", amount, ["currencyID"])),
            leaf("ram:RoundingAmount", one(totals, "cbc:PayableRoundingAmount")),
            leaf("ram:GrandTotalAmount", one(totals, "cbc:TaxInclusiveAmount")),
            leaf("ram:TotalPrepaidAmount", one(totals, "cbc:PrepaidAmount")),
            leaf("ram:DuePayableAmount", one(totals, "cbc:PayableAmount")),
          ),
          all(ubl, "cac:BillingReference/cac:InvoiceDocumentReference").map((from) => reference("ram:InvoiceReferencedDocument", from, date("ram:FormattedIssueDateTime", one(from, "cbc:IssueDate"), "qdt:DateTimeString"))),
        ),
      ),
    ]),
  }
}

const write = ({ name, attributes, text, children }: Element, indent = ""): string[] =>
  children.length || text === undefined ? [`${indent}<${name}${attributes}>`, ...children.flatMap((c) => write(c, `${indent}  `)), `${indent}</${name}>`] : [`${indent}<${name}${attributes}>${text}</${name}>`]
const equal = (a: Element, b: Element) => write(a).join("\n") === write(b).join("\n")

/** The changes from one invoice to the other, each of whole elements. `line` is where the first of them starts. */
const changes = (before: Element, after: Element, at: number, indent: string): Edit[] => {
  if (equal(before, after)) return []
  if (before.name !== after.name || before.attributes !== after.attributes || before.text !== undefined || after.text !== undefined)
    return [replace(at, write(before, indent).length, write(after, indent))]
  const [a, b] = [before.children, after.children]
  let start = 0
  while (start < a.length && start < b.length && equal(a[start]!, b[start]!)) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && equal(a.at(-1 - end)!, b.at(-1 - end)!)) end++
  const inner = `${indent}  `
  const size = (list: ReadonlyArray<Element>) => list.reduce((sum, e) => sum + write(e).length, 0)
  let line = at + 1 + size(a.slice(0, start))
  const [old, now] = [a.slice(start, a.length - end), b.slice(start, b.length - end)]
  if (!now.length) return old.map((e) => replace(line, write(e).length, []))
  if (old.length !== now.length || old.some((e, i) => e.name !== now[i]!.name)) return [replace(line, size(old), now.flatMap((e) => write(e, inner)))]
  // The lines of the changes before are already the new ones.
  return old.flatMap((e, i) => {
    const edits = changes(e, now[i]!, line, inner)
    line += size([now[i]!])
    return edits
  })
}
const replace = (at: number, removed: number, added: Lines): Edit => (lines) => ({ lines: [...lines.slice(0, at), ...added, ...lines.slice(at + removed)], at, removed, added: added.length })

/** The path of every element that stands for one between two lines of the UBL invoice. */
const standingFor = (root: Element, from: number, to: number): string[] => {
  const paths = (element: Element, path: string): string[] =>
    element.children.flatMap((c, i) => {
      const n = element.children.slice(0, i + 1).filter((x) => x.name === c.name).length
      const own = `${path}${c.name}[${n}]`
      return c.from && c.from.line >= from && c.from.line < to ? [own] : paths(c, `${own}/`)
    })
  return paths(root, "")
}

const inCii = ({ invoice: ubl, edits, ruleSet, compared }: Example): Example => {
  const before = invoice(parse(ubl))
  const after = invoice(parse(edits.reduce((lines, edit) => edit(lines).lines, ubl)))
  return {
    invoice: ['<?xml version="1.0" encoding="UTF-8"?>', ...write(before)],
    edits: changes(before, after, 1, ""),
    ...(ruleSet ? { ruleSet: ruleSet.replace(/ubl-invoice/, "cii") } : {}),
    ...(compared ? { compared: compared.flatMap((path) => { const { at, to } = find(ubl, path); return standingFor(before, at, to) }) } : {}),
  }
}

/** The examples of a rule, in each syntax that has it. */
export const examplesOf = ({ id, implementations }: Rule): Example[] => {
  const example = examples[id]
  if (!example) return []
  if (syntaxOf(example) === "CII" || !implementations.some((i) => i.syntaxes.includes("cii"))) return [example]
  const other = id in examplesForCii ? examplesForCii[id] : example
  return other ? [example, syntaxOf(other) === "CII" ? other : inCii(other)] : [example]
}
