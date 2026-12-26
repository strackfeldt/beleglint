// Invoices for single rules of the ZUGFeRD profiles that neither the samples nor the mutants break:
// for those, several things must be so at the same time. Each starts from a mutant that has nearly every
// element of its profile. Its other faults do not matter, since every rule reports on its own.
import type { Document, Element } from "slimdom"
import type { CorpusItem } from "../corpus.ts"
import { parse, serialize } from "./mutate.ts"

/** The elements at the end of a path, for example `SellerTradeParty/ID`. */
const at = (doc: Document, path: string): Element[] => {
  const names = path.split("/").reverse()
  return (doc.getElementsByTagName("*") as Element[]).filter((e) => {
    let node: Element | null = e
    return names.every((n) => {
      const is = node?.localName === n
      node = node?.parentElement ?? null
      return is
    })
  })
}
type Edit = (doc: Document) => void
const set = (path: string, value: string): Edit => (doc) => at(doc, path).forEach((e) => (e.textContent = value))
const attribute = (path: string, name: string, value: string): Edit => (doc) => at(doc, path).forEach((e) => e.setAttribute(name, value))
const remove = (path: string): Edit => (doc) => at(doc, path).forEach((e) => e.parentNode?.removeChild(e))
/** Adds copies until each parent has `n`, and leaves no more than that. */
const times = (path: string, n: number): Edit => (doc) => {
  for (const parent of new Set(at(doc, path).map((e) => e.parentElement!))) {
    const all = parent.children.filter((c) => c.localName === path.split("/").at(-1))
    for (const e of all.slice(n)) parent.removeChild(e)
    for (let i = all.length; i < n; i++) parent.insertBefore(all[0]!.cloneNode(true), all[0]!)
  }
}
const nth = (path: string, i: number, change: (e: Element) => void): Edit => (doc) => {
  const e = at(doc, path)[i]
  if (!e) throw new Error(`there is no ${path} number ${i}`)
  change(e)
}
const child = (e: Element, path: string) => path.split("/").reduce((p, name) => p.children.find((c) => c.localName === name)!, e)
const categories = (header: string, line: string, allowance: string): Edit[] => [
  set("ApplicableHeaderTradeSettlement/ApplicableTradeTax/CategoryCode", header),
  set("SpecifiedLineTradeSettlement/ApplicableTradeTax/CategoryCode", line),
  set("CategoryTradeTax/CategoryCode", allowance),
]
/** Amounts in the accounting currency, for which the schema has a second place. */
const secondCurrency = (sum: string, code: string): Edit[] => [
  set("InvoiceCurrencyCode", "EUR"),
  set("TaxCurrencyCode", code),
  times(`${sum}/TaxTotalAmount`, 2),
  attribute(`${sum}/TaxTotalAmount`, "currencyID", code),
]
const HEADER = "SpecifiedTradeSettlementHeaderMonetarySummation"
const LINE = "SpecifiedTradeSettlementLineMonetarySummation"

