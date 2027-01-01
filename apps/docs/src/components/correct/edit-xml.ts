// Changes single fields of an invoice in its XML and leaves every other byte as it is. So nothing gets lost that
// beleglint does not know, and a comparison of both files shows only what was meant to change.
//
// Only for XML that was already read: whether it is well-formed is not checked here.

const NAMESPACES: Readonly<Record<string, string>> = {
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  rsm: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  ram: "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
}

/** The children of the elements that get new ones, in the order of the XML Schemas. scripts/check-fix.ts compares them. */
export const childOrder: Readonly<Record<string, string>> = {
  Invoice:
    "UBLExtensions UBLVersionID CustomizationID ProfileID ProfileExecutionID ID CopyIndicator UUID IssueDate IssueTime DueDate InvoiceTypeCode Note TaxPointDate DocumentCurrencyCode TaxCurrencyCode PricingCurrencyCode PaymentCurrencyCode PaymentAlternativeCurrencyCode AccountingCostCode AccountingCost LineCountNumeric BuyerReference InvoicePeriod OrderReference BillingReference DespatchDocumentReference ReceiptDocumentReference StatementDocumentReference OriginatorDocumentReference ContractDocumentReference AdditionalDocumentReference ProjectReference Signature AccountingSupplierParty AccountingCustomerParty PayeeParty BuyerCustomerParty SellerSupplierParty TaxRepresentativeParty Delivery DeliveryTerms PaymentMeans PaymentTerms PrepaidPayment AllowanceCharge TaxExchangeRate PricingExchangeRate PaymentExchangeRate PaymentAlternativeExchangeRate TaxTotal WithholdingTaxTotal LegalMonetaryTotal InvoiceLine",
  CreditNote:
    "UBLExtensions UBLVersionID CustomizationID ProfileID ProfileExecutionID ID CopyIndicator UUID IssueDate IssueTime TaxPointDate CreditNoteTypeCode Note DocumentCurrencyCode TaxCurrencyCode PricingCurrencyCode PaymentCurrencyCode PaymentAlternativeCurrencyCode AccountingCostCode AccountingCost LineCountNumeric BuyerReference InvoicePeriod DiscrepancyResponse OrderReference BillingReference DespatchDocumentReference ReceiptDocumentReference ContractDocumentReference AdditionalDocumentReference StatementDocumentReference OriginatorDocumentReference Signature AccountingSupplierParty AccountingCustomerParty PayeeParty BuyerCustomerParty SellerSupplierParty TaxRepresentativeParty Delivery DeliveryTerms PaymentMeans PaymentTerms TaxExchangeRate PricingExchangeRate PaymentExchangeRate PaymentAlternativeExchangeRate AllowanceCharge TaxTotal LegalMonetaryTotal CreditNoteLine",
  Party: "MarkCareIndicator MarkAttentionIndicator WebsiteURI LogoReferenceID EndpointID IndustryClassificationCode PartyIdentification PartyName Language PostalAddress PhysicalLocation PartyTaxScheme PartyLegalEntity Contact Person AgentParty ServiceProviderParty PowerOfAttorney FinancialAccount",
  Contact: "ID Name Telephone Telefax ElectronicMail Note OtherCommunication",
  PaymentMeans: "ID PaymentMeansCode PaymentDueDate PaymentChannelCode InstructionID InstructionNote PaymentID CardAccount PayerFinancialAccount PayeeFinancialAccount CreditAccount PaymentMandate TradeFinancing",
  CrossIndustryInvoice: "ExchangedDocumentContext ExchangedDocument SupplyChainTradeTransaction",
  ExchangedDocumentContext: "TestIndicator BusinessProcessSpecifiedDocumentContextParameter GuidelineSpecifiedDocumentContextParameter",
  ApplicableHeaderTradeAgreement:
    "BuyerReference SellerTradeParty BuyerTradeParty SalesAgentTradeParty BuyerTaxRepresentativeTradeParty SellerTaxRepresentativeTradeParty ProductEndUserTradeParty ApplicableTradeDeliveryTerms SellerOrderReferencedDocument BuyerOrderReferencedDocument QuotationReferencedDocument ContractReferencedDocument AdditionalReferencedDocument BuyerAgentTradeParty SpecifiedProcuringProject UltimateCustomerOrderReferencedDocument",
  SellerTradeParty: "ID GlobalID Name RoleCode Description SpecifiedLegalOrganization DefinedTradeContact PostalTradeAddress URIUniversalCommunication SpecifiedTaxRegistration",
  BuyerTradeParty: "ID GlobalID Name RoleCode Description SpecifiedLegalOrganization DefinedTradeContact PostalTradeAddress URIUniversalCommunication SpecifiedTaxRegistration",
  DefinedTradeContact: "PersonName DepartmentName TypeCode TelephoneUniversalCommunication FaxUniversalCommunication EmailURIUniversalCommunication",
  SpecifiedTradeSettlementPaymentMeans: "TypeCode Information ApplicableTradeSettlementFinancialCard PayerPartyDebtorFinancialAccount PayeePartyCreditorFinancialAccount PayerSpecifiedDebtorFinancialInstitution PayeeSpecifiedCreditorFinancialInstitution",
}

