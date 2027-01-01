// The examples of the rule pages: an invoice that follows the rules, and for each rule one mistake in it. The pages
// show the part around the mistake, wrong and right. scripts/generate-rules.ts writes these excerpts, and
// scripts/check-examples.ts lets the validator confirm that each mistake is reported by its rule and by nothing in
// the invoice without it, so the examples stay true when the rules change.
import { readFileSync } from "node:fs"
import { join } from "node:path"

/** An invoice as lines: one element per line, or `<a>`, its children, `</a>`. */
export type Lines = ReadonlyArray<string>
/** One change. It says which lines it is about, for the excerpt. */
export type Edit = (lines: Lines) => { lines: Lines; at: number; removed: number; added: number }

const file = (name: string): Lines => readFileSync(join(import.meta.dirname, "examples", name), "utf8").trimEnd().split("\n")
const depth = (line: string) => line.length - line.trimStart().length
/** The first line after an element. */
const end = (lines: Lines, at: number) => {
  if (!new RegExp(`^\\s*<${/<([\w:]+)/.exec(lines[at]!)![1]}[^>]*>$`).test(lines[at]!)) return at + 1
  let i = at + 1
  while (depth(lines[i]!) > depth(lines[at]!)) i++
  return i + 1
}
/** The line of the element at a path from the root, such as `cac:InvoiceLine[2]/cbc:ID`. */
export const find = (lines: Lines, path: string) => {
  let from = lines.findIndex((l) => /^<(Invoice|CreditNote|rsm:CrossIndustryInvoice)\b/.test(l))
  let to = lines.length
  for (const step of path.split("/")) {
    const [, name, n] = /^([\w:]+)(?:\[(\d+)\])?$/.exec(step)!
    let left = Number(n ?? 1)
    let at = from + 1
    for (; at < to; at = end(lines, at)) if (new RegExp(`^\\s*<${name}[\\s>/]`).test(lines[at]!) && --left === 0) break
    if (at >= to) throw new Error(`no ${path}`)
    ;[from, to] = [at, end(lines, at)]
  }
  return { at: from, to }
}
const replace = (path: string, change: (old: Lines, indent: string) => Lines): Edit => (lines) => {
  const { at, to } = find(lines, path)
  const old = lines.slice(at, to)
  const added = change(old, " ".repeat(depth(old[0]!)))
  return { lines: [...lines.slice(0, at), ...added, ...lines.slice(to)], at, removed: old.length, added: added.length }
}
const block = (xml: string, indent: string) => xml.split("\n").map((l) => indent + l)

export const remove = (path: string) => replace(path, () => [])
/** Another text in an element without children. */
export const text = (path: string, value: string) => replace(path, ([line]) => [line!.replace(/>[^<]*</, () => `>${value}<`)])
/** Another value of an attribute, or none. */
export const attribute = (path: string, name: string, value?: string) =>
  replace(path, ([line, ...rest]) => [line!.includes(` ${name}=`) ? line!.replace(new RegExp(` ${name}="[^"]*"`), value === undefined ? "" : ` ${name}="${value}"`) : line!.replace(/(<[\w:]+)/, `$1 ${name}="${value}"`), ...rest])
export const insertAfter = (path: string, xml: string) => replace(path, (old, indent) => [...old, ...block(xml, indent)])
export const swap = (path: string, xml: string) => replace(path, (_, indent) => block(xml, indent))

export const apply = (lines: Lines, edits: ReadonlyArray<Edit>) => edits.reduce((l, edit) => edit(l).lines, lines)