const FROM_BASIC_WL: Readonly<Record<string, ReadonlyArray<Edit>>> = {
  // The indicator may also be written as a number, which these rules do not count as either.
  "indicator-1": [set("ChargeIndicator/Indicator", "1")],
  "transfer-without-account": [set("SpecifiedTradeSettlementPaymentMeans/TypeCode", "30"), remove("PayeePartyCreditorFinancialAccount")],
  "transfer-to-one": [set("SpecifiedTradeSettlementPaymentMeans/TypeCode", "30"), remove("PayeePartyCreditorFinancialAccount/ProprietaryID")],
  "not-subject": [...categories("O", "O", "O"), remove("RateApplicablePercent")],
  "transfer-to-blank": [set("SpecifiedTradeSettlementPaymentMeans/TypeCode", "58"), set("PayeePartyCreditorFinancialAccount/IBANID", " "), set("PayeePartyCreditorFinancialAccount/ProprietaryID", "")],
  "two-means": [times("SpecifiedTradeSettlementPaymentMeans", 2), nth("SpecifiedTradeSettlementPaymentMeans/TypeCode", 0, (e) => (e.textContent = "30")), nth("SpecifiedTradeSettlementPaymentMeans/TypeCode", 1, (e) => (e.textContent = "58"))],
  "currency-twice": secondCurrency(HEADER, "USD"),
  "currency-unknown": secondCurrency(HEADER, "ZZZ"),
  ...Object.fromEntries(["L", "M"].map((c) => [`negative-rate-${c}`, [...categories(c, c, c), set("CategoryTradeTax/RateApplicablePercent", "-1"), set("ApplicableTradeTax/RateApplicablePercent", "7")]])),
  "not-subject-and-other": [...categories("O", "S", "S"), times("ApplicableHeaderTradeSettlement/ApplicableTradeTax", 2), nth("ApplicableHeaderTradeSettlement/ApplicableTradeTax/CategoryCode", 1, (e) => (e.textContent = "S"))],
  "two-tax-numbers": [times("SellerTradeParty/SpecifiedTaxRegistration", 2), attribute("SellerTradeParty/SpecifiedTaxRegistration/ID", "schemeID", "FC")],
}
const FROM_BASIC: typeof FROM_BASIC_WL = {
  ...FROM_BASIC_WL,
  ...Object.fromEntries(["L", "M"].map((c) => [`wrong-basis-${c}`, [...categories(c, c, c), set("RateApplicablePercent", "7"), set("ApplicableHeaderTradeSettlement/ApplicableTradeTax/BasisAmount", "12345.67")]])),
  "category-only-in-lines": categories("S", "L", "L"),
}
const documents = "ApplicableHeaderTradeAgreement/AdditionalReferencedDocument"
const parties = ["SpecifiedLineTradeAgreement/ItemSellerTradeParty", "SpecifiedTradeProduct/ManufacturerTradeParty"].map((p) => `${p}/SpecifiedTaxRegistration`)
const EXTENDED: typeof FROM_BASIC_WL = {
  ...FROM_BASIC,
  ...Object.fromEntries(["AE", "K", "G", "L"].map((c) => [`category-${c}-only-in-lines`, categories("S", c, c)])),
  "split-payment-and-standard": categories("B", "S", "S"),
  ...Object.fromEntries(
    ["130", "50", "916"].map((code) => [
      `document-${code}`,
      [
        times(documents, 1),
        set(`${documents}/TypeCode`, code),
        set(`${documents}/ReferenceTypeCode`, "ZZZ"),
        attribute(`${documents}/IssuerAssignedID`, "schemeID", "x"),
        attribute(`${documents}/URIID`, "schemeID", "x"),
        attribute(`${documents}/FormattedIssueDateTime/DateTimeString`, "format", "999"),
      ],
    ]),
  ),
  ...Object.fromEntries(["130", "50", "916"].map((code) => [`document-${code}-date`, [times(documents, 1), set(`${documents}/TypeCode`, code), attribute(`${documents}/FormattedIssueDateTime/DateTimeString`, "format", "102")]])),
  "reason-code-unknown": [set("ChargeIndicator/Indicator", "true"), set("ReasonCode", "ZZZ"), attribute("ReasonCode", "listID", "5153"), attribute("BasisQuantity", "unitCode", "ZZZ")],
  "reason-code-known": [set("ChargeIndicator/Indicator", "true"), set("ReasonCode", "AAA"), attribute("ReasonCode", "listID", "5153")],
  "characteristic-known": [set("ApplicableProductCharacteristic/TypeCode", "COLOR_TEXT"), attribute("ApplicableProductCharacteristic/TypeCode", "listID", "FACTUR-X")],
  "line-currency-twice": secondCurrency(LINE, "USD"),
  "line-currency-unknown": secondCurrency(LINE, "ZZZ"),
  ...Object.fromEntries(["VA", "FC"].map((scheme) => [`two-registrations-${scheme}`, parties.flatMap((p) => [times(p, 2), attribute(`${p}/ID`, "schemeID", scheme)])])),
  "card-number": [set("ApplicableTradeSettlementFinancialCard/ID", "12345678901")],
  "note-without-text": [remove("AssociatedDocumentLineDocument/IncludedNote/Content"), remove("AssociatedDocumentLineDocument/IncludedNote/ContentCode")],
  "date-and-time": [attribute("DateTimeString", "format", "205"), set("DateTimeString", "202601022359")],
  "no-date-and-time": [attribute("DateTimeString", "format", "205"), set("DateTimeString", "202601022460")],
  // The inner group has no sum, but the outer one has.
  groups: [
    times("IncludedSupplyChainTradeLineItem", 2),
    set("LineStatusReasonCode", "GROUP"),
    ...[0, 1].map((i) => nth("IncludedSupplyChainTradeLineItem", i, (e) => {
      const of = (path: string) => child(e, `AssociatedDocumentLineDocument/${path}`)
      of("LineID").textContent = String(i + 1)
      of("ParentLineID").textContent = String(i)
      const sum = child(e, `SpecifiedLineTradeSettlement/${LINE}`)
      if (i === 1) sum.removeChild(child(sum, "LineTotalAmount"))
    })),
  ],
}
/** What the schema of MINIMUM wants to be empty, and what is still, or no longer, empty. */
const delivery = (add: (doc: Document) => Array<{ nodeType: number }>): Edit => (doc) => at(doc, "ApplicableHeaderTradeDelivery").forEach((e) => e.replaceChildren(...(add(doc) as Element[])))
const MINIMUM: typeof FROM_BASIC_WL = {
  "empty-comment": [delivery((doc) => [doc.createComment(" ")])],
  "empty-instruction": [delivery((doc) => [doc.createProcessingInstruction("a", "b")])],
  "empty-cdata": [delivery((doc) => [doc.createCDATASection("")])],
  "not-empty-space": [delivery((doc) => [doc.createTextNode(" ")])],
  "not-empty-line": [delivery((doc) => [doc.createTextNode("\n")])],
  "not-empty-cdata": [delivery((doc) => [doc.createCDATASection(" ")])],
  "not-empty-comment": [delivery((doc) => [doc.createTextNode(" "), doc.createComment("x")])],
}

/** @param mutants those of mutated-zugferd/ */
export const zugferdCases = (mutants: ReadonlyArray<CorpusItem>): CorpusItem[] =>
  Object.entries({ "zugferd-minimum": MINIMUM, "zugferd-basic-wl": FROM_BASIC_WL, "zugferd-basic": FROM_BASIC, "zugferd-extended": EXTENDED }).flatMap(([profile, cases]) => {
    const base = mutants.find((i) => new RegExp(`/${profile}-\\d+-${profile === "zugferd-minimum" ? "category" : "tax"}-L\\.`).test(i.name))
    if (!base) throw new Error(`there is no mutant of ${profile} with every element`)
    const xml = new TextDecoder().decode(base.bytes)
    return Object.entries(cases).map(([name, edits]) => {
      const doc = parse(xml)
      for (const edit of edits) edit(doc)
      return { name: `cases/${profile}/${name}`, origin: "targeted" as const, bytes: new TextEncoder().encode(serialize(doc)) }
    })
  })
