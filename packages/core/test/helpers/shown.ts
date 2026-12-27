// Whether the pages of a PDF from createInvoicePdf show everything that the XML says.
import { expect } from "vitest"
import { LABELS } from "../../src/pdf/labels.ts"
import { type Element, parseXmlDocument } from "../../src/xml.ts"
import type { ShownText } from "./pdf.ts"

const digits = (s: string) => s.replace(/^-/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")
const words = (s: string) => s.replace(/[\s,]/g, "")
const labels = LABELS.en
/** What stands on the page for a value, or undefined with a reason if nothing does. */
const expected = (name: string, value: string, parent: string, amounts: string, isSplit: boolean): string | undefined => {
  // With split payment, the VAT in it and the rest stand apart. They have their own test.
  if (name === "TotalPrepaidAmount" && isSplit) return undefined
  // Technical identifiers of the format and the process, for programs.
  if (parent.endsWith("ContextParameter")) return undefined
  // The content of attached files, their type, and how a date is written.
  if (name === "AttachmentBinaryObject" || name === "mimeCode" || name === "format") return undefined
  // Amounts are in the currency of the invoice, unless they name another one.
  if (name === "currencyID") return value === amounts ? undefined : value
  // Shown by the sign of the amount, or the label of the tax number.
  if (name === "Indicator" || (name === "schemeID" && /^(VA|FC|EM)$/.test(value))) return undefined
  // The rate says that it is the standard one. All taxes in an invoice are VAT.
  if ((name === "CategoryCode" && value === "S") || (name === "TypeCode" && value === "VAT")) return undefined
  // A price for one of what is billed, which it always is in these invoices.
  if ((name === "BasisQuantity" || parent === "BasisQuantity") && /^(1(\.0*)?|[A-Z]\w*)$/.test(value)) return undefined
  // createInvoice writes it because the schema wants a name.
  if (value === "Project reference") return undefined
  // Totals of zero that take nothing off and add nothing.
  if (/^(AllowanceTotalAmount|ChargeTotalAmount|TotalPrepaidAmount|RoundingAmount)$/.test(name) && Number(value) === 0) return undefined

  if (name === "TypeCode") {
    if (parent === "ExchangedDocument") return labels.types[value]!
    if (parent === "SpecifiedTradeSettlementPaymentMeans") return labels.methods[value] ?? value
    return { "50": labels.tender, "130": labels.object, "916": labels.attachments }[value] ?? value
  }
  if (name === "CountryID" || parent === "OriginTradeCountry") return new Intl.DisplayNames(["en"], { type: "region" }).of(value)!
  if (name === "DateTimeString" || name === "DateString") return `${Number(value.slice(6))} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(value.slice(4, 6)) - 1]} ${value.slice(0, 4)}`
  if (name === "unitCode") return labels.one[value] ?? labels.units[value] ?? value
  if (name === "schemeID") return ({ "0088": "GLN", "0060": "D-U-N-S", "0204": "Leitweg-ID", "0160": "GTIN" } as Record<string, string>)[value] ?? value
  if (value.includes("#SKONTO#"))
    return value.replace(/#SKONTO#TAGE=(\d+)#PROZENT=([\d.]+)(?:#BASISBETRAG=([-\d.]+))?#/g, (_, days: string, percent: string, base?: string) => labels.skonto(digits(percent), days, base && `${base} ${amounts}`))
  return /^-?\d+(\.\d+)?$/.test(value) ? digits(value) : value
}

/** For pages in English. */
export const expectAllShown = (xml: string, pages: ReadonlyArray<ReadonlyArray<ShownText>>, which: string) => {
  // Column by column, because a value may go on below, or on the next page.
  const columns = new Map<number, string>()
  for (const { text, x } of pages.flat()) columns.set(x, (columns.get(x) ?? "") + text)
  const shown = words(`${[...columns.values()].join("|")}|${pages.flat().map((p) => p.text).join("")}`)
  const doc = parseXmlDocument(xml)
  const amounts = /<ram:InvoiceCurrencyCode>(\w+)/.exec(xml)![1]!
  const check = (name: string, value: string, parent: string) => {
    const text = value.trim() && expected(name, value.trim(), parent, amounts, xml.includes("<ram:CategoryCode>B<"))
    if (text) expect(shown, `${parent}/${name} of ${which}`).toContain(words(text))
  }
  /** The discount of EXTENDED as createInvoice writes it: in fields, and the same as text. The page has it once, in words. */
  const discount = (term: Element) => {
    const at = term.children.find((c) => c.localName === "ApplicableTradePaymentDiscountTerms")!
    const of = (name: string) => at.children.find((c) => c.localName === name)!.textContent!.trim()
    const [percent, days, base, amount, issued] = [of("CalculationPercent"), of("BasisPeriodMeasure"), of("BasisAmount"), of("ActualDiscountAmount"), of("BasisDateTime")]
    const until = new Date(Date.UTC(Number(issued.slice(0, 4)), Number(issued.slice(4, 6)) - 1, Number(issued.slice(6)) + Number(days))).toISOString().slice(0, 10).replaceAll("-", "")
    const isPartial = !new RegExp(`<ram:DuePayableAmount>${base.replace(".", "\\.")}<`).test(xml)
    const text = `${digits(percent)} % discount${isPartial ? ` on ${base} ${amounts}` : ""} for payment by ${expected("DateTimeString", until, "", amounts, false)} (${amount} ${amounts})`
    expect(shown.replaceAll("−", "-"), `discount of ${which}`).toContain(words(text))
  }
  const visit = (e: Element, parent = "") => {
    if (e.localName === "SpecifiedTradePaymentTerms" && e.children.some((c) => c.localName === "ApplicableTradePaymentDiscountTerms")) return discount(e)
    for (const a of e.attributes) if (a.prefix !== "xmlns") check(a.localName, a.value, e.localName)
    if (e.children.length) return e.children.forEach((c) => visit(c, e.localName))
    check(e.localName, e.textContent!, parent)
  }
  visit(doc.documentElement as unknown as Element)
}