interface Attribute {
  readonly name: string
  readonly value: string
  /** Of the value, without its quotes. */
  readonly start: number
  readonly end: number
}
interface Element {
  readonly name: string
  readonly local: string
  readonly namespace: string | undefined
  /** Prefixes that are declared here. "" is the default namespace. */
  readonly prefixes: ReadonlyMap<string, string>
  readonly attributes: ReadonlyArray<Attribute>
  readonly children: Element[]
  readonly parent: Element | undefined
  /** `start` and `end` with the tags, `from` and `to` without them. */
  readonly start: number
  readonly from: number
  to: number
  end: number
}

/** Why a field cannot be changed: the document has it more than once, or is written in a way this does not handle. */
export class CannotEdit extends Error {
  readonly reason: "repeated" | "encoding" | "doctype"
  constructor(reason: CannotEdit["reason"]) {
    super(reason)
    this.reason = reason
  }
}

/** An invoice may have thousands of lines, and none of their fields can be changed. */
const LINES = new Set(["InvoiceLine", "CreditNoteLine", "IncludedSupplyChainTradeLineItem"])

const unescape = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec?: string, hex?: string, name?: string) => (name ? { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()]! : String.fromCodePoint(dec ? Number(dec) : parseInt(hex!, 16))))

/** One character for each byte, so that positions in the text are positions in the file. Markup is ASCII in every encoding but UTF-16. */
const toText = (bytes: Uint8Array) => {
  const parts: string[] = []
  for (let at = 0; at < bytes.length; at += 8192) parts.push(String.fromCharCode(...bytes.subarray(at, at + 8192)))
  return parts.join("")
}
const toBytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

