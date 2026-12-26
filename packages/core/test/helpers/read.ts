// How the tests of readInvoice write documents and look for what got lost.
import { readFileSync } from "node:fs"
import { createInvoice, type CoreInvoiceInput } from "../../src/create.ts"
import { toBase64 } from "../../src/create/shared.ts"
import type { ReadResult } from "../../src/read.ts"
import { type Element, parseXmlDocument } from "../../src/xml.ts"

export const SYNTAXES = ["ubl", "cii"] as const
export type Syntax = (typeof SYNTAXES)[number]

/** `input` is unknown because received invoices can lack anything; createInvoice checks it. */
export const write = async (input: unknown, syntax: Syntax, profile: "xrechnung" | "en16931" | "extended" = "xrechnung") =>
  (await createInvoice<"en16931">(input as CoreInvoiceInput, { syntax, validate: false, profile: profile as "en16931" })).xml
export const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8")

// Checked with another parser and without knowing how the readers work: every value in the document is
// in the result, or is one of the few that only repeat another.

export const strings = (value: unknown): string[] =>
  value instanceof Uint8Array ? [toBase64(value)] : typeof value === "object" && value !== null ? Object.values(value).flatMap(strings) : typeof value === "string" ? [value] : []

interface Leaf {
  readonly location: string
  readonly name: string
  readonly value: string
  /** Element or attribute, to change it. */
  readonly parent: Element
}
const leaves = (element: Element, location: string): Leaf[] => {
  const count = new Map<string, number>()
  const own = element.childNodes.filter((c) => c.nodeType === 3).map((c) => c.nodeValue).join("")
  return [
    ...(own.trim() ? [{ location, name: element.localName, value: own, parent: element }] : []),
    ...element.attributes
      .filter((a) => !a.name.startsWith("xmlns") && a.prefix !== "xsi" && a.value.trim())
      .map((a) => ({ location: `${location}/@${a.localName}`, name: `@${a.localName}`, value: a.value, parent: element })),
    ...element.children.flatMap((child) => {
      const n = (count.get(child.localName) ?? 0) + 1
      count.set(child.localName, n)
      return leaves(child, `${location}/${child.localName}[${n}]`)
    }),
  ]
}
const withoutPrefixes = (location: string) => location.replace(/(?<=[/@])(?:\w+:|Q\{[^}]*\})/g, "")

/** Values of the document that are nowhere in the result. */
export const lost = (xml: string, result: ReadResult): string[] => {
  const root = parseXmlDocument(xml.replace(/^\uFEFF/, "")).documentElement!
  const reported = new Set(result.unmapped.flatMap((u) => [`${withoutPrefixes(u.location)} ${u.value}`, ...Object.entries(u.attributes ?? {}).map(([k, v]) => `${withoutPrefixes(u.location)}/@${k.replace(/^\w+:/, "")} ${v}`)]))
  const kept = new Set(strings([result.document, result.invoice, result.totals]))
  const { currency, taxCurrency } = result.invoice
  const isPeppol = result.document.specificationId?.includes("peppol.eu:2017:poacc:billing:3.0") ?? false
  /** Whether each line about Skonto is a discount, and the others are the payment terms. */
  const isDiscounted = (value: string): boolean => {
    const all = value.split("\n")
    const discounts = all.filter((l) => l.startsWith("#SKONTO#"))
    const isKnown = (l: string) =>
      result.invoice.paymentDiscounts?.some((d) => {
        const [days, percent, base] = ["TAGE", "PROZENT", "BASISBETRAG"].map((key) => new RegExp(`#${key}=([^#]*)`).exec(l)?.[1])
        return d.days === days && Number(d.percent) === Number(percent) && (base === undefined || Number(d.baseAmount) === Number(base))
      })
    return discounts.length > 0 && discounts.every(isKnown) && all.filter((l) => l.trim() && !discounts.includes(l)).every((l) => result.invoice.paymentTerms?.includes(l.trimEnd()))
  }
  const implied = ({ name, value, parent }: Leaf): boolean => {
    const v = value.trim()
    const sibling = (local: string) => parent.parentNode!.childNodes.find((c): c is Element => (c as Element).localName === local)?.textContent?.trim()
    if (name === "@currencyID") return v === currency || v === taxCurrency?.currency
    if (name === "@format") return v === "102"
    if (name === "@unitCode" && parent.localName === "BasisPeriodMeasure") return v === "DAY"
    if (name === "@schemeID") return ["VA", "FC", "SEPA"].includes(v)
    if (name === "ID") return ["VAT", "FC", ...(isPeppol ? ["TAX"] : [])].includes(v) && parent.parentNode!.nodeName.endsWith("TaxScheme")
    if (name === "TypeCode" || name === "DocumentTypeCode" || name === "PaymentMeansCode") return ["VAT", "916", "50", "130"].includes(v)
    if (name === "ChargeIndicator" || name === "Indicator") return /^(true|false|0|1)$/.test(v)
    if (name === "Percent" || name === "RateApplicablePercent") return Number(v) === 0
    if (name === "NetworkID") return v === "NA"
    // The event that makes the VAT due.
    if (name === "DescriptionCode") return kept.has({ 3: "issue", 35: "delivery", 432: "payment" }[v]!)
    if (name === "DueDateTypeCode") return kept.has({ 5: "issue", 29: "delivery", 72: "payment" }[v]!)
    if ((name === "Note" || name === "Description") && (isDiscounted(value) || (result.invoice.paymentTerms?.includes(v) ?? false))) return true
    // EXTENDED states what a discount comes to, and from when its days count: both follow from the rest.
    if (name === "DateTimeString" && parent.parentNode!.nodeName.endsWith("BasisDateTime")) return result.invoice.paymentDiscounts !== undefined
    // UBL has the subject of a note before its text.
    if (name === "Note") return v.startsWith("#") && kept.has(v.slice(1, 4)) && kept.has(value.replace(/^\s*#...#/, ""))
    if (name === "Name") return v === "Project reference"
    // The amount that a percentage gives.
    const base = sibling(name === "Amount" ? "BaseAmount" : "BasisAmount")
    const percent = sibling(name === "Amount" ? "MultiplierFactorNumeric" : "CalculationPercent")
    return (name === "Amount" || name === "ActualAmount") && Math.abs((Number(base) * Number(percent)) / 100 - Number(v)) < 0.0051
  }
  const plain = (v: string) => [v, v.trim(), v.replace(/\s/g, ""), v.trim().replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3"), v.trim().replace(/^\+/, "").replace(/^(-?)\./, "$10.").replace(/\.$/, "")]
  return leaves(root, `/${root.localName}[1]`)
    .filter((leaf) => !reported.has(`${leaf.location} ${leaf.value}`) && !plain(leaf.value).some((v) => kept.has(v)) && !implied(leaf))
    .map((leaf) => `${leaf.location} ${leaf.value.slice(0, 80)}`)
}