/** The lines of the parent of a line, or undefined below the root, where the parent is the whole invoice. */
const parentOf = (lines: Lines, at: number, indent: number) => {
  let from = at - 1
  while (from > 0 && depth(lines[from]!) >= indent) from--
  return depth(lines[from]!) > 0 ? { from, to: end(lines, from) } : undefined
}
/** An element on one line: `<cac:Party>…</cac:Party>`. */
const collapsed = (lines: Lines, from: number, to: number) => (to - from === 1 ? lines[from]! : `${lines[from]}…${lines[to - 1]!.trim()}`)
/** Of a long element, only the children are shown, not what is in them. */
const outline = (lines: Lines) => {
  if (lines.length <= 24) return [...lines]
  const shown = [lines[0]!]
  for (let i = 1; i < lines.length - 1; i = end(lines, i)) shown.push(collapsed(lines, i, end(lines, i)))
  return [...shown, lines.at(-1)!]
}
/** The lines around a change: the whole parent, or the elements before and after it. */
const excerpt = (lines: Lines, at: number, count: number, indent: number, whole: boolean) => {
  const parent = whole ? parentOf(lines, at, indent)! : undefined
  const shown = parent ? lines.slice(parent.from, parent.to) : outline(lines.slice(at, at + count))
  if (!parent) {
    if (depth(lines[at - 1]!) === indent) {
      let from = at - 1
      if (/^\s*<\//.test(lines[from]!)) do from--; while (depth(lines[from]!) > indent)
      shown.unshift(collapsed(lines, from, at))
    }
    const next = at + count
    if (next < lines.length && depth(lines[next]!) === indent) shown.push(collapsed(lines, next, end(lines, next)))
  }
  const least = Math.min(...shown.map(depth))
  return shown.map((l) => l.slice(least)).join("\n")
}

/** Only the elements at some places, in the smallest element around them all. What is left out becomes `…`. */
const focused = (lines: Lines, spans: ReadonlyArray<{ at: number; to: number }>) => {
  const first = Math.min(...spans.map((s) => s.at))
  const last = Math.max(...spans.map((s) => s.to))
  let around = parentOf(lines, first, depth(lines[first]!))
  while (around && around.to < last) around = parentOf(lines, around.from, depth(lines[around.from]!))
  const show = (from: number, to: number): string[] => {
    const shown: string[] = []
    for (let i = from; i < to; i = end(lines, i)) {
      const next = end(lines, i)
      if (spans.some((s) => s.at <= i && next <= s.to)) shown.push(...lines.slice(i, next))
      else if (spans.some((s) => i < s.at && s.at < next)) shown.push(lines[i]!, ...show(i + 1, next - 1), lines[next - 1]!)
      else if (shown.at(-1)?.trim() !== "…") shown.push(`${" ".repeat(depth(lines[i]!))}…`)
    }
    return shown
  }
  let shown: string[]
  if (around) shown = show(around.from, around.to)
  else {
    const root = lines.findIndex((l) => /^<(Invoice|CreditNote|rsm:CrossIndustryInvoice)\b/.test(l))
    shown = show(root + 1, end(lines, root) - 1)
    if (shown[0]!.trim() === "…") shown.shift()
    if (shown.at(-1)!.trim() === "…") shown.pop()
  }
  const least = Math.min(...shown.map(depth))
  return shown.map((l) => l.slice(least)).join("\n")
}

// ---- Invoices ----

export const ubl = file("ubl.xml")
const variant = (...edits: Edit[]) => apply(ubl, edits)
const XRECHNUNG = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0"
const EXTENSION = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0"
const CVD = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0#compliant#urn:xeinkauf.de:kosit:xrechnung:cvd_0.9"
const category = (code: string, percent?: string, reason?: string) => (tag: string) =>
  [`<cac:${tag}>`, `  <cbc:ID>${code}</cbc:ID>`, ...(percent ? [`  <cbc:Percent>${percent}</cbc:Percent>`] : []), ...(reason && tag === "TaxCategory" ? [`  <cbc:TaxExemptionReason>${reason}</cbc:TaxExemptionReason>`] : []), "  <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>", `</cac:${tag}>`].join("\n")

const mandate = `<cac:PaymentMandate>
  <cbc:ID>MANDAT-2026-1</cbc:ID>
  <cac:PayerFinancialAccount>
    <cbc:ID>DE75512108001245126199</cbc:ID>
  </cac:PayerFinancialAccount>
</cac:PaymentMandate>`
const card = `<cac:CardAccount>
  <cbc:PrimaryAccountNumberID>123456</cbc:PrimaryAccountNumberID>
  <cbc:NetworkID>VISA</cbc:NetworkID>
</cac:CardAccount>`
const directDebit = variant(
  text("cac:PaymentMeans/cbc:PaymentMeansCode", "59"),
  swap("cac:PaymentMeans/cac:PayeeFinancialAccount", mandate),
  insertAfter("cac:AccountingSupplierParty/cac:Party/cac:PartyIdentification", `<cac:PartyIdentification>\n  <cbc:ID schemeID="SEPA">DE98ZZZ09999999999</cbc:ID>\n</cac:PartyIdentification>`),
)
const cardPayment = variant(text("cac:PaymentMeans/cbc:PaymentMeansCode", "48"), swap("cac:PaymentMeans/cac:PayeeFinancialAccount", card))
const skonto = variant(swap("cac:PaymentTerms/cbc:Note", "<cbc:Note>#SKONTO#TAGE=7#PROZENT=2.00#&#10;</cbc:Note>"))
const twoCurrencies = variant(insertAfter("cbc:DocumentCurrencyCode", "<cbc:TaxCurrencyCode>CHF</cbc:TaxCurrencyCode>"), insertAfter("cac:TaxTotal", `<cac:TaxTotal>\n  <cbc:TaxAmount currencyID="CHF">180.00</cbc:TaxAmount>\n</cac:TaxTotal>`))
const extension = variant(
  text("cbc:CustomizationID", EXTENSION),
  insertAfter("cac:PaymentTerms", `<cac:PrepaidPayment>
  <cbc:ID>90</cbc:ID>
  <cbc:PaidAmount currencyID="EUR">30.00</cbc:PaidAmount>
  <cbc:InstructionID>Parkgebühren</cbc:InstructionID>
</cac:PrepaidPayment>`),
  text("cac:LegalMonetaryTotal/cbc:PayableAmount", "1030.00"),
  insertAfter("cac:InvoiceLine[2]/cac:Price", `<cac:SubInvoiceLine>
  <cbc:ID>2.1</cbc:ID>
  <cbc:InvoicedQuantity unitCode="C62">4</cbc:InvoicedQuantity>
  <cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>
  <cac:Item>
    <cbc:Name>Fachbuch, gebunden</cbc:Name>
    <cac:ClassifiedTaxCategory>
      <cbc:ID>S</cbc:ID>
      <cbc:Percent>7</cbc:Percent>
      <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
    </cac:ClassifiedTaxCategory>
  </cac:Item>
  <cac:Price>
    <cbc:PriceAmount currencyID="EUR">25.00</cbc:PriceAmount>
  </cac:Price>
</cac:SubInvoiceLine>`),
)
/** An invoice with the ID of the extension, which needs nothing else from it. */
const inExtension = (...edits: Edit[]): Example => inInvoice(variant(text("cbc:CustomizationID", EXTENSION)), ...edits)
const vehicle = "cac:InvoiceLine/cac:Item"
const cvd = variant(
  text("cbc:CustomizationID", CVD),
  swap(`${vehicle}/cac:CommodityClassification`, `<cac:CommodityClassification>\n  <cbc:ItemClassificationCode listID="CVD">M1</cbc:ItemClassificationCode>\n</cac:CommodityClassification>`),
  swap(`${vehicle}/cac:AdditionalItemProperty`, `<cac:AdditionalItemProperty>\n  <cbc:Name>cva</cbc:Name>\n  <cbc:Value>zero-emission</cbc:Value>\n</cac:AdditionalItemProperty>`),
)

/** Outside XRechnung, an invoice in CII may contain only one file. */
const oneFile = remove("cac:AdditionalDocumentReference[2]")

/** An invoice whose lines, allowance and charge all have one VAT category. */
export const seller = "cac:AccountingSupplierParty/cac:Party"
export const buyer = "cac:AccountingCustomerParty/cac:Party"
/** Electronic addresses for Peppol, which allows no email address. XRechnung allows them, too. */
export const peppolAddresses = [
  swap(`${seller}/cbc:EndpointID`, '<cbc:EndpointID schemeID="0088">4000001123452</cbc:EndpointID>'),
  swap(`${buyer}/cbc:EndpointID`, '<cbc:EndpointID schemeID="0204">04011000-12345-34</cbc:EndpointID>'),
]
export const onlyCategory = (code: string, percent?: string, reason?: string) => {
  const of = category(code, percent, reason)
  const plain = category(code, percent)
  const tax = ((1070 * Number(percent ?? 0)) / 100).toFixed(2)
  const total = (1070 + Number(tax)).toFixed(2)
  const lines = variant(
    swap("cac:AllowanceCharge[1]/cac:TaxCategory", plain("TaxCategory")),
    swap("cac:AllowanceCharge[2]/cac:TaxCategory", plain("TaxCategory")),
    swap("cac:InvoiceLine[1]/cac:Item/cac:ClassifiedTaxCategory", plain("ClassifiedTaxCategory")),
    swap("cac:InvoiceLine[2]/cac:Item/cac:ClassifiedTaxCategory", plain("ClassifiedTaxCategory")),
    remove("cac:TaxTotal/cac:TaxSubtotal[2]"),
    text("cac:TaxTotal/cbc:TaxAmount", tax),
    text("cac:TaxTotal/cac:TaxSubtotal/cbc:TaxableAmount", "1070.00"),
    text("cac:TaxTotal/cac:TaxSubtotal/cbc:TaxAmount", tax),
    swap("cac:TaxTotal/cac:TaxSubtotal/cac:TaxCategory", of("TaxCategory")),
    text("cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount", total),
    remove("cac:LegalMonetaryTotal/cbc:PayableRoundingAmount"),
    remove("cac:LegalMonetaryTotal/cbc:PrepaidAmount"),
    text("cac:LegalMonetaryTotal/cbc:PayableAmount", total),
    remove("cac:TaxRepresentativeParty"),
  )
  // Without VAT there must be no VAT IDs. The other categories without VAT need the one of the buyer.
  return code === "O"
    ? apply(lines, [remove(`${seller}/cac:PartyTaxScheme`), text("cbc:CustomizationID", "urn:cen.eu:en16931:2017"), oneFile]) // XRechnung wants a VAT rate all the same
    : code === "AE" || code === "K"
      ? apply(lines, [insertAfter(`${buyer}/cac:PostalAddress`, `<cac:PartyTaxScheme>\n  <cbc:CompanyID>ATU12345678</cbc:CompanyID>\n  <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>\n</cac:PartyTaxScheme>`)])
      : lines
}

// ---- Mistakes ----

export interface Example {
  invoice: Lines
  edits: ReadonlyArray<Edit>
  /** For rules that the rule set picked for the invoice does not have. */
  ruleSet?: string
  /** Other values that the rule compares with the wrong one. The excerpt shows them, too. */
  compared?: ReadonlyArray<string>
}
/** The syntax of an example. A UBL credit note counts as UBL. */
export const syntaxOf = ({ invoice }: Pick<Example, "invoice">) => (invoice.some((l) => l.startsWith("<rsm:CrossIndustryInvoice")) ? ("CII" as const) : ("UBL" as const))
const withRules = (ruleSet: string, example: Example): Example => ({ ...example, ruleSet })
export const comparing = (example: Example, ...compared: string[]): Example => ({ ...example, compared })
const ex = (...edits: Edit[]): Example => ({ invoice: ubl, edits })
export const inInvoice = (invoice: Lines, ...edits: Edit[]): Example => ({ invoice, edits })

export const totals = "cac:LegalMonetaryTotal"
export const line = "cac:InvoiceLine"
export const representative = "cac:TaxRepresentativeParty"
const address = "cac:Delivery/cac:DeliveryLocation/cac:Address"
const country = "cac:PostalAddress/cac:Country"
export const subtotal = "cac:TaxTotal/cac:TaxSubtotal"
export const allowance = "cac:AllowanceCharge[1]"
export const charge = "cac:AllowanceCharge[2]"
export const attachment = "cac:AdditionalDocumentReference[3]/cac:Attachment"
export const means = "cac:PaymentMeans"
const noBreakdown = `<cac:TaxTotal>\n  <cbc:TaxAmount currencyID="EUR">191.30</cbc:TaxAmount>\n</cac:TaxTotal>`

/** The rules 01 to 10 that every VAT category has. */
const forCategory = (id: string, code: string, percent?: string, reason?: string): Record<string, Example> => {
  const invoice = onlyCategory(code, percent, reason)
  const hasRate = Number(percent) > 0
  const wrongRate = code === "S" ? "0" : hasRate ? "-7" : "19"
  const rate = (path: string) => (percent === undefined ? insertAfter(`${path}/cbc:ID`, "<cbc:Percent>0</cbc:Percent>") : text(`${path}/cbc:Percent`, wrongRate))
  const vatId = code === "O" ? insertAfter(`${seller}/cac:PostalAddress`, `<cac:PartyTaxScheme>\n  <cbc:CompanyID>DE123456789</cbc:CompanyID>\n  <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>\n</cac:PartyTaxScheme>`) : remove(`${seller}/cac:PartyTaxScheme`)
  const tag = `${subtotal}/cac:TaxCategory`
  return {
    [`BR-${id}-01`]: inInvoice(invoice, text(`${tag}/cbc:ID`, code === "Z" ? "E" : "Z")),
    [`BR-${id}-02`]: inInvoice(invoice, vatId),
    [`BR-${id}-03`]: inInvoice(invoice, vatId),
    [`BR-${id}-04`]: inInvoice(invoice, vatId),
    [`BR-${id}-05`]: inInvoice(invoice, rate(`${line}/cac:Item/cac:ClassifiedTaxCategory`)),
    [`BR-${id}-06`]: inInvoice(invoice, rate(`${allowance}/cac:TaxCategory`)),
    [`BR-${id}-07`]: inInvoice(invoice, rate(`${charge}/cac:TaxCategory`)),
    [`BR-${id}-08`]: inInvoice(invoice, text(`${subtotal}/cbc:TaxableAmount`, "1000.00")),
    [`BR-${id}-09`]: inInvoice(invoice, text(`${subtotal}/cbc:TaxAmount`, hasRate ? "150.00" : "203.30")),
    [`BR-${id}-10`]: inInvoice(invoice, reason ? remove(`${tag}/cbc:TaxExemptionReason`) : insertAfter(`${tag}/cbc:Percent`, "<cbc:TaxExemptionReason>Steuerfrei</cbc:TaxExemptionReason>")),
  }
}
/** Older versions of the official rules call the taxes of the Canary Islands, Ceuta and Melilla by other names. */
const withGeneralRules = (examples: Record<string, Example>) => Object.fromEntries(Object.entries(examples).map(([id, example]) => [id, withRules("en16931-ubl-invoice@1.3.17", example)]))
/** Split payment only exists within Italy. */
const italian = onlyCategory("B", "22").map((l) => l.replace(/(<cbc:IdentificationCode>)[A-Z]{2}</, "$1IT<"))
const intraCommunity = onlyCategory("K", "0", "Innergemeinschaftliche Lieferung")
const notSubject = onlyCategory("O", undefined, "Nicht steuerbarer Umsatz")
const otherCategory = category("Z", "0")

// ---- ZUGFeRD ----

const cii = file("cii.xml")
const inCii = (...edits: Edit[]): Example => ({ invoice: cii, edits })
const trade = "rsm:SupplyChainTradeTransaction"
const settlement = `${trade}/ram:ApplicableHeaderTradeSettlement`
const agreement = `${trade}/ram:ApplicableHeaderTradeAgreement`
const sums = `${settlement}/ram:SpecifiedTradeSettlementHeaderMonetarySummation`
const item = `${trade}/ram:IncludedSupplyChainTradeLineItem`
const itemTax = "ram:SpecifiedLineTradeSettlement/ram:ApplicableTradeTax"
const itemTotal = "ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount"
const document = "ram:AssociatedDocumentLineDocument"
const prices = "ram:SpecifiedLineTradeAgreement"
const characteristic = "ram:SpecifiedTradeProduct/ram:ApplicableProductCharacteristic"
const supporting = `${agreement}/ram:AdditionalReferencedDocument`
const ciiTwoCurrencies = apply(cii, [
  swap(`${settlement}/ram:InvoiceCurrencyCode`, "<ram:TaxCurrencyCode>CHF</ram:TaxCurrencyCode>\n<ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>"),
  insertAfter(`${sums}/ram:TaxTotalAmount`, '<ram:TaxTotalAmount currencyID="CHF">180.00</ram:TaxTotalAmount>'),
])
const delivered = `<ram:ActualDeliverySupplyChainEvent>
  <ram:OccurrenceDateTime>
    <udt:DateTimeString format="102">20261130</udt:DateTimeString>
  </ram:OccurrenceDateTime>
</ram:ActualDeliverySupplyChainEvent>`
const context = "rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter"
const electronicAddress = (email: string) => `<ram:URIUniversalCommunication>\n  <ram:URIID schemeID="EM">${email}</ram:URIID>\n</ram:URIUniversalCommunication>`
/** The same invoice as an XRechnung, which has no groups of lines. */
const xrechnung = (id: string) =>
  apply(cii, [
    swap(context, `<ram:BusinessProcessSpecifiedDocumentContextParameter>\n  <ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID>\n</ram:BusinessProcessSpecifiedDocumentContextParameter>\n<ram:GuidelineSpecifiedDocumentContextParameter>\n  <ram:ID>${id}</ram:ID>\n</ram:GuidelineSpecifiedDocumentContextParameter>`),
    remove(`${item}[4]`),
    remove(`${item}[3]`),
    ...[1, 2].map((n) => remove(`${item}[${n}]/${document}/ram:LineStatusReasonCode`)),
    remove(`${item}/${document}/ram:IncludedNote/ram:SubjectCode`),
    remove(`${item}/${characteristic}/ram:TypeCode`),
    insertAfter(`${agreement}/ram:SellerTradeParty/ram:PostalTradeAddress`, electronicAddress("rechnung@muster-buero.example")),
    insertAfter(`${agreement}/ram:BuyerTradeParty/ram:PostalTradeAddress`, electronicAddress("eingang@beispiel-ag.example")),
    insertAfter(`${agreement}/ram:SellerTradeParty/ram:Name`, `<ram:DefinedTradeContact>
  <ram:PersonName>Erika Mustermann</ram:PersonName>
  <ram:TelephoneUniversalCommunication>
    <ram:CompleteNumber>+49 40 1234567</ram:CompleteNumber>
  </ram:TelephoneUniversalCommunication>
  <ram:EmailURIUniversalCommunication>
    <ram:URIID>rechnung@muster-buero.example</ram:URIID>
  </ram:EmailURIUniversalCommunication>
</ram:DefinedTradeContact>`),
  ])

/** The VAT rules of the profile EXTENDED. */
const forExtended = (id: string, code: string, reason?: string): Record<string, Example> => {
  const tax = `${settlement}/ram:ApplicableTradeTax`
  const setCategory = (path: string): Edit[] => [text(`${path}/ram:CategoryCode`, code), ...(code === "O" ? [remove(`${path}/ram:RateApplicablePercent`)] : [text(`${path}/ram:RateApplicablePercent`, code === "S" ? "19" : "0")])]
  const vat = code === "S" ? "203.30" : "0.00"
  // The profile EXTENDED may repeat the reason for an exemption on every amount.
  const withReason = (path: string) => (reason ? [insertAfter(`${path}/ram:TypeCode`, `<ram:ExemptionReason>${reason}</ram:ExemptionReason>`)] : [])
  const total = (1070 + Number(vat)).toFixed(2)
  const invoice = apply(cii, [
    ...[1, 2, 3, 4].flatMap((n) => [...setCategory(`${item}[${n}]/${itemTax}`), ...withReason(`${item}[${n}]/${itemTax}`)]),
    ...[1, 2].flatMap((n) => [...setCategory(`${settlement}/ram:SpecifiedTradeAllowanceCharge[${n}]/ram:CategoryTradeTax`), ...withReason(`${settlement}/ram:SpecifiedTradeAllowanceCharge[${n}]/ram:CategoryTradeTax`)]),
    remove(`${tax}[2]`),
    ...setCategory(tax),
    text(`${tax}/ram:BasisAmount`, "1070.00"),
    text(`${tax}/ram:CalculatedAmount`, vat),
    ...withReason(tax),
    text(`${sums}/ram:TaxTotalAmount`, vat),
    text(`${sums}/ram:GrandTotalAmount`, total),
    remove(`${sums}/ram:TotalPrepaidAmount`),
    text(`${sums}/ram:DuePayableAmount`, total),
    ...(code === "O"
      ? [
          remove(`${agreement}/ram:BuyerTradeParty/ram:SpecifiedTaxRegistration`),
          remove(`${agreement}/ram:SellerTradeParty/ram:SpecifiedTaxRegistration`),
          insertAfter(`${agreement}/ram:SellerTradeParty/ram:Name`, "<ram:SpecifiedLegalOrganization>\n  <ram:ID>HRB 123456</ram:ID>\n</ram:SpecifiedLegalOrganization>"),
        ]
      : []),
    ...(code === "K" ? [swap(`${trade}/ram:ApplicableHeaderTradeDelivery/ram:ActualDeliverySupplyChainEvent`, `<ram:ShipToTradeParty>\n  <ram:PostalTradeAddress>\n    <ram:CountryID>AT</ram:CountryID>\n  </ram:PostalTradeAddress>\n</ram:ShipToTradeParty>\n${delivered}`)] : []),
  ])
  return {
    [`BR-FXEXT-${id}-01`]: inInvoice(invoice, text(`${tax}/ram:CategoryCode`, code === "Z" ? "E" : "Z")),
    [`BR-FXEXT-${id}-08b`]: inInvoice(invoice, text(`${tax}/ram:BasisAmount`, "1000.00")),
    [`BR-FXEXT-${id}-08ini`]: inInvoice(invoice, text(`${tax}/ram:BasisAmount`, "1000.00")),
    [`BR-FXEXT-${id}-08rev`]: inInvoice(invoice, reason ? remove(`${item}/${itemTax}/ram:ExemptionReason`) : text(`${tax}/ram:BasisAmount`, "1000.00")),
  }
}

const decimals = (path: string, value: string) => ex(text(path, value))

export const examples: Record<string, Example> = {
  "BR-01": withRules("en16931-ubl-invoice", inInvoice(variant(oneFile), remove("cbc:CustomizationID"))),
  "BR-02": ex(remove("cbc:ID")),
  "BR-03": ex(remove("cbc:IssueDate")),
  "BR-04": ex(remove("cbc:InvoiceTypeCode")),
  "BR-05": ex(remove("cbc:DocumentCurrencyCode")),
  "BR-06": ex(remove(`${seller}/cac:PartyLegalEntity/cbc:RegistrationName`)),
  "BR-07": ex(remove(`${buyer}/cac:PartyLegalEntity/cbc:RegistrationName`)),
  "BR-08": ex(remove(`${seller}/cac:PostalAddress`)),
  "BR-09": ex(remove(`${seller}/${country}`)),
  "BR-10": ex(remove(`${buyer}/cac:PostalAddress`)),
  "BR-11": ex(remove(`${buyer}/${country}`)),
  "BR-12": ex(remove(`${totals}/cbc:LineExtensionAmount`)),
  "BR-13": ex(remove(`${totals}/cbc:TaxExclusiveAmount`)),
  "BR-14": ex(remove(`${totals}/cbc:TaxInclusiveAmount`)),
  "BR-15": ex(remove(`${totals}/cbc:PayableAmount`)),
  "BR-17": ex(remove("cac:PayeeParty/cac:PartyName")),
  "BR-18": ex(remove(`${representative}/cac:PartyName`)),
  "BR-19": ex(remove(`${representative}/cac:PostalAddress`)),
  "BR-20": ex(remove(`${representative}/${country}`)),
  "BR-21": ex(remove(`${line}/cbc:ID`)),
  "BR-22": ex(remove(`${line}/cbc:InvoicedQuantity`)),
  "BR-23": ex(attribute(`${line}/cbc:InvoicedQuantity`, "unitCode")),
  "BR-24": ex(remove(`${line}/cbc:LineExtensionAmount`)),
  "BR-25": ex(remove(`${line}[2]/cac:Item/cbc:Name`)),
  "BR-26": ex(remove(`${line}[2]/cac:Price/cbc:PriceAmount`)),
  "BR-27": ex(text(`${line}[2]/cac:Price/cbc:PriceAmount`, "-25.00")),
  "BR-28": ex(text(`${line}/cac:Price/cac:AllowanceCharge/cbc:BaseAmount`, "-150.00")),
  "BR-29": ex(text("cac:InvoicePeriod/cbc:EndDate", "2026-10-31")),
  "BR-30": ex(text(`${line}/cac:InvoicePeriod/cbc:EndDate`, "2026-11-01")),
  "BR-31": ex(remove(`${allowance}/cbc:Amount`)),
  "BR-32": ex(remove(`${allowance}/cac:TaxCategory/cbc:ID`)),
  "BR-33": ex(remove(`${allowance}/cbc:AllowanceChargeReasonCode`)),
  "BR-36": ex(remove(`${charge}/cbc:Amount`)),
  "BR-37": ex(remove(`${charge}/cac:TaxCategory/cbc:ID`)),
  "BR-38": ex(remove(`${charge}/cbc:AllowanceChargeReasonCode`)),
  "BR-41": ex(remove(`${line}/${allowance}/cbc:Amount`)),
  "BR-42": ex(remove(`${line}/${allowance}/cbc:AllowanceChargeReason`)),
  "BR-43": ex(remove(`${line}/${charge}/cbc:Amount`)),
  "BR-44": ex(remove(`${line}/${charge}/cbc:AllowanceChargeReason`)),
  "BR-45": ex(remove(`${subtotal}/cbc:TaxableAmount`)),
  "BR-46": ex(remove(`${subtotal}/cbc:TaxAmount`)),
  "BR-47": ex(remove(`${subtotal}/cac:TaxCategory/cbc:ID`)),
  "BR-48": ex(remove(`${subtotal}/cac:TaxCategory/cbc:Percent`)),
  "BR-49": ex(remove(`${means}/cbc:PaymentMeansCode`)),
  "BR-50": ex(remove(`${means}/cac:PayeeFinancialAccount/cbc:ID`)),
  "BR-51": inInvoice(cardPayment, text(`${means}/cac:CardAccount/cbc:PrimaryAccountNumberID`, "4111111111111111")),
  "BR-52": ex(remove("cac:AdditionalDocumentReference[2]/cbc:ID")),
  "BR-53": inInvoice(twoCurrencies, remove("cac:TaxTotal[2]")),
  "BR-54": ex(remove(`${line}/cac:Item/cac:AdditionalItemProperty/cbc:Value`)),
  "BR-55": ex(remove("cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID")),
  "BR-56": ex(remove(`${representative}/cac:PartyTaxScheme`)),
  "BR-57": ex(remove(`${address}/cac:Country`)),
  "BR-61": ex(remove(`${means}/cac:PayeeFinancialAccount/cbc:ID`)),
  "BR-62": ex(attribute(`${seller}/cbc:EndpointID`, "schemeID")),
  "BR-63": ex(attribute(`${buyer}/cbc:EndpointID`, "schemeID")),
  "BR-64": ex(attribute(`${line}/cac:Item/cac:StandardItemIdentification/cbc:ID`, "schemeID")),
  "BR-65": ex(attribute(`${line}/cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode`, "listID")),

  "BR-CL-01": ex(text("cbc:InvoiceTypeCode", "Rechnung")),
  "BR-CL-03": ex(attribute(`${totals}/cbc:PayableAmount`, "currencyID", "Euro")),
  "BR-CL-04": ex(text("cbc:DocumentCurrencyCode", "Euro")),
  "BR-CL-05": inInvoice(twoCurrencies, text("cbc:TaxCurrencyCode", "Franken")),
  "BR-CL-06": ex(insertAfter("cac:InvoicePeriod/cbc:EndDate", "<cbc:DescriptionCode>99</cbc:DescriptionCode>")),
  "BR-CL-07": ex(attribute("cac:AdditionalDocumentReference/cbc:ID", "schemeID", "Zähler")),
  "BR-CL-08": ex(text("cbc:Note", "#XXX#Vielen Dank für Ihren Auftrag.")),
  "BR-CL-10": ex(attribute(`${seller}/cac:PartyIdentification/cbc:ID`, "schemeID", "GLN")),
  "BR-CL-11": ex(attribute(`${seller}/cac:PartyLegalEntity/cbc:CompanyID`, "schemeID", "DUNS")),
  "BR-CL-13": ex(attribute(`${line}/cac:Item/cac:CommodityClassification/cbc:ItemClassificationCode`, "listID", "UNSPSC")),
  "BR-CL-14": ex(text(`${seller}/${country}/cbc:IdentificationCode`, "Deutschland")),
  "BR-CL-15": ex(text(`${line}/cac:Item/cac:OriginCountry/cbc:IdentificationCode`, "Deutschland")),
  "BR-CL-16": ex(text(`${means}/cbc:PaymentMeansCode`, "SEPA")),
  "BR-CL-17": ex(text(`${subtotal}/cac:TaxCategory/cbc:ID`, "A")),
  "BR-CL-18": ex(text(`${line}/cac:Item/cac:ClassifiedTaxCategory/cbc:ID`, "A")),
  "BR-CL-19": ex(text(`${allowance}/cbc:AllowanceChargeReasonCode`, "Rabatt")),
  "BR-CL-20": ex(text(`${charge}/cbc:AllowanceChargeReasonCode`, "Fracht")),
  "BR-CL-21": ex(attribute(`${line}/cac:Item/cac:StandardItemIdentification/cbc:ID`, "schemeID", "GTIN")),
  "BR-CL-22": inInvoice(onlyCategory("E", "0", "Steuerfrei nach § 4 UStG"), swap(`${subtotal}/cac:TaxCategory/cbc:TaxExemptionReason`, "<cbc:TaxExemptionReasonCode>§ 4 UStG</cbc:TaxExemptionReasonCode>")),
  "BR-CL-23": ex(attribute(`${line}/cbc:InvoicedQuantity`, "unitCode", "Stunden")),
  "BR-CL-24": ex(attribute("cac:AdditionalDocumentReference[2]/cac:Attachment/cbc:EmbeddedDocumentBinaryObject", "mimeCode", "csv")),
  "BR-CL-25": ex(attribute(`${seller}/cbc:EndpointID`, "schemeID", "E-Mail")),
  "BR-CL-26": ex(attribute("cac:Delivery/cac:DeliveryLocation/cbc:ID", "schemeID", "GLN")),

  "BR-16": ex(remove(line), remove(line)),
  "BR-B-01": inInvoice(italian, text(`${buyer}/${country}/cbc:IdentificationCode`, "DE")),
  "BR-B-02": inInvoice(italian, text(`${line}/cac:Item/cac:ClassifiedTaxCategory/cbc:ID`, "S")),
  "BR-CO-03": comparing(inInvoice(variant(insertAfter("cbc:Note", "<cbc:TaxPointDate>2026-12-01</cbc:TaxPointDate>")), insertAfter("cac:InvoicePeriod/cbc:EndDate", "<cbc:DescriptionCode>35</cbc:DescriptionCode>")), "cbc:TaxPointDate"),
  "BR-CO-04": ex(remove(`${line}/cac:Item/cac:ClassifiedTaxCategory`)),
  "BR-CO-09": ex(text(`${seller}/cac:PartyTaxScheme/cbc:CompanyID`, "123456789")),
  "BR-CO-10": comparing(ex(text(`${totals}/cbc:LineExtensionAmount`, "1100.01")), `${line}[1]/cbc:LineExtensionAmount`, `${line}[2]/cbc:LineExtensionAmount`),
  "BR-CO-11": comparing(ex(text(`${totals}/cbc:AllowanceTotalAmount`, "0.00")), `${allowance}/cbc:ChargeIndicator`, `${allowance}/cbc:Amount`),
  "BR-CO-12": comparing(ex(text(`${totals}/cbc:ChargeTotalAmount`, "0.00")), `${charge}/cbc:ChargeIndicator`, `${charge}/cbc:Amount`),
  "BR-CO-13": ex(text(`${totals}/cbc:TaxExclusiveAmount`, "1100.00")),
  "BR-CO-14": comparing(ex(text("cac:TaxTotal/cbc:TaxAmount", "191.31")), `${subtotal}[1]/cbc:TaxAmount`, `${subtotal}[2]/cbc:TaxAmount`),
  "BR-CO-15": comparing(ex(text(`${totals}/cbc:TaxInclusiveAmount`, "1261.31")), "cac:TaxTotal/cbc:TaxAmount", `${totals}/cbc:TaxExclusiveAmount`),
  "BR-CO-16": ex(text(`${totals}/cbc:PayableAmount`, "1261.30")),
  "BR-CO-17": ex(text(`${subtotal}/cbc:TaxAmount`, "150.00")),
  "BR-CO-18": ex(swap("cac:TaxTotal", noBreakdown)),
  "BR-CO-19": ex(swap("cac:InvoicePeriod", "<cac:InvoicePeriod>\n</cac:InvoicePeriod>")),
  "BR-CO-20": ex(swap(`${line}/cac:InvoicePeriod`, "<cac:InvoicePeriod>\n</cac:InvoicePeriod>")),
  "BR-CO-21": ex(remove(`${allowance}/cbc:AllowanceChargeReasonCode`)),
  "BR-CO-22": ex(remove(`${charge}/cbc:AllowanceChargeReasonCode`)),
  "BR-CO-23": ex(remove(`${line}/${allowance}/cbc:AllowanceChargeReason`)),
  "BR-CO-24": ex(remove(`${line}/${charge}/cbc:AllowanceChargeReason`)),
  "BR-CO-26": inInvoice(variant(remove(`${seller}/cac:PartyLegalEntity/cbc:CompanyID`), remove(`${seller}/cac:PartyIdentification`)), remove(`${seller}/cac:PartyTaxScheme`)),

  "BR-DE-1": ex(remove(means)),
  "BR-DE-2": ex(remove(`${seller}/cac:Contact`)),
  "BR-DE-3": ex(remove(`${seller}/cac:PostalAddress/cbc:CityName`)),
  "BR-DE-4": ex(remove(`${seller}/cac:PostalAddress/cbc:PostalZone`)),
  "BR-DE-5": ex(remove(`${seller}/cac:Contact/cbc:Name`)),
  "BR-DE-6": ex(remove(`${seller}/cac:Contact/cbc:Telephone`)),
  "BR-DE-7": ex(remove(`${seller}/cac:Contact/cbc:ElectronicMail`)),
  "BR-DE-8": ex(remove(`${buyer}/cac:PostalAddress/cbc:CityName`)),
  "BR-DE-9": ex(remove(`${buyer}/cac:PostalAddress/cbc:PostalZone`)),
  "BR-DE-10": ex(remove(`${address}/cbc:CityName`)),
  "BR-DE-11": ex(remove(`${address}/cbc:PostalZone`)),
  "BR-DE-14": ex(remove(`${subtotal}/cac:TaxCategory/cbc:Percent`)),
  "BR-DE-15": ex(remove("cbc:BuyerReference")),
  "BR-DE-16": inInvoice(variant(remove(representative)), remove(`${seller}/cac:PartyTaxScheme`)),
  "BR-DE-17": ex(text("cbc:InvoiceTypeCode", "82")),
  "BR-DE-18": inInvoice(skonto, text("cac:PaymentTerms/cbc:Note", "#SKONTO#TAGE=7#PROZENT=2#&#10;")),
  "BR-DE-19": ex(text(`${means}/cac:PayeeFinancialAccount/cbc:ID`, "DE02120300000000202052")),
  "BR-DE-20": inInvoice(directDebit, text(`${means}/cac:PaymentMandate/cac:PayerFinancialAccount/cbc:ID`, "DE75512108001245126190")),
  "BR-DE-21": withRules("xrechnung-ubl-invoice", ex(text("cbc:CustomizationID", "urn:cen.eu:en16931:2017"))),
  "BR-DE-22": comparing(
    inInvoice(variant(...[2, 3].map((n) => swap(`cac:AdditionalDocumentReference[${n}]/cac:Attachment`, `<cac:Attachment>\n  <cbc:EmbeddedDocumentBinaryObject filename="stundenzettel-${n - 1}.pdf" mimeCode="application/pdf">JVBERi0xLjQK</cbc:EmbeddedDocumentBinaryObject>\n</cac:Attachment>`))), attribute(`${attachment}/cbc:EmbeddedDocumentBinaryObject`, "filename", "stundenzettel-1.pdf")),
    "cac:AdditionalDocumentReference[2]/cac:Attachment",
  ),
  "BR-DE-23-a": ex(remove(`${means}/cac:PayeeFinancialAccount`)),
  "BR-DE-23-b": ex(insertAfter(`${means}/cac:PayeeFinancialAccount`, mandate)),
  "BR-DE-24-a": inInvoice(cardPayment, remove(`${means}/cac:CardAccount`)),
  "BR-DE-24-b": inInvoice(cardPayment, insertAfter(`${means}/cac:CardAccount`, "<cac:PayeeFinancialAccount>\n  <cbc:ID>DE02120300000000202051</cbc:ID>\n</cac:PayeeFinancialAccount>")),
  "BR-DE-25-a": inInvoice(directDebit, remove(`${means}/cac:PaymentMandate`)),
  "BR-DE-25-b": inInvoice(directDebit, insertAfter(`${means}/cbc:PaymentMeansCode`, "<cac:PayeeFinancialAccount>\n  <cbc:ID>DE02120300000000202051</cbc:ID>\n</cac:PayeeFinancialAccount>")),
  "BR-DE-26": inInvoice(variant(text("cbc:InvoiceTypeCode", "384")), remove("cac:BillingReference")),
  "BR-DE-27": ex(text(`${seller}/cac:Contact/cbc:Telephone`, "auf Anfrage")),
  "BR-DE-28": ex(text(`${seller}/cac:Contact/cbc:ElectronicMail`, "www.muster-buero.example")),
  "BR-DE-30": inInvoice(directDebit, remove(`${seller}/cac:PartyIdentification[2]`)),
  "BR-DE-31": inInvoice(directDebit, remove(`${means}/cac:PaymentMandate/cac:PayerFinancialAccount`)),
  "BR-DE-TMP-32": inInvoice(variant(remove("cac:Delivery")), remove("cac:InvoicePeriod")),
  "BR-TMP-2": ex(text(`${attachment}/cac:ExternalReference/cbc:URI`, "bericht.pdf")),
  "BR-TMP-6": ex(text("cbc:DueDate", "2026-12-31+01:00")),

  "BR-DE-CVD-01": inInvoice(cvd, remove("cac:ContractDocumentReference")),
  "BR-DE-CVD-02": inInvoice(cvd, remove("cac:OriginatorDocumentReference")),
  "BR-DE-CVD-03": inInvoice(cvd, remove(`${vehicle}/cac:AdditionalItemProperty`)),
  "BR-DE-CVD-04": inInvoice(cvd, text(`${vehicle}/cac:CommodityClassification/cbc:ItemClassificationCode`, "PKW")),
  "BR-DE-CVD-05": inInvoice(cvd, text(`${vehicle}/cac:AdditionalItemProperty/cbc:Value`, "elektrisch")),
  "BR-DE-CVD-06-a": inInvoice(cvd, remove(`${vehicle}/cac:AdditionalItemProperty`)),
  "BR-DE-CVD-06-b": inInvoice(cvd, remove(`${vehicle}/cac:CommodityClassification`)),
  "BR-TMP-CVD-01": inInvoice(cvd, attribute(`${vehicle}/cac:CommodityClassification/cbc:ItemClassificationCode`, "listID", "Fahrzeug")),

  "BR-DEX-01": inExtension(attribute("cac:AdditionalDocumentReference[2]/cac:Attachment/cbc:EmbeddedDocumentBinaryObject", "mimeCode", "text/plain")),
  "BR-DEX-02": comparing(inInvoice(extension, text(`${line}[2]/cac:SubInvoiceLine/cbc:LineExtensionAmount`, "90.00")), `${line}[2]/cbc:LineExtensionAmount`),
  "BR-DEX-03": inInvoice(extension, remove(`${line}[2]/cac:SubInvoiceLine/cac:Item/cac:ClassifiedTaxCategory`)),
  "BR-DEX-04": inExtension(attribute(`${seller}/cac:PartyIdentification/cbc:ID`, "schemeID", "GLN")),
  "BR-DEX-05": inExtension(attribute(`${seller}/cac:PartyLegalEntity/cbc:CompanyID`, "schemeID", "DUNS")),
  "BR-DEX-06": inExtension(attribute(`${line}/cac:Item/cac:StandardItemIdentification/cbc:ID`, "schemeID", "GTIN")),
  "BR-DEX-07": inExtension(attribute(`${seller}/cbc:EndpointID`, "schemeID", "E-Mail")),
  "BR-DEX-08": inExtension(attribute("cac:Delivery/cac:DeliveryLocation/cbc:ID", "schemeID", "GLN")),
  "BR-DEX-09": comparing(inInvoice(extension, text(`${totals}/cbc:PayableAmount`, "1000.00")), "cac:PrepaidPayment/cbc:PaidAmount", `${totals}/cbc:TaxInclusiveAmount`, `${totals}/cbc:PrepaidAmount`, `${totals}/cbc:PayableRoundingAmount`),
  "BR-DEX-10": inInvoice(extension, remove("cac:PrepaidPayment/cbc:ID")),
  "BR-DEX-11": inInvoice(extension, remove("cac:PrepaidPayment/cbc:PaidAmount")),
  "BR-DEX-12": inInvoice(extension, remove("cac:PrepaidPayment/cbc:InstructionID")),
  "BR-DEX-13": inInvoice(extension, text("cac:PrepaidPayment/cbc:PaidAmount", "30.001")),
  "BR-DEX-14": inInvoice(extension, attribute("cac:PrepaidPayment/cbc:PaidAmount", "currencyID", "USD")),

  "BR-DEC-01": decimals(`${allowance}/cbc:Amount`, "50.001"),
  "BR-DEC-02": decimals(`${allowance}/cbc:BaseAmount`, "1000.001"),
  "BR-DEC-05": decimals(`${charge}/cbc:Amount`, "20.001"),
  "BR-DEC-06": ex(insertAfter(`${charge}/cbc:Amount`, '<cbc:BaseAmount currencyID="EUR">400.001</cbc:BaseAmount>')),
  "BR-DEC-09": decimals(`${totals}/cbc:LineExtensionAmount`, "1100.001"),
  "BR-DEC-10": decimals(`${totals}/cbc:AllowanceTotalAmount`, "50.001"),
  "BR-DEC-11": decimals(`${totals}/cbc:ChargeTotalAmount`, "20.001"),
  "BR-DEC-12": decimals(`${totals}/cbc:TaxExclusiveAmount`, "1070.001"),
  // The UBL version of this rule and of BR-DEC-15 never finds anything, because it looks for the currency in the wrong place.
  "BR-DEC-13": inCii(text(`${sums}/ram:TaxTotalAmount`, "191.301")),
  "BR-DEC-14": decimals(`${totals}/cbc:TaxInclusiveAmount`, "1261.301"),
  "BR-DEC-15": inInvoice(ciiTwoCurrencies, text(`${sums}/ram:TaxTotalAmount[2]`, "180.001")),
  "BR-DEC-16": decimals(`${totals}/cbc:PrepaidAmount`, "261.001"),
  "BR-DEC-17": decimals(`${totals}/cbc:PayableRoundingAmount`, "-0.301"),
  "BR-DEC-18": decimals(`${totals}/cbc:PayableAmount`, "1000.001"),
  "BR-DEC-19": decimals(`${subtotal}/cbc:TaxableAmount`, "970.001"),
  "BR-DEC-20": decimals(`${subtotal}/cbc:TaxAmount`, "184.301"),
  "BR-DEC-23": decimals(`${line}/cbc:LineExtensionAmount`, "1000.001"),
  "BR-DEC-24": decimals(`${line}/${allowance}/cbc:Amount`, "100.001"),
  "BR-DEC-25": ex(insertAfter(`${line}/${allowance}/cbc:Amount`, '<cbc:BaseAmount currencyID="EUR">1000.001</cbc:BaseAmount>')),
  "BR-DEC-27": decimals(`${line}/${charge}/cbc:Amount`, "20.001"),
  "BR-DEC-28": ex(insertAfter(`${line}/${charge}/cbc:Amount`, '<cbc:BaseAmount currencyID="EUR">200.001</cbc:BaseAmount>')),

  ...forCategory("S", "S", "19"),
  ...forCategory("Z", "Z", "0"),
  ...forCategory("E", "E", "0", "Steuerfrei nach § 4 UStG"),
  ...forCategory("AE", "AE", "0", "Steuerschuldnerschaft des Leistungsempfängers"),
  ...forCategory("IC", "K", "0", "Innergemeinschaftliche Lieferung"),
  ...forCategory("G", "G", "0", "Ausfuhrlieferung"),
  ...forCategory("O", "O", undefined, "Nicht steuerbarer Umsatz"),
  ...forCategory("AF", "L", "7"),
  ...forCategory("AG", "M", "7"),
  ...withGeneralRules(forCategory("IG", "L", "7")),
  ...withGeneralRules(forCategory("IP", "M", "7")),
  "BR-IC-11": inInvoice(apply(intraCommunity, [remove("cac:InvoicePeriod")]), remove("cac:Delivery/cbc:ActualDeliveryDate")),
  "BR-IC-12": inInvoice(intraCommunity, remove(`${address}/cac:Country`)),
  "BR-O-11": inInvoice(notSubject, insertAfter(subtotal, `<cac:TaxSubtotal>\n  <cbc:TaxableAmount currencyID="EUR">0.00</cbc:TaxableAmount>\n  <cbc:TaxAmount currencyID="EUR">0.00</cbc:TaxAmount>\n${block(otherCategory("TaxCategory"), "  ").join("\n")}\n</cac:TaxSubtotal>`)),
  "BR-O-12": inInvoice(notSubject, swap(`${line}/cac:Item/cac:ClassifiedTaxCategory`, otherCategory("ClassifiedTaxCategory"))),
  "BR-O-13": inInvoice(notSubject, swap(`${allowance}/cac:TaxCategory`, otherCategory("TaxCategory"))),
  "BR-O-14": inInvoice(notSubject, swap(`${charge}/cac:TaxCategory`, otherCategory("TaxCategory"))),

  ...forExtended("S", "S"),
  ...forExtended("Z", "Z"),
  ...forExtended("E", "E", "Steuerfrei nach § 4 UStG"),
  ...forExtended("AE", "AE", "Steuerschuldnerschaft des Leistungsempfängers"),
  ...forExtended("IC", "K", "Innergemeinschaftliche Lieferung"),
  ...forExtended("G", "G", "Ausfuhrlieferung"),
  ...forExtended("O", "O", "Nicht steuerbarer Umsatz"),
  ...forExtended("IG", "L"),
  ...forExtended("IP", "M"),
  "BR-FXEXT-S-09b": inCii(text(`${settlement}/ram:ApplicableTradeTax/ram:CalculatedAmount`, "150.00")),
  "BR-FXEXT-01": inCii(remove("rsm:ExchangedDocument/ram:IncludedNote/ram:Content")),
  "BR-FXEXT-02": inCii(remove(`${item}/${document}/ram:IncludedNote/ram:Content`)),
  "BR-FXEXT-03": inCii(attribute(`${agreement}/ram:BuyerTradeParty/ram:SpecifiedTaxRegistration/ram:ID`, "schemeID", "FC")),
  "BR-FXEXT-06": inCii(remove(`${item}[4]/${document}/ram:LineStatusReasonCode`)),
  "BR-FXEXT-08": comparing(inCii(text(`${item}[2]/${itemTotal}`, "90.00")), `${item}[2]/${document}/ram:LineID`, `${item}[2]/${document}/ram:LineStatusReasonCode`, `${item}[3]/${document}/ram:LineStatusReasonCode`, `${item}[3]/${document}/ram:ParentLineID`, `${item}[3]/${itemTotal}`),
  "BR-FXEXT-11": inCii(text(`${item}[4]/${document}/ram:ParentLineID`, "3")),
  "BR-FXEXT-12": inCii(remove(`${item}[3]/${itemTotal}`)),
  "BR-FXEXT-13": inCii(insertAfter(`${item}/${prices}/ram:GrossPriceProductTradePrice`, "<ram:GrossPriceProductTradePrice>\n  <ram:ChargeAmount>160.00</ram:ChargeAmount>\n</ram:GrossPriceProductTradePrice>")),
  "BR-FXEXT-14": inCii(insertAfter(`${item}[4]/${prices}/ram:NetPriceProductTradePrice`, "<ram:NetPriceProductTradePrice>\n  <ram:ChargeAmount>30.00</ram:ChargeAmount>\n</ram:NetPriceProductTradePrice>")),
  "BR-FXEXT-27": inCii(text(`${item}/${characteristic}/ram:TypeCode`, "ORT")),
  "BR-FXEXT-BR-22": inCii(remove(`${item}[4]/ram:SpecifiedLineTradeDelivery/ram:BilledQuantity`)),
  "BR-FXEXT-BR-23": inCii(attribute(`${item}[4]/ram:SpecifiedLineTradeDelivery/ram:BilledQuantity`, "unitCode")),
  "BR-FXEXT-BR-24": inCii(remove(`${item}[4]/${itemTotal}`)),
  "BR-FXEXT-BR-26": inCii(remove(`${item}[4]/${prices}/ram:NetPriceProductTradePrice/ram:ChargeAmount`)),
  "BR-FXEXT-BR-38": inCii(remove(`${settlement}/ram:SpecifiedTradeAllowanceCharge[2]/ram:ReasonCode`)),
  "BR-FXEXT-BR-44": inCii(remove(`${item}/ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge[2]/ram:ReasonCode`)),
  "BR-FXEXT-BR-54-1": inInvoice(apply(cii, [remove(`${item}/${characteristic}/ram:TypeCode`)]), remove(`${item}/${characteristic}/ram:Description`)),
  "BR-FXEXT-BR-54-2": inCii(remove(`${item}/${characteristic}/ram:Value`)),
  "BR-FXEXT-CII-DT-097a": inCii(swap(`${trade}/ram:ApplicableHeaderTradeDelivery/ram:ActualDeliverySupplyChainEvent/ram:OccurrenceDateTime/udt:DateTimeString`, '<udt:DateTimeString format="205">2026-11-30 14:30</udt:DateTimeString>')),
  "BR-FXEXT-CO-04": inCii(remove(`${item}[4]/${itemTax}/ram:CategoryCode`)),
  "BR-FXEXT-CO-10": comparing(inCii(text(`${sums}/ram:LineTotalAmount`, "1000.00")), `${item}[1]/${document}/ram:LineStatusReasonCode`, `${item}[1]/${itemTotal}`, `${item}[2]/${document}/ram:LineStatusReasonCode`, `${item}[2]/${itemTotal}`, `${item}[3]/${document}/ram:LineStatusReasonCode`, `${item}[3]/${itemTotal}`, `${item}[4]/${document}/ram:LineStatusReasonCode`, `${item}[4]/${itemTotal}`),
  "BR-FXEXT-CO-11": comparing(inCii(text(`${sums}/ram:AllowanceTotalAmount`, "0.00")), `${settlement}/ram:SpecifiedTradeAllowanceCharge[1]/ram:ChargeIndicator`, `${settlement}/ram:SpecifiedTradeAllowanceCharge[1]/ram:ActualAmount`),
  "BR-FXEXT-CO-12": comparing(inCii(text(`${sums}/ram:ChargeTotalAmount`, "0.00")), `${settlement}/ram:SpecifiedTradeAllowanceCharge[2]/ram:ChargeIndicator`, `${settlement}/ram:SpecifiedTradeAllowanceCharge[2]/ram:ActualAmount`),
  "BR-FXEXT-CO-13": inCii(text(`${sums}/ram:TaxBasisTotalAmount`, "1100.00")),
  "BR-FXEXT-CO-15": inCii(text(`${sums}/ram:GrandTotalAmount`, "1250.00")),
  "BR-FXEXT-CO-16": inCii(text(`${sums}/ram:DuePayableAmount`, "1261.30")),
  "BR-FXEXT-CO-32": comparing(inCii(text(`${item}/${itemTotal}`, "1080.00")), `${item}/${document}/ram:LineStatusReasonCode`, `${item}/${prices}/ram:NetPriceProductTradePrice`, `${item}/ram:SpecifiedLineTradeDelivery/ram:BilledQuantity`, `${item}/ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge[1]/ram:ChargeIndicator`, `${item}/ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge[1]/ram:ActualAmount`, `${item}/ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge[2]/ram:ChargeIndicator`, `${item}/ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge[2]/ram:ActualAmount`),
  "BR-CO-25": inCii(remove(`${settlement}/ram:SpecifiedTradePaymentTerms`)),
  "BR-DEX-15": inInvoice(xrechnung(EXTENSION), insertAfter(`${item}/${document}/ram:LineID`, "<ram:ParentLineID>2</ram:ParentLineID>")),
  "BR-TMP-3": comparing(inInvoice(xrechnung(XRECHNUNG), text(`${item}/${prices}/ram:GrossPriceProductTradePrice/ram:BasisQuantity`, "10")), `${item}/${prices}/ram:NetPriceProductTradePrice/ram:BasisQuantity`),
  "BR-TMP-4": inInvoice(xrechnung(XRECHNUNG), insertAfter(`${supporting}/ram:Name`, "<ram:Name>Anlage 1</ram:Name>")),
  "BR-TMP-5": inInvoice(xrechnung(XRECHNUNG), insertAfter(`${supporting}/ram:AttachmentBinaryObject`, '<ram:AttachmentBinaryObject mimeCode="application/pdf" filename="anlage.pdf">JVBERi0xLjQK</ram:AttachmentBinaryObject>')),
  "BR-TMP-7": inInvoice(xrechnung(XRECHNUNG), text(`${settlement}/ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime/udt:DateTimeString`, "2026-12-31")),
  "PEPPOL-EN16931-R043-1": inInvoice(xrechnung(XRECHNUNG), text(`${settlement}/ram:SpecifiedTradeAllowanceCharge/ram:ChargeIndicator/udt:Indicator`, "0")),
  "PEPPOL-EN16931-R043-2": inInvoice(xrechnung(XRECHNUNG), text(`${item}/${prices}/ram:GrossPriceProductTradePrice/ram:AppliedTradeAllowanceCharge/ram:ChargeIndicator/udt:Indicator`, "0")),

  "PEPPOL-EN16931-R001": comparing(ex(remove("cbc:ProfileID")), "cbc:ID"),
  "PEPPOL-EN16931-R005": inInvoice(twoCurrencies, text("cbc:TaxCurrencyCode", "EUR")),
  "PEPPOL-EN16931-R008": ex(text("cbc:Note", "")),
  "PEPPOL-EN16931-R010": inInvoice(variant(...peppolAddresses), remove(`${buyer}/cbc:EndpointID`)),
  "PEPPOL-EN16931-R020": inInvoice(variant(...peppolAddresses), remove(`${seller}/cbc:EndpointID`)),
  "PEPPOL-EN16931-R040": ex(text(`${allowance}/cbc:MultiplierFactorNumeric`, "0.05")),
  "PEPPOL-EN16931-R041": ex(remove(`${allowance}/cbc:BaseAmount`)),
  "PEPPOL-EN16931-R042": ex(remove(`${allowance}/cbc:MultiplierFactorNumeric`)),
  "PEPPOL-EN16931-R043": ex(text(`${allowance}/cbc:ChargeIndicator`, "0")),
  "PEPPOL-EN16931-R044": ex(text(`${line}/cac:Price/cac:AllowanceCharge/cbc:ChargeIndicator`, "true")),
  "PEPPOL-EN16931-R046": comparing(ex(text(`${line}/cac:Price/cac:AllowanceCharge/cbc:Amount`, "10.00")), `${line}/cac:Price/cbc:PriceAmount`, `${line}/cac:Price/cac:AllowanceCharge/cbc:BaseAmount`),
  "PEPPOL-EN16931-R053": ex(swap("cac:TaxTotal", noBreakdown)),
  "PEPPOL-EN16931-R054": inInvoice(twoCurrencies, remove("cac:TaxTotal[2]")),
  "PEPPOL-EN16931-R055": inInvoice(twoCurrencies, text("cac:TaxTotal[2]/cbc:TaxAmount", "-180.00")),
  "PEPPOL-EN16931-R061": inInvoice(directDebit, remove(`${means}/cac:PaymentMandate/cbc:ID`)),
  "PEPPOL-EN16931-R101": ex(remove(`${line}/cac:DocumentReference/cbc:DocumentTypeCode`)),
  "PEPPOL-EN16931-R110": comparing(ex(text(`${line}/cac:InvoicePeriod/cbc:StartDate`, "2026-10-26")), "cac:InvoicePeriod/cbc:StartDate"),
  "PEPPOL-EN16931-R111": comparing(ex(text(`${line}/cac:InvoicePeriod/cbc:EndDate`, "2026-12-04")), "cac:InvoicePeriod/cbc:EndDate"),
  "PEPPOL-EN16931-R120": comparing(ex(text(`${line}/cbc:LineExtensionAmount`, "1080.00")), `${line}/cbc:InvoicedQuantity`, `${line}/${allowance}/cbc:ChargeIndicator`, `${line}/${allowance}/cbc:Amount`, `${line}/${charge}/cbc:ChargeIndicator`, `${line}/${charge}/cbc:Amount`, `${line}/cac:Price/cbc:PriceAmount`, `${line}/cac:Price/cbc:BaseQuantity`),
  "PEPPOL-EN16931-R121": ex(text(`${line}/cac:Price/cbc:BaseQuantity`, "0")),
  "PEPPOL-EN16931-R130": comparing(ex(attribute(`${line}/cac:Price/cbc:BaseQuantity`, "unitCode", "DAY")), `${line}/cbc:InvoicedQuantity`),
}

const ipsi = "en16931-ubl-invoice@1.3.17"
/** Only one line has the category. Everything else has the other one. */
const singleLine = (code: string, others: string) =>
  inInvoice(
    variant(
      ...[allowance, charge].map((path) => text(`${path}/cac:TaxCategory/cbc:ID`, others)),
      ...[others, code].flatMap((id, i) => [text(`${line}[${i + 1}]/cac:Item/cac:ClassifiedTaxCategory/cbc:ID`, id), text(`${subtotal}[${i + 1}]/cac:TaxCategory/cbc:ID`, id)]),
    ),
    text(`${subtotal}[2]/cac:TaxCategory/cbc:ID`, "Z"),
  )
/**
 * The rules of CII that need another example than the one in UBL, which examples-in-cii.ts translates, or that have none.
 * These are in UBL as well, unless they start from an invoice in CII.
 */
export const examplesForCii: Record<string, Example | undefined> = {
  "BR-CO-03": inInvoice(apply(xrechnung(XRECHNUNG), [insertAfter(`${settlement}/ram:ApplicableTradeTax/ram:CategoryCode`, '<ram:TaxPointDate>\n  <udt:DateString format="102">20261201</udt:DateString>\n</ram:TaxPointDate>')]), insertAfter(`${settlement}/ram:ApplicableTradeTax/ram:TaxPointDate`, "<ram:DueDateTypeCode>29</ram:DueDateTypeCode>")),
  // Only the amount of VAT states its currency.
  "BR-CL-03": ex(attribute("cac:TaxTotal/cbc:TaxAmount", "currencyID", "Euro")),
  // Only looks at allowances and charges.
  "BR-CL-17": ex(text(`${allowance}/cac:TaxCategory/cbc:ID`, "A")),
  // The reference of the mandate is in another place, too far away for the excerpt.
  "BR-DE-23-b": ex(insertAfter(`${means}/cac:PayeeFinancialAccount`, mandate.replace(/\n +<cbc:ID>MANDAT.*/, ""))),
  // Here it forbids a second amount instead of a second breakdown.
  "PEPPOL-EN16931-R053": ex(insertAfter("cac:TaxTotal", noBreakdown)),
  // The other rule is about the other tax.
  ...Object.fromEntries(Object.entries({ ...forCategory("IG", "M", "7"), ...forCategory("IP", "L", "7") }).map(([id, example]) => [id, withRules(ipsi, example)])),
  // Only reports an invoice without a mandate, a creditor identifier and an account.
  "BR-DE-25-a": inInvoice(variant(text(`${means}/cbc:PaymentMeansCode`, "10"), remove(`${means}/cac:PayeeFinancialAccount`)), text(`${means}/cbc:PaymentMeansCode`, "59")),
  // These count the entries of the lines and of the breakdown together, and so only notice a missing entry for a single line.
  "BR-S-01": singleLine("S", "L"),
  "BR-AF-01": singleLine("L", "S"),
  "BR-AG-01": singleLine("M", "S"),
  "BR-IG-01": withRules(ipsi, singleLine("M", "S")),
  "BR-IP-01": withRules(ipsi, singleLine("L", "S")),
  // Only looks at whether there is more than one entry in the breakdown.
  "BR-O-01": inInvoice(notSubject, replace(subtotal, (old) => [...old, ...old])),
  // These never report anything, because of a mistake in the official test.
  ...Object.fromEntries(["AF", "AG", "IG", "IP"].flatMap((id) => [`BR-${id}-08`, `BR-${id}-09`]).map((id) => [id, undefined])),
}

const inUbl = (...edits: Edit[]): Example => withRules("xrechnung-ubl-invoice", ex(...edits))
const inXrechnungCii = (...edits: Edit[]): Example => withRules("xrechnung-cii", inInvoice(xrechnung(XRECHNUNG), ...edits))
/** Examples of the XML Schema errors, in the order of their causes in src/lib/schema-errors.ts. */
export const schemaExamples: Record<string, ReadonlyArray<Example>> = {
  "cvc-complex-type.2.4.a": [
    inXrechnungCii(remove("rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeDelivery")),
    inUbl(swap("cbc:DueDate", "<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>"), swap("cbc:InvoiceTypeCode[2]", "<cbc:DueDate>2026-12-31</cbc:DueDate>")),
    inUbl(insertAfter("cbc:BuyerReference", "<cbc:BuyerReference>PO-4711</cbc:BuyerReference>")),
    inUbl(swap("cbc:BuyerReference", "<cbc:LeitwegID>04011000-12345-34</cbc:LeitwegID>")),
  ],
  "cvc-complex-type.2.4.b": [
    inXrechnungCii(swap("rsm:ExchangedDocument/ram:IssueDateTime", "<ram:IssueDateTime>\n</ram:IssueDateTime>")),
    inUbl(remove(`${seller}/cac:PartyTaxScheme/cac:TaxScheme`)),
  ],
  "cvc-datatype-valid.1.2.1": [
    inUbl(text("cac:LegalMonetaryTotal/cbc:PayableAmount", "1.000,00")),
    inUbl(text("cbc:IssueDate", "01.12.2026")),
    inUbl(text("cbc:DueDate", "")),
    inXrechnungCii(text(`${settlement}/ram:SpecifiedTradeAllowanceCharge/ram:ChargeIndicator/udt:Indicator`, "nein")),
  ],
  "cvc-complex-type.4": [inUbl(attribute("cac:LegalMonetaryTotal/cbc:PayableAmount", "currencyID")), inUbl(attribute(`${attachment}/cbc:EmbeddedDocumentBinaryObject`, "mimeCode"))],
  "cvc-complex-type.3.2.2": [inUbl(attribute("cbc:IssueDate", "format", "102")), inXrechnungCii(attribute(`${settlement}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TaxTotalAmount`, "currencyID"), attribute(`${settlement}/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TaxTotalAmount`, "currencyId", "EUR"))],
  "cvc-complex-type.2.3": [
    inXrechnungCii(swap("rsm:ExchangedDocument/ram:IssueDateTime", "<ram:IssueDateTime>20261201</ram:IssueDateTime>")),
    inUbl(swap(`${seller}/cac:PartyTaxScheme/cac:TaxScheme`, "<cac:TaxScheme>VAT</cac:TaxScheme>")),
  ],
  // The first line of the invoice, which has no path.
  "cvc-elt.1.a": [
    inUbl((lines) => {
      const at = lines.findIndex((l) => l.startsWith("<Invoice"))
      return { lines: lines.with(at, lines[at]!.replace("Invoice-2", "Invoice-3")), at, removed: 1, added: 1 }
    }),
  ],
}

/** The invoice without and with the mistake, and the part that a page shows. */
export const buildExample = ({ invoice, edits, compared }: Example) => {
  const wrong = apply(invoice, edits)
  const first = edits[0]!(invoice)
  if (compared) {
    const focus = (lines: Lines, count: number) => focused(lines, [{ at: first.at, to: first.at + count }, ...compared.map((path) => find(lines, path))])
    return { invoice: invoice.join("\n"), mistake: wrong.join("\n"), right: focus(invoice, first.removed), wrong: focus(wrong, first.added) }
  }
  // Later changes show as well, unless they are before the first and move its lines.
  const ats = edits.map((edit, i) => edit(apply(invoice, edits.slice(0, i))).at)
  const shown = ats.every((at) => at >= first.at) ? wrong : first.lines
  const indent = depth((first.removed ? invoice : first.lines)[first.at]!)
  // Both excerpts show the same part of the invoice.
  const short = (lines: Lines) => {
    const parent = parentOf(lines, first.at, indent)
    return parent !== undefined && parent.to - parent.from <= 15
  }
  const whole = short(invoice) && short(shown)
  return {
    invoice: invoice.join("\n"),
    mistake: wrong.join("\n"),
    right: excerpt(invoice, first.at, first.removed, indent, whole),
    wrong: excerpt(shown, first.at, first.added, indent, whole),
  }
}