const scan = (text: string): Element => {
  let root: Element | undefined
  let open: Element | undefined
  let lines = 0
  const token = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>|<!DOCTYPE|<\/[^>]*>|<([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  for (let m = token.exec(text); m; m = token.exec(text)) {
    const [all, name, rest = ""] = m
    if (all === "<!DOCTYPE") throw new CannotEdit("doctype")
    if (all.startsWith("</")) {
      if (lines > 0 && --lines > 0) continue
      open!.to = m.index
      open!.end = token.lastIndex
      open = open!.parent
    }
    if (name === undefined) continue
    const isEmpty = rest.endsWith("/")
    if (lines > 0) {
      if (!isEmpty) lines++
      continue
    }
    const attributes: Attribute[] = []
    for (const a of rest.matchAll(/([^\s=/]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g)) {
      const value = a[3] ?? a[4]!
      const start = m.index + 1 + name.length + a.index + a[1]!.length + a[2]!.length + 1
      attributes.push({ name: a[1]!, value, start, end: start + value.length })
    }
    const colon = name.indexOf(":")
    const prefixes = new Map(attributes.flatMap(({ name, value }) => (name === "xmlns" ? [["", unescape(value)] as const] : name.startsWith("xmlns:") ? [[name.slice(6), unescape(value)] as const] : [])))
    const element: Element = { name, local: name.slice(colon + 1), prefixes, namespace: undefined, attributes, children: [], parent: open, start: m.index, from: token.lastIndex, to: token.lastIndex, end: token.lastIndex }
    const placed = { ...element, namespace: inScope(element).get(name.slice(0, Math.max(colon, 0))) }
    if (open) open.children.push(placed)
    else root = placed
    if (isEmpty) continue
    open = placed
    if (LINES.has(placed.local)) lines = 1
  }
  return root!
}

const inScope = (element: Element | undefined): Map<string, string> => (element ? new Map([...inScope(element.parent), ...element.prefixes]) : new Map())

/** A step of a path, such as "cbc:ID". */
const named = (step: string) => ({ namespace: NAMESPACES[step.slice(0, 3)]!, local: step.slice(4) })

const childrenOf = (element: Element, step: string) => {
  const { namespace, local } = named(step)
  return element.children.filter((c) => c.local === local && c.namespace === namespace)
}

/** The element at the end of the path, or the last one on the way that exists and the steps that are missing. */
const walk = (root: Element, path: string) => {
  const steps = path.split("/")
  let at = root
  while (steps.length) {
    const [found, other] = childrenOf(at, steps[0]!)
    if (other) throw new CannotEdit("repeated")
    if (!found) break
    at = found
    steps.shift()
  }
  return { at, missing: steps }
}

export interface Value {
  readonly value: string
  /** The attribute `schemeID`. */
  readonly scheme?: string
}

/** Scanned once, although every field is looked up in it. */
const scanned = new WeakMap<Uint8Array, ReturnType<typeof scanFile>>()
const start = (bytes: Uint8Array) => {
  const found = scanned.get(bytes) ?? scanFile(bytes)
  scanned.set(bytes, found)
  return found
}
const scanFile = (bytes: Uint8Array) => {
  if (bytes[0]! >= 0xfe || bytes[0] === 0 || bytes[1] === 0) throw new CannotEdit("encoding")
  const text = toText(bytes)
  const encoding = /^(?:\xef\xbb\xbf)?<\?xml\s[^>]*\sencoding\s*=\s*["']([^"']+)["']/.exec(text)?.[1] ?? "utf-8"
  return { text, root: scan(text), encoding: text.startsWith("\xef\xbb\xbf") ? "utf-8" : encoding }
}

/** What a field holds; undefined if the document does not have it. */
export const readField = (bytes: Uint8Array, path: string): Value | undefined => {
  const { text, root, encoding } = start(bytes)
  const { at, missing } = walk(root, path)
  if (missing.length) return undefined
  const content = text.slice(at.from, at.to).replace(/<!--[^]*?-->|<\?[^]*?\?>/g, "")
  const decode = (s: string) => new TextDecoder(encoding).decode(toBytes(s))
  const scheme = at.attributes.find(({ name }) => name === "schemeID")?.value
  // References stand for characters, not for bytes, so the text is decoded first.
  const value = content.split(/(<!\[CDATA\[[^]*?\]\]>)/).map((part) => (part.startsWith("<![CDATA[") ? decode(part.slice(9, -3)) : unescape(decode(part)))).join("").trim()
  return { value, ...(scheme === undefined ? {} : { scheme: unescape(decode(scheme)) }) }
}

/** Whether the document has this element. */
export const hasElement = (bytes: Uint8Array, path: string) => walk(start(bytes).root, path).missing.length === 0

/** The same document with another value in one field. A missing field is added where the XML Schema wants it. */
export const writeField = (bytes: Uint8Array, path: string, { value, scheme }: Value): Uint8Array<ArrayBuffer> => {
  const { text, root, encoding } = start(bytes)
  const isUtf8 = /^utf-?8$/i.test(encoding)
  const escaped = (s: string) => {
    const safe = s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
    // Other encodings may lack a character; a reference works in all of them.
    return isUtf8 ? toText(new TextEncoder().encode(safe)) : safe.replace(/[^\x00-\x7f]/gu, (c) => `&#${c.codePointAt(0)};`)
  }
  const replaced = (from: number, to: number, by: string) => toBytes(text.slice(0, from) + by + text.slice(to))
  const { at, missing } = walk(root, path)

  if (!missing.length) {
    const attribute = at.attributes.find(({ name }) => name === "schemeID")
    const tag = text.slice(at.start, at.from)
    const changed =
      scheme === undefined
        ? tag
        : attribute
          ? tag.slice(0, attribute.start - at.start) + escaped(scheme) + tag.slice(attribute.end - at.start)
          : `<${at.name} schemeID="${escaped(scheme)}"${tag.slice(1 + at.name.length)}`
    // <a/> has no closing tag.
    return at.end === at.from ? replaced(at.start, at.end, `${changed.replace(/\s*\/>$/, ">")}${escaped(value)}</${at.name}>`) : replaced(at.start, at.to, changed + escaped(value))
  }

  const scope = inScope(at)
  const added = missing.reduceRight((content, step, i) => {
    const { namespace, local } = named(step)
    const prefix = [...scope].find(([, uri]) => uri === namespace)?.[0]
    const name = prefix === undefined ? step : prefix ? `${prefix}:${local}` : local
    return `<${name}${prefix === undefined ? ` xmlns:${step.slice(0, 3)}="${namespace}"` : ""}${i === missing.length - 1 && scheme !== undefined ? ` schemeID="${escaped(scheme)}"` : ""}>${content}</${name}>`
  }, escaped(value))
  const order = childOrder[at.local]?.split(" ") ?? []
  const place = order.indexOf(named(missing[0]!).local)
  const before = at.children.findLast((c) => order.indexOf(c.local) >= 0 && order.indexOf(c.local) < place)
  const indent = (element: Element) => /\s*$/.exec(text.slice(at.from, element.start))![0]
  if (before) return replaced(before.end, before.end, indent(before) + added)
  const [first] = at.children
  if (first) return replaced(first.start, first.start, added + indent(first))
  return at.end === at.from ? replaced(at.start, at.end, `${text.slice(at.start, at.end).replace(/\s*\/>$/, ">")}${added}</${at.name}>`) : replaced(at.to, at.to, added)
}
