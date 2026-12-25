import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { createInvoice, type InvoiceInput } from "../src/create.ts"
import { toBase64 } from "../src/create/shared.ts"
import * as Beleglint from "../src/effect.ts"
import { compareInvoices, InputError, readInvoice, type ReadResult, type ReceivedAdjustment, type ReceivedInvoice } from "../src/read.ts"
import { fields } from "../src/read/values.ts"
import { type Element, parseXmlDocument } from "../src/xml.ts"
import { cash, directDebit, full, minimal, randomInvoice } from "./helpers/invoices.ts"
import { makePdf } from "./helpers/pdf.ts"

const SYNTAXES = ["ubl", "cii"] as const
type Syntax = (typeof SYNTAXES)[number]

const write = async (input: unknown, syntax: Syntax) => (await createInvoice(input as InvoiceInput, { syntax, validate: false })).xml
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const brief = ({ unmapped }: ReadResult) => unmapped.map((u) => [u.location, u.value, u.reason, ...(u.term ? [u.term] : [])])

/** Not in the repository: node packages/rules/scripts/sync.ts --corpus */
const CORPUS = join(import.meta.dirname, "../../conformance/corpus")
const corpus = existsSync(CORPUS)
  ? readdirSync(CORPUS, { recursive: true, encoding: "utf8" })
      .filter((name) => name.toLowerCase().endsWith(".xml"))
      .map((name) => ({ name, bytes: readFileSync(join(CORPUS, name)) }))
      // The unit tests of the rules wrap fragments of invoices in elements of their own.
      .filter(({ bytes }) => /^(?:<\?[^>]*>|<!--[^]*?-->|\s|\uFEFF)*<(?:\w+:)?(?:Invoice|CreditNote|CrossIndustryInvoice)\b/.test(bytes.toString("utf8")))
  : []

describe("create → read → create", () => {
  const same = async (input: InvoiceInput, syntax: Syntax) => {
    const created = await createInvoice(input, { syntax, validate: false })
    const { invoice, totals, unmapped } = await readInvoice(created.xml)
    expect(unmapped).toEqual([])
    expect(await write(invoice, syntax)).toBe(created.xml)
    // Amounts that createInvoice leaves out of the document are not made up.
    const written = Object.entries(created.totals).filter(([key]) => totals[key as keyof typeof totals] !== undefined || !["allowances", "charges", "prepaid", "rounding"].includes(key))
    expect(totals).toEqual(Object.fromEntries(written))
  }
  for (const syntax of SYNTAXES) {
    it.each([["minimal", minimal], ["full", full], ["direct debit", directDebit], ["cash", cash], ["account code", { ...minimal, payment: { method: "other", code: "42" } }]] as const)(`gives the same ${syntax} invoice and credit note: %s`, async (_, input) => {
      for (const typeCode of [input.typeCode ?? "380", "381"] as const) await same({ ...input, typeCode }, syntax)
    })
    it(`gives the same ${syntax} for random invoices`, async () => {
      for (let seed = 1; seed <= 500; seed++) await same(randomInvoice(seed), syntax)
    })
  }

  it("reads every field that createInvoice writes", async () => {
    const paths = (value: unknown, path = ""): string[] =>
      typeof value === "object" && value !== null && !(value instanceof Uint8Array) ? Object.entries(value).flatMap(([k, v]) => paths(v, `${path}.${k}`)) : [path]
    for (const syntax of SYNTAXES) {
      const { invoice } = await readInvoice(await write(full, syntax))
      expect(paths(invoice)).toEqual(expect.arrayContaining(paths(full)))
      expect(invoice.attachments?.[0]?.content).toEqual(full.attachments![0]!.content)
    }
  })
})

// ---------------------------------------------------------------------------------------------
// Nothing is lost. Checked with another parser and without knowing how the readers work: every value
// in the document is in the result, or is one of the few that only repeat another.

const strings = (value: unknown): string[] =>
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
const lost = (xml: string, result: ReadResult): string[] => {
  const root = parseXmlDocument(xml.replace(/^\uFEFF/, "")).documentElement!
  const reported = new Set(result.unmapped.flatMap((u) => [`${withoutPrefixes(u.location)} ${u.value}`, ...Object.entries(u.attributes ?? {}).map(([k, v]) => `${withoutPrefixes(u.location)}/@${k.replace(/^\w+:/, "")} ${v}`)]))
  const kept = new Set(strings([result.document, result.invoice, result.totals]))
  const { currency } = result.invoice
  const implied = ({ name, value, parent }: Leaf): boolean => {
    const v = value.trim()
    const sibling = (local: string) => parent.parentNode!.childNodes.find((c): c is Element => (c as Element).localName === local)?.textContent?.trim()
    if (name === "@currencyID") return v === currency
    if (name === "@format") return v === "102"
    if (name === "@schemeID") return ["VA", "FC", "SEPA"].includes(v)
    if (name === "ID") return ["VAT", "FC"].includes(v) && parent.parentNode!.nodeName.endsWith("TaxScheme")
    if (name === "TypeCode" || name === "DocumentTypeCode" || name === "PaymentMeansCode") return ["VAT", "916", "50", "59"].includes(v)
    if (name === "ChargeIndicator" || name === "Indicator") return /^(true|false|0|1)$/.test(v)
    if (name === "Percent" || name === "RateApplicablePercent") return Number(v) === 0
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

/** The same document with one value replaced by one that no field expects. */
const marked = (xml: string, index: number) => {
  let i = 0
  return xml.replace(/>([^<>]*[^<>\s][^<>]*)<\/|(\s(?!xmlns|xsi:|version|encoding|standalone)[\w:]+=")([^"]*)"/g, (all, text, attribute) => (i++ !== index ? all : text !== undefined ? ">MARK</" : `${attribute}MARK"`))
}

describe("unmapped content", () => {
  it("lets no value of a document disappear, wherever it is", async () => {
    const documents = [fixture("en16931.ubl.xml"), fixture("xrechnung.cii.xml"), ...(await Promise.all([full, directDebit, cash, { ...full, typeCode: "381" }].flatMap((i) => SYNTAXES.map((s) => write(i, s)))))]
    for (const xml of documents)
      for (let i = 0; ; i++) {
        const changed = marked(xml, i)
        if (changed === xml) break
        const { document, invoice, totals, unmapped } = await readInvoice(changed)
        const found = strings([document, invoice, totals, unmapped]).includes("MARK")
        if (!found) throw new Error(`lost: ${changed.slice(changed.indexOf("MARK") - 100, changed.indexOf("MARK") + 20)}`)
      }
  })

  it.skipIf(!corpus.length)("reads the official samples and accounts for every value", async () => {
    expect(corpus.length).toBeGreaterThan(110)
    for (const { name, bytes } of corpus) {
      const result = await readInvoice(bytes)
      expect(lost(new TextDecoder().decode(bytes), result), name).toEqual([])
    }
  })

  it("names the EN 16931 term and keeps the attributes", async () => {
    const xml = (await write(minimal, "ubl")).replace("<cbc:BuyerReference>", '<cbc:AccountingCost listID="x">4711</cbc:AccountingCost><cbc:BuyerReference>')
    expect((await readInvoice(xml)).unmapped).toEqual([{ location: "/ubl:Invoice[1]/cbc:AccountingCost[1]", value: "4711", attributes: { listID: "x" }, reason: "no-field", term: "BT-19" }])
  })

  it("reports foreign elements, text between elements and unknown attributes", async () => {
    const xml = (await write(minimal, "ubl")).replace("<cac:Delivery>", '<cac:Delivery>oops<x:y xmlns:x="urn:x" x:z="1">2</x:y>').replace("<cbc:ID>", '<cbc:ID schemeName="n">')
    expect(brief(await readInvoice(xml))).toEqual([
      ["/ubl:Invoice[1]/cbc:ID[1]/@schemeName", "n", "no-field"],
      ["/ubl:Invoice[1]/cac:Delivery[1]", expect.stringMatching(/^oops\s+$/), "no-field"],
      ["/ubl:Invoice[1]/cac:Delivery[1]/Q{urn:x}y[1]", "2", "no-field"],
    ])
  })
})

// ---------------------------------------------------------------------------------------------

/** Read `input` after changing its XML. */
const changed = async (input: InvoiceInput, syntax: Syntax, ...replacements: ReadonlyArray<readonly [string | RegExp, string]>) => {
  let xml = await write(input, syntax)
  for (const [from, to] of replacements) {
    const next = xml.replace(from, to)
    expect(next, String(from)).not.toBe(xml)
    xml = next
  }
  return readInvoice(xml)
}

// ---------------------------------------------------------------------------------------------
// Documents that are wrong in one place. Whatever the change, a field either has the value it had, or
// the value that was put in its place, or none: a value never moves to a field that means something
// else. What is not in a field is in `unmapped`.

/** Fields and their values, without the positions in lists. */
const entries = (value: unknown, path = ""): string[] =>
  value instanceof Uint8Array
    ? [`${path}=${toBase64(value)}`]
    : typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([k, v]) => entries(v, Array.isArray(value) ? path : `${path}.${k}`))
      : [`${path}=${String(value)}`]

/** Another value of the same kind, which only the position in the document tells apart. */
const other = (value: string) => {
  const v = value.trim()
  if (/^\d{4}-\d\d-\d\d$/.test(v)) return "2025-02-03"
  if (/^20\d{6}$/.test(v)) return "20250203"
  if (/^-?\d+(\.\d+)?$/.test(v)) return "7.77"
  if (v === "true" || v === "false") return v === "true" ? "false" : "true"
  if (v === "S") return "Z"
  if (v === "EUR") return "USD"
  if (/^DE\d{20}$/.test(v)) return "GB82WEST12345698765432"
  return "MARK"
}

const ELEMENT = /<([\w:]+)((?:\s[^<>]*?)?)>([^<>]*)<\/\1>/g
const CONTAINER = /<([\w:]+)>\s*<[^]*?<\/\1>/g
const ATTRIBUTE = /\s(?!xmlns|xsi:|version|encoding|standalone)([\w:]+)="([^"]*)"/g
const nil = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true"'
type Change = (m: RegExpExecArray) => readonly [replacement: string, value?: string]
const CHANGES: ReadonlyArray<readonly [name: string, places: RegExp, change: Change]> = [
  ["element removed", ELEMENT, () => [""]],
  ["element with another value", ELEMENT, ([, tag, attributes, text]) => [`<${tag}${attributes}>${other(text!)}</${tag}>`, other(text!)]],
  ["element with an unknown value", ELEMENT, ([, tag, attributes]) => [`<${tag}${attributes}>?!</${tag}>`, "?!"]],
  ["element repeated", ELEMENT, ([all]) => [all + all]],
  ["another one before", ELEMENT, ([all, tag, attributes, text]) => [`<${tag}${attributes}>${other(text!)}</${tag}>${all}`, other(text!)]],
  ["another one after", ELEMENT, ([all, tag, attributes, text]) => [`${all}<${tag}${attributes}>${other(text!)}</${tag}>`, other(text!)]],
  ["element in a value", ELEMENT, ([, tag, attributes, text]) => [`<${tag}${attributes}>${text!.slice(0, 1)}<x xmlns="">0</x>${text!.slice(1)}</${tag}>`]],
  ["value in an element", ELEMENT, ([, tag, attributes, text]) => [`<${tag}${attributes}><x xmlns="">${text}</x></${tag}>`]],
  ["value that is nil", ELEMENT, ([, tag, attributes, text]) => [`<${tag}${attributes} ${nil}>${text}</${tag}>`]],
  ["unknown element", ELEMENT, ([all]) => [`<x xmlns="">MARK</x>${all}`]],
  ["group removed", CONTAINER, () => [""]],
  ["group repeated", CONTAINER, ([all]) => [all + all]],
  ["another group before", CONTAINER, ([all]) => [all.replace(ELEMENT, (_, tag, attributes, text) => `<${tag}${attributes}>${other(text)}</${tag}>`) + all, "*"]],
  ["group that is nil", CONTAINER, ([all, tag]) => [all.replace(`<${tag}>`, `<${tag} ${nil}>`)]],
  ["attribute removed", ATTRIBUTE, () => [""]],
  ["attribute with another value", ATTRIBUTE, ([, name, value]) => [` ${name}="${other(value!)}"`, other(value!)]],
  ["unknown attribute", ATTRIBUTE, ([all]) => [`${all} mark="MARK"`]],
]

describe("documents that are wrong in one place", () => {
  const inputs: ReadonlyArray<readonly [string, InvoiceInput]> = [["full", full], ["direct debit", directDebit], ["cash", cash], ["credit note", { ...full, typeCode: "381" }]]
  const documents = SYNTAXES.flatMap((syntax) => inputs.map(([name, input]) => [`${syntax} ${name}`, () => write(input, syntax)] as const))
  documents.push(["ubl sample", async () => fixture("en16931.ubl.xml")], ["cii sample", async () => fixture("xrechnung.cii.xml")])
  /** Fields that mean something else because of the change, and rightly so. */
  const FOLLOWS: ReadonlyArray<readonly [change: RegExp, entry: RegExp]> = [
    // The method is what the code says, and without one it is "other".
    [/MeansCode|TypeCode|PaymentMeans/, /^\.invoice\.payment\.(?:method=other|code=)/],
    // EN 16931 only tells these apart by a code, whose absence has a meaning, too.
    [/<cbc:DocumentTypeCode>50</, /^\.invoice\.attachments\.id=/],
    [/schemeID="SEPA"/, /^\.invoice\.seller\.identifiers\./],
  ]
  const swapped = (entry: string) => entry.replace(/\.(allowances|charges)\./, (_, kind) => (kind === "charges" ? ".allowances." : ".charges."))
  interface Applied {
    readonly xml: string
    readonly what: string
    readonly put: ReadonlyArray<string>
  }
  const apply = (xml: string, [name, , change]: (typeof CHANGES)[number], match: RegExpExecArray): Applied => {
    const [replacement, value] = change(match)
    const put = value === "*" ? [...replacement.matchAll(ELEMENT)].map((m) => other(m[3]!)) : value === undefined ? [] : [value]
    return { xml: xml.slice(0, match.index) + replacement + xml.slice(match.index + match[0].length), what: `${name}: ${match[0]}`, put }
  }
  const mistakes = async (before: ReadonlySet<string>, changes: ReadonlyArray<Applied>): Promise<string[]> => {
    const { xml } = changes.at(-1)!
    const what = changes.map((c) => c.what).join(" + ")
    const put = new Set(changes.flatMap((c) => c.put))
    const paths = new Set([...before].map((entry) => entry.slice(0, entry.indexOf("="))))
    // The same attribute can be added twice.
    const result = await readInvoice(xml).catch((e: Error) => {
      if (!e.message.includes("duplicate attribute")) throw e
    })
    if (!result) return []
    const wrong = entries({ invoice: result.invoice, totals: result.totals }).filter((entry) => {
      const [path, value] = [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]
      if (before.has(entry) || FOLLOWS.some(([change, e]) => change.test(what) && e.test(entry))) return false
      const known = /Indicator>/.test(what) && paths.has(swapped(path)) ? swapped(path) : path
      if (known !== path && before.has(swapped(entry))) return false
      // Without a percentage that gives it, the stated amount is used.
      if (/\.(?:allowances|charges)\.amount$/.test(path) && xml.includes(`>${value}<`)) return false
      return !(paths.has(known) && (put.has(value) || put.has(value.replaceAll("-", ""))))
    })
    return [...wrong, ...lost(xml, result).map((l) => `lost ${l}`)].map((w) => `${what} → ${w}`)
  }

  it.each(documents)("never puts a value where it does not belong: %s", async (_, document) => {
    const xml = await document()
    const { invoice, totals } = await readInvoice(xml)
    const before = new Set(entries({ invoice, totals }))
    const wrong: string[] = []
    for (const change of CHANGES) for (const match of xml.matchAll(change[1])) wrong.push(...(await mistakes(before, [apply(xml, change, match)])))
    // Two changes at once, in random places. The same ones in every run.
    let seed = 1
    const pick = <A>(items: ReadonlyArray<A>): A => items[(seed = (seed * 48271) % 2147483647) % items.length]!
    for (let i = 0; i < 500; i++) {
      const applied: Applied[] = []
      for (const change of [pick(CHANGES), pick(CHANGES)]) {
        const current = applied.at(-1)?.xml ?? xml
        const matches = [...current.matchAll(change[1])]
        if (matches.length) applied.push(apply(current, change, pick(matches)))
      }
      wrong.push(...(await mistakes(before, applied)))
    }
    expect(wrong).toEqual([])
  })
})

describe("received invoices", () => {
  it("reads an invoice without any content", async () => {
    const empty = { invoice: { lines: [] }, totals: { lines: [], vatBreakdown: [] }, unmapped: [] }
    expect(await readInvoice('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>')).toEqual({ document: { source: "xml", syntax: "ubl-invoice" }, ...empty })
    expect(await readInvoice('<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/>')).toEqual({ document: { source: "xml", syntax: "ubl-creditnote" }, ...empty })
    expect(await readInvoice('<x:CrossIndustryInvoice xmlns:x="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"/>')).toEqual({ document: { source: "xml", syntax: "cii" }, ...empty })
  })

  it("states totals as they are, even if they are wrong", async () => {
    const { totals } = await changed(minimal, "ubl", [/(<cbc:PayableAmount[^>]*>)[^<]*/, "$19999.990"], [/(<cbc:LineExtensionAmount[^>]*>)1140.00(?=<\/cbc:LineExtensionAmount>\s*<cac:Item>)/, "$11.005"], [/<cbc:TaxExclusiveAmount.*/, ""])
    expect(totals).toMatchObject({ due: "9999.990", vat: "216.60", lineTotal: "1140.00", lines: [{ id: "1", net: "1.005" }] })
    expect(totals).not.toHaveProperty("net")
  })

  it("keeps amounts exact", async () => {
    const price = "12345678901234567890.123456789012345678901234567890"
    const { invoice } = await changed(minimal, "cii", [">95.00<", `> +${price} <`])
    expect(invoice.lines[0]!.unitPrice).toBe(price)
  })

  it("reports malformed dates and numbers instead of passing them on", async () => {
    const ubl = await changed(minimal, "ubl", [">2026-12-22<", ">2026-02-30<"], [">12<", ">12,5<"])
    expect(ubl.invoice).not.toHaveProperty("issueDate")
    expect(ubl.invoice.lines[0]).not.toHaveProperty("quantity")
    expect(ubl.unmapped.map((u) => [u.value, u.reason])).toEqual([["2026-02-30", "unsupported-value"], ["12,5", "unsupported-value"]])
    const cii = await changed(minimal, "cii", ['format="102">20270105', 'format="610">202701'])
    expect(cii.invoice).not.toHaveProperty("dueDate")
    expect(cii.unmapped).toMatchObject([{ value: "202701", attributes: { format: "610" }, reason: "unsupported-value" }])
  })

  it("does not mix currencies", async () => {
    const { invoice, totals, unmapped } = await changed(minimal, "ubl", [/(<cbc:PriceAmount currencyID=")EUR/, "$1USD"])
    expect(invoice.lines[0]).not.toHaveProperty("unitPrice")
    expect(totals.net).toBe("1140.00")
    expect(unmapped).toMatchObject([{ value: "95.00", attributes: { currencyID: "USD" }, reason: "conflict" }])
  })

  it("reports the currency of the amounts if the invoice does not state one", async () => {
    const { invoice, totals, unmapped } = await changed(minimal, "ubl", [/<cbc:DocumentCurrencyCode>.*/, ""])
    expect(invoice).not.toHaveProperty("currency")
    expect(totals.due).toBe("1356.60")
    expect(new Set(unmapped.map((u) => `${u.location.split("/").at(-1)} ${u.value}`))).toEqual(new Set(["@currencyID EUR"]))
  })

  it("reports the VAT in the accounting currency, in any order", async () => {
    const ubl = '<cac:TaxTotal><cbc:TaxAmount currencyID="CZK">5000.00</cbc:TaxAmount></cac:TaxTotal>'
    const cii = '<ram:TaxTotalAmount currencyID="CZK">5000.00</ram:TaxTotalAmount>'
    for (const [syntax, extra, before] of [["ubl", ubl, "<cac:TaxTotal>"], ["cii", cii, "<ram:TaxTotalAmount"], ["ubl", ubl, "<cac:LegalMonetaryTotal>"], ["cii", cii, "<ram:GrandTotalAmount>"]] as const) {
      const { totals, unmapped } = await changed(minimal, syntax, [before, extra + before])
      expect(totals.vat).toBe("216.60")
      expect(unmapped).toMatchObject([{ value: "5000.00", attributes: { currencyID: "CZK" }, reason: "no-field", term: "BT-111" }])
    }
  })

  it("uses a percentage only if it gives the stated amount", async () => {
    const discounted: InvoiceInput = { ...minimal, allowances: [{ reason: "Rabatt", percent: 5, baseAmount: "100.00", vat: { category: "S", rate: 19 } }] }
    for (const syntax of SYNTAXES) {
      expect((await changed(discounted, syntax, [">5.00<", ">5.0<"])).invoice.allowances).toEqual([{ reason: "Rabatt", percent: "5", baseAmount: "100.00", vat: { category: "S", rate: "19" } }])
      const wrong = await changed(discounted, syntax, [">5.00<", ">5.01<"])
      expect(wrong.invoice.allowances).toEqual([{ reason: "Rabatt", amount: "5.01", vat: { category: "S", rate: "19" } }])
      expect(wrong.unmapped.map((u) => [u.value, u.reason])).toEqual([["5", "conflict"], ["100.00", "conflict"]])
    }
  })

  it("gives lines the exemption reason of the breakdown, unless it is ambiguous", async () => {
    const exempt: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, vat: { category: "E", exemptionReason: "§ 19 UStG" } }] }
    const second = '<cac:TaxSubtotal><cac:TaxCategory><cbc:ID>E</cbc:ID><cbc:TaxExemptionReason>§ 4 UStG</cbc:TaxExemptionReason></cac:TaxCategory></cac:TaxSubtotal>'
    expect((await readInvoice(await write(exempt, "ubl"))).invoice.lines[0]!.vat).toEqual({ category: "E", exemptionReason: "§ 19 UStG" })
    const { invoice, totals } = await changed(exempt, "ubl", ["</cac:TaxTotal>", `${second}</cac:TaxTotal>`])
    expect(invoice.lines[0]!.vat).toEqual({ category: "E" })
    expect(totals.vatBreakdown.map((v) => v.exemptionReason)).toEqual(["§ 19 UStG", "§ 4 UStG"])
  })

  it("reports VAT categories that have no field, but states them in the breakdown", async () => {
    for (const syntax of SYNTAXES) {
      const { invoice, totals, unmapped } = await changed(minimal, syntax, [/>S</g, ">L<"])
      expect(invoice.lines[0]).not.toHaveProperty("vat")
      expect(totals.vatBreakdown).toEqual([{ category: "L", rate: "19", taxable: "1140.00", tax: "216.60" }])
      expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["L", "unsupported-value", "BT-151"], ["19", "no-field", undefined]])
    }
  })

  it("reports a rate that contradicts the category", async () => {
    const zero: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, vat: { category: "Z" } }] }
    const { invoice, unmapped } = await changed(zero, "cii", [">0<", ">7<"])
    expect(invoice.lines[0]!.vat).toEqual({ category: "Z" })
    expect(unmapped).toMatchObject([{ value: "7", reason: "conflict" }])
  })

  it("reads codes that createInvoice does not write", async () => {
    const { invoice, unmapped } = await changed(minimal, "ubl", [">380<", ">751<"], [">58<", ">42<"])
    expect(invoice).toMatchObject({ typeCode: "751", payment: { method: "transfer", code: "42", iban: "DE02120300000000202051" } })
    expect(unmapped).toEqual([])
    await expect(write(invoice, "ubl")).rejects.toThrow(/typeCode/)
  })

  it("reports what a card payment and further accounts say", async () => {
    const card = "<cac:CardAccount><cbc:PrimaryAccountNumberID>1234</cbc:PrimaryAccountNumberID><cbc:NetworkID>VISA</cbc:NetworkID></cac:CardAccount>"
    const second = "<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>AT61</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>"
    const { invoice, unmapped } = await changed(cash, "ubl", [">10<", ">48<"], ["</cbc:PaymentID>", `</cbc:PaymentID>${card}`], ["<cac:TaxTotal>", `${second}<cac:TaxTotal>`])
    expect(invoice.payment).toEqual({ method: "other", code: "48", text: "Bar bezahlt", reference: "Kasse 3" })
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["1234", "no-field", "BT-87"], ["VISA", "no-field", undefined], ["58", "repeated", undefined], ["AT61", "repeated", "BT-84"]])
  })

  it("does not take a proprietary account number for an IBAN", async () => {
    const { invoice, unmapped } = await changed(minimal, "cii", [/<ram:IBANID>[^<]*<\/ram:IBANID>/, "<ram:ProprietaryID>123456789</ram:ProprietaryID>"])
    expect(invoice.payment).toMatchObject({ method: "transfer", code: "58" })
    expect(invoice.payment).not.toHaveProperty("iban")
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["123456789", "no-field", "BT-84"]])
    const other = await changed({ ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", accountName: "Muster" } }, "cii", [">58<", ">42<"], [/ram:IBANID/g, "ram:ProprietaryID"])
    expect(other.invoice.payment).toEqual({ method: "other", code: "42" })
    expect(other.unmapped.map((u) => [u.value, u.reason])).toEqual([["DE02120300000000202051", "no-field"], ["Muster", "no-field"]])
  })

  it("does not take another tax for VAT", async () => {
    const discounted: InvoiceInput = { ...minimal, allowances: [{ reason: "Rabatt", amount: "5.00", vat: { category: "S", rate: 19 } }] }
    const scheme = "<cbc:ID>X</cbc:ID><cbc:Percent>3</cbc:Percent><cac:TaxScheme><cbc:ID>OTHER</cbc:ID></cac:TaxScheme>"
    const subtotal = `<cac:TaxSubtotal><cbc:TaxAmount currencyID="EUR">35.00</cbc:TaxAmount><cac:TaxCategory>${scheme}</cac:TaxCategory></cac:TaxSubtotal>`
    const trade = "<ram:TypeCode>OTHER</ram:TypeCode><ram:CategoryCode>X</ram:CategoryCode><ram:DueDateTypeCode>5</ram:DueDateTypeCode><ram:RateApplicablePercent>3</ram:RateApplicablePercent>"
    const before = (extra: string, tag: string) => [new RegExp(`<${tag}>`, "g"), `${extra}<${tag}>`] as const
    const changes = {
      ubl: [
        ["<cac:TaxSubtotal>", `${subtotal}<cac:TaxSubtotal>`],
        ["<cac:TaxTotal>", `<cac:TaxTotal><cbc:TaxAmount currencyID="EUR">35.00</cbc:TaxAmount>${subtotal}</cac:TaxTotal><cac:TaxTotal>`],
        before(`<cac:ClassifiedTaxCategory>${scheme}</cac:ClassifiedTaxCategory>`, "cac:ClassifiedTaxCategory"),
        [/(<cac:AllowanceCharge>[^]*?)<cac:TaxCategory>/, `$1<cac:TaxCategory>${scheme}</cac:TaxCategory><cac:TaxCategory>`],
      ],
      cii: [before(`<ram:ApplicableTradeTax>${trade}</ram:ApplicableTradeTax>`, "ram:ApplicableTradeTax"), before(`<ram:CategoryTradeTax>${trade}</ram:CategoryTradeTax>`, "ram:CategoryTradeTax")],
    } as const
    for (const syntax of SYNTAXES) {
      const plain = await readInvoice(await write(discounted, syntax))
      const { invoice, totals, unmapped } = await changed(discounted, syntax, ...changes[syntax])
      // The total includes the other tax.
      const { vat, ...others } = plain.totals
      expect({ invoice, totals }).toEqual({ invoice: plain.invoice, totals: others })
      expect(unmapped).toContainEqual(expect.objectContaining({ value: vat, reason: "conflict" }))
      expect(unmapped.filter((u) => u.value === "OTHER")).toHaveLength(syntax === "ubl" ? 4 : 3)
      expect(new Set(unmapped.filter((u) => u.value !== vat).map((u) => u.reason))).toEqual(new Set(["no-field"]))
      // The terms are about VAT: BT-151 and, in CII, BT-8.
      expect(unmapped.filter((u) => u.term)).toEqual([])
      // Not even if it is the only one.
      const only = await changed(minimal, syntax, [/>VAT</g, ">OTHER<"])
      expect(only.invoice.lines[0]).not.toHaveProperty("vat")
      expect(only.totals.vatBreakdown).toEqual([])
      expect(only.totals).not.toHaveProperty("vat")
    }
  })

  it("reports an account that contradicts the means of payment", async () => {
    for (const syntax of SYNTAXES)
      for (const code of ["10", "20", "48"]) {
        const { invoice, unmapped } = await changed({ ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", bic: "BYLADEM1001", accountName: "Muster" } }, syntax, [">58<", `>${code}<`])
        expect(invoice.payment).toEqual({ method: "other", code })
        expect(new Set(unmapped.map((u) => `${u.value} ${u.reason}`))).toEqual(new Set(["DE02120300000000202051 conflict", "BYLADEM1001 conflict", "Muster conflict"]))
      }
  })

  it("reports a price for another unit than the billed one", async () => {
    const input: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, unit: "HUR", priceBaseQuantity: 2 }] }
    for (const syntax of SYNTAXES) {
      const { invoice, unmapped } = await changed(input, syntax, [/(<\w+:Bas(?:e|is)Quantity unitCode=")HUR/, "$1KGM"])
      expect(invoice.lines[0]).toMatchObject({ unit: "HUR", quantity: "12" })
      expect(invoice.lines[0]).not.toHaveProperty("unitPrice")
      expect(invoice.lines[0]).not.toHaveProperty("priceBaseQuantity")
      expect(unmapped).toMatchObject([{ value: "95.00", reason: "conflict" }, { value: "2", attributes: { unitCode: "KGM" }, reason: "conflict" }])
    }
  })

  const PAYEE: InvoiceInput = { ...minimal, payment: { method: "transfer", code: "30", iban: "DE02120300000000202051", bic: "BYLADEM1001", accountName: "Muster" } }

  it("does not take a domestic account for an IBAN, nor its bank for a BIC", async () => {
    for (const [from, to] of [["DE02120300000000202051", "1234567"], ["DE02120300000000202051", "DE03120300000000202051"]] as const) {
      const { invoice, unmapped } = await changed(PAYEE, "ubl", [from, to], ["BYLADEM1001", "SE:BANKGIRO"])
      expect(invoice.payment).toEqual({ method: "transfer", code: "30", accountName: "Muster" })
      expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([[to, "unsupported-value", "BT-84"], ["SE:BANKGIRO", "unsupported-value", "BT-86"]])
    }
    // "BANKGIRO" has the form of a BIC, but UBL does not say that it is one.
    expect((await changed(PAYEE, "ubl", ["DE02120300000000202051", "1234567"], ["BYLADEM1001", "BANKGIRO"])).invoice.payment).not.toHaveProperty("bic")
    expect((await changed(PAYEE, "ubl", [/<cbc:ID>(?=DE0212)/, '<cbc:ID schemeID="BBAN">'])).invoice.payment).not.toHaveProperty("iban")
    const named = await changed(PAYEE, "ubl", [/<cbc:ID>(?=DE0212)/, '<cbc:ID schemeID="IBAN">'], [/<cbc:ID>(?=BYLA)/, '<cbc:ID schemeID="BIC">'])
    expect(named).toMatchObject({ invoice: { payment: PAYEE.payment }, unmapped: [] })
    for (const syntax of SYNTAXES) {
      const debtor = await changed(directDebit, syntax, ["DE02120300000000202051", "1234567"])
      expect(debtor.invoice.payment).toEqual({ method: "sepa-direct-debit", mandateId: "M-1", creditorId: "DE98ZZZ09999999999", reference: "R-1" })
      expect(debtor.unmapped).toMatchObject([{ value: "1234567", reason: "unsupported-value", term: "BT-91" }])
    }
  })

  it("takes code 42 for a transfer only with an account that is read as an IBAN", async () => {
    const read = (account: string) => changed(PAYEE, "ubl", [">30<", ' name="Konto">42<'], [/<cbc:ID>DE0212[^<]*/, account])
    expect((await read('<cbc:ID schemeID="IBAN">DE02120300000000202051')).invoice.payment).toMatchObject({ method: "transfer", code: "42", iban: "DE02120300000000202051" })
    for (const [account, reason] of [['<cbc:ID schemeID="BBAN">DE02120300000000202051', "conflict"], ["<cbc:ID>1234567", "unsupported-value"]] as const) {
      const { invoice, unmapped } = await read(account)
      expect(invoice.payment).toEqual({ method: "other", code: "42", text: "Konto" })
      expect(unmapped.map((u) => [u.reason, u.term])).toEqual([[reason, "BT-84"], ["no-field", "BT-85"], ["no-field", "BT-86"]])
    }
  })

  it("does not guess the method of payment", async () => {
    for (const syntax of SYNTAXES) {
      const code = syntax === "ubl" ? /<cbc:PaymentMeansCode>.*/ : /<ram:TypeCode>5[89]<.*/
      const debit = await changed(directDebit, syntax, [">59<", ">49<"])
      expect(debit.invoice.payment).toEqual({ method: "other", code: "49", reference: "R-1" })
      expect(debit.unmapped.map((u) => u.value).sort()).toEqual(["DE02120300000000202051", "DE98ZZZ09999999999", "M-1"])
      expect((await changed(directDebit, syntax, [code, ""])).invoice.payment).toEqual({ method: "other", reference: "R-1" })
      const transfer = await changed(minimal, syntax, [code, ""])
      expect(transfer.invoice).not.toHaveProperty("payment")
      expect(transfer.unmapped).toMatchObject([{ value: "DE02120300000000202051", reason: "no-field", term: "BT-84" }])
    }
  })

  it("does not take a total that includes another tax for the VAT", async () => {
    const ubl = '<cac:TaxSubtotal><cbc:TaxAmount currencyID="EUR">3.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cac:TaxScheme><cbc:ID>OTHER</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>'
    const cii = "<ram:ApplicableTradeTax><ram:CalculatedAmount>3.00</ram:CalculatedAmount><ram:TypeCode>OTHER</ram:TypeCode></ram:ApplicableTradeTax><ram:SpecifiedTradePaymentTerms>"
    for (const [syntax, before, after] of [["ubl", "</cac:TaxTotal>", ubl], ["cii", "<ram:SpecifiedTradePaymentTerms>", cii]] as const) {
      const { totals, unmapped } = await changed(minimal, syntax, [before, after])
      expect(totals).not.toHaveProperty("vat")
      expect(totals.vatBreakdown).toEqual([{ category: "S", rate: "19", taxable: "1140.00", tax: "216.60" }])
      expect(unmapped).toContainEqual(expect.objectContaining({ value: "216.60", reason: "conflict" }))
    }
  })

  it("finds the VAT by its currency, not by its place", async () => {
    const total = (syntax: Syntax, amount: string, currency?: string) => {
      const unit = currency ? ` currencyID="${currency}"` : ""
      return syntax === "ubl" ? `<cac:TaxTotal><cbc:TaxAmount${unit}>${amount}</cbc:TaxAmount></cac:TaxTotal>` : `<ram:TaxTotalAmount${unit}>${amount}</ram:TaxTotalAmount>`
    }
    for (const syntax of SYNTAXES) {
      const vat = async (currency: string | undefined, accounting: string | undefined, ...totals: ReadonlyArray<string>) => {
        const [tax, own, code] = syntax === "ubl" ? [/<cac:TaxTotal>[^]*<\/cac:TaxTotal>/, /<cbc:DocumentCurrencyCode>.*/, "cbc:DocumentCurrencyCode"] : [/<ram:TaxTotalAmount.*/, /<ram:InvoiceCurrencyCode>.*/, "ram:InvoiceCurrencyCode"]
        const accountingCode = syntax === "ubl" ? "cbc:TaxCurrencyCode" : "ram:TaxCurrencyCode"
        const codes = `<!-- -->${accounting ? `<${accountingCode}>${accounting}</${accountingCode}>` : ""}${currency ? `<${code}>${currency}</${code}>` : ""}`
        const result = await changed(minimal, syntax, [tax, totals.join("")], [own, codes])
        for (const amount of ["500", "400"]) expect(strings([result.totals.vat ?? [], result.unmapped]).filter((v) => v === amount).length).toBe(totals.join("").includes(amount) ? 1 : 0)
        return result.totals.vat
      }
      expect(await vat("EUR", "USD", total(syntax, "500"), total(syntax, "400", "EUR"))).toBe("400")
      expect(await vat("EUR", "USD", total(syntax, "500", "USD"), total(syntax, "400", "EUR"))).toBe("400")
      expect(await vat("EUR", "USD", total(syntax, "500", "USD"), total(syntax, "400"))).toBe("400")
      expect(await vat("EUR", undefined, total(syntax, "400"))).toBe("400")
      expect(await vat("EUR", "USD", total(syntax, "500"))).toBeUndefined()
      expect(await vat("EUR", "USD", total(syntax, "500"), total(syntax, "400"))).toBeUndefined()
      expect(await vat("EUR", undefined, total(syntax, "500", "EUR"), total(syntax, "400", "EUR"))).toBeUndefined()
      expect(await vat(undefined, "USD", total(syntax, "500", "USD"), total(syntax, "400", "EUR"))).toBeUndefined()
      expect(await vat(undefined, "USD", total(syntax, "500", "USD"))).toBeUndefined()
    }
  })

  it("does not mix currencies if the invoice does not state one", async () => {
    const discounted: InvoiceInput = { ...minimal, allowances: [{ reason: "Rabatt", percent: 10, baseAmount: "100.00", vat: { category: "S", rate: 19 } }] }
    const { invoice, totals, unmapped } = await changed(discounted, "ubl", [/<cbc:DocumentCurrencyCode>.*/, ""], [/(<cbc:BaseAmount currencyID=")EUR/, "$1USD"])
    expect(invoice.allowances).toEqual([{ reason: "Rabatt", vat: { category: "S", rate: "19" } }])
    expect(totals).toMatchObject({ lines: [{ id: "1" }] })
    expect(totals).not.toHaveProperty("due")
    expect(unmapped.map((u) => `${u.value} ${u.attributes?.["currencyID"]} ${u.reason}`)).toEqual(expect.arrayContaining(["10.00 EUR conflict", "100.00 USD conflict", "10 undefined conflict"]))
  })

  it("gives no value for an element that contains elements or is nil", async () => {
    for (const [content, reason] of [['>1<x xmlns="">2</x>3.00<', "unsupported-value"], ['><x xmlns="">-</x>13.00<', "unsupported-value"], [' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true">13.00<', "conflict"]] as const) {
      const { totals, unmapped } = await changed(minimal, "ubl", [/(<cbc:PayableAmount[^>]*)>[^<]*</, `$1${content}`])
      expect(totals).not.toHaveProperty("due")
      expect(unmapped[0]).toMatchObject({ location: expect.stringContaining("PayableAmount"), reason })
    }
    const { totals } = await changed(minimal, "ubl", [/(<cbc:PayableAmount[^>]*>)[^<]*/, "$1 1<!-- 9 -->3<![CDATA[.0]]><?x 9?>0 "])
    expect(totals.due).toBe("13.00")
  })

  it("reports attributes of XML Schema unless they say nothing", async () => {
    const xsi = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    const { unmapped } = await changed(minimal, "ubl", ["<cbc:BuyerReference>", `<cbc:AccountingCost ${xsi} xsi:nil="true"/><cbc:BuyerReference ${xsi} xsi:nil="false" xsi:schemaLocation="a b" xsi:type="x">`])
    expect(brief({ unmapped } as unknown as ReadResult)).toEqual([["/ubl:Invoice[1]/cbc:BuyerReference[1]/@xsi:type", "x", "no-field"]])
  })

  it("does not read a type that contradicts the document", async () => {
    for (const [typeCode, stated] of [["381", "380"], ["380", "381"]] as const) {
      const { invoice, unmapped } = await changed({ ...minimal, typeCode }, "ubl", [`TypeCode>${typeCode}<`, `TypeCode>${stated}<`])
      expect(invoice).not.toHaveProperty("typeCode")
      expect(unmapped).toMatchObject([{ value: stated, reason: "conflict" }])
    }
  })

  it("reads type 81, which both UBL documents may have", async () => {
    for (const typeCode of ["380", "381"] as const) expect(await changed({ ...minimal, typeCode }, "ubl", [`TypeCode>${typeCode}<`, "TypeCode>81<"])).toMatchObject({ invoice: { typeCode: "81" }, unmapped: [] })
  })

  it("says whether an adjustment without an amount was a charge", async () => {
    for (const indicator of ["true", "false"]) {
      const { invoice, unmapped } = await changed(minimal, "ubl", ["<cac:Item>", `<cac:AllowanceCharge><cbc:ChargeIndicator>${indicator}</cbc:ChargeIndicator><cbc:Amount currencyID="USD">12</cbc:Amount></cac:AllowanceCharge><cac:Item>`])
      expect(invoice.lines).toEqual((await readInvoice(await write(minimal, "ubl"))).invoice.lines)
      expect(unmapped.map((u) => [u.value, u.reason])).toEqual([[indicator, "no-field"], ["12", "conflict"]])
    }
  })

  it("has terms that are text, whatever the codes are", async () => {
    for (const code of ["constructor", "toString", "__proto__"]) {
      const { unmapped } = await changed(minimal, "cii", ["</ram:ApplicableHeaderTradeAgreement>", `<ram:AdditionalReferencedDocument><ram:IssuerAssignedID>D</ram:IssuerAssignedID><ram:TypeCode>${code}</ram:TypeCode></ram:AdditionalReferencedDocument></ram:ApplicableHeaderTradeAgreement>`])
      expect(structuredClone(unmapped)).toMatchObject([{ value: "D", reason: "no-field" }, { value: code }])
      expect(unmapped[0]).not.toHaveProperty("term")
    }
  })

  it("reports the type of an ordinary project reference", async () => {
    const { invoice, unmapped } = await changed(minimal, "ubl", ["<cac:AccountingSupplierParty>", "<cac:ProjectReference><cbc:ID>P</cbc:ID><cbc:DocumentTypeCode>999</cbc:DocumentTypeCode></cac:ProjectReference><cac:AccountingSupplierParty>"])
    expect(invoice.projectReference).toBe("P")
    expect(unmapped).toMatchObject([{ value: "999", reason: "no-field" }])
  })

  it("does not take groups and information for lines of the invoice", async () => {
    for (const [status, count] of [["DETAIL", 1], ["GROUP", 0], ["INFORMATION", 0]] as const) {
      const { invoice, totals, unmapped } = await changed(minimal, "cii", [/(<ram:LineID>1<\/ram:LineID>)/, `$1<ram:LineStatusReasonCode>${status}</ram:LineStatusReasonCode>`])
      expect([invoice.lines.length, totals.lines.length]).toEqual([count, count])
      expect(unmapped.some((u) => u.value === "95.00")).toBe(!count)
    }
  })

  it("only takes what says so for a tax number", async () => {
    for (const [scheme, taxNumber] of [["TAX", "29/815/08154"], ["VA", undefined], ["LOC", undefined]] as const) {
      const { invoice } = await changed(full, "ubl", [">FC<", `>${scheme}<`])
      expect(invoice.seller?.taxNumber).toBe(taxNumber)
      expect(invoice.seller?.vatId).toBe("DE123456789")
    }
  })

  it("does not read a price for an unknown quantity", async () => {
    const input: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, priceBaseQuantity: 2 }] }
    for (const syntax of SYNTAXES)
      for (const [from, to] of [[/(<\w+:Bas(?:e|is)Quantity[^>]*>)2</, "$1two<"], [/(<\w+:(?:Invoiced|Billed)Quantity) unitCode="HUR"/, "$1"]] as const)
        expect((await changed(input, syntax, [from, to])).invoice.lines[0]).not.toHaveProperty("unitPrice")
  })

  it("reads XML that mentions a PDF", async () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:Note>Attached as %PDF-1.7</cbc:Note></Invoice>'
    for (const input of [xml, new TextEncoder().encode(xml), new TextEncoder().encode(`\uFEFF${xml}`)]) expect((await readInvoice(input)).invoice.notes).toEqual(["Attached as %PDF-1.7"])
  })

  it("reads any prefix, and content in comments, CDATA and entities as XML means it", async () => {
    const xml = (await write(minimal, "ubl")).replace(/\bcbc\b/g, "b").replace(">RE-2026-0042<", "> RE<!-- no -->-<![CDATA[<2026>]]>&amp;1\n<")
    expect((await readInvoice(xml)).invoice.number).toBe("RE-<2026>&1")
  })

  it("reads what only the full parser reads, and the declared encoding", async () => {
    const xml = await write(full, "cii")
    const { invoice } = await readInvoice(xml)
    // Very long documents are left to the full parser.
    expect((await readInvoice(xml + " ".repeat(8_000_001))).invoice).toEqual(invoice)
    const latin1 = Buffer.from((await write(minimal, "ubl")).replace("UTF-8", "ISO-8859-1"), "latin1")
    expect((await readInvoice(latin1)).invoice.seller?.address?.line1).toBe("Hauptstraße 1")
  })

  it("reads PDFs and names their other files", async () => {
    const xml = await write(minimal, "cii")
    const bytes = new TextEncoder().encode(xml)
    const pdf = await makePdf([{ name: "terms.txt", bytes: new Uint8Array([65]) }, { name: "factur-x.xml", bytes }], { compress: true })
    const fromPdf = await readInvoice(pdf)
    const fromXml = await readInvoice(xml)
    expect(fromPdf).toEqual({ ...fromXml, document: { ...fromXml.document, source: "pdf", attachment: "factur-x.xml", otherFiles: ["terms.txt"] } })
    expect(await readInvoice(pdf.buffer as ArrayBuffer)).toEqual(fromPdf)
  })

  it("rejects what is not an invoice with an InputError", async () => {
    const pdf = await makePdf([{ name: "a.txt", bytes: new Uint8Array([65]) }])
    for (const [input, message] of [["", /./], ["hello", /./], ["<a>", /./], ["<Invoice/>", /root element/], ["<!DOCTYPE a><a/>", /DOCTYPE/], ["<a>".repeat(5000), /./], [pdf, /no invoice XML/]] as const) {
      const error = await readInvoice(input).catch((e: unknown) => e)
      expect(error, String(input).slice(0, 20)).toBeInstanceOf(InputError)
      expect((error as Error).message).toMatch(message)
    }
    expect(await Effect.runPromise(Beleglint.readInvoice("<a/>").pipe(Effect.catchTag("beleglint/InputError", () => Effect.succeed("caught"))))).toBe("caught")
    expect((await Effect.runPromise(Beleglint.readInvoice(await write(minimal, "ubl")))).invoice.number).toBe(minimal.number)
  })

  it("stays fast on hostile documents", async () => {
    const root = (content: string) => `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${content}</Invoice>`
    const n = 200_000
    const digits = "9".repeat(3_000_000)
    const start = performance.now()
    expect((await readInvoice(root("<a>1</a>".repeat(n)))).unmapped).toHaveLength(n)
    expect((await readInvoice(root("<cbc:Note>1</cbc:Note>".repeat(n)))).invoice.notes).toHaveLength(n)
    await readInvoice(root(`<cbc:ID>a${" ".repeat(3_000_000)}b</cbc:ID>`))
    await readInvoice(root(`<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>${digits}</cbc:MultiplierFactorNumeric><cbc:Amount>1</cbc:Amount><cbc:BaseAmount>${digits}</cbc:BaseAmount></cac:AllowanceCharge>`))
    await readInvoice(root("x<a>".repeat(190) + "</a>".repeat(190)))
    expect(performance.now() - start).toBeLessThan(10_000)
  })
})

describe("compareInvoices", () => {
  const convert = async (xml: string, syntax: Syntax) => {
    const before = await readInvoice(xml)
    return compareInvoices(before, await readInvoice(await write(before.invoice, syntax)))
  }
  it("finds nothing after a complete conversion", async () => {
    // CII states at most one preceding invoice.
    for (const input of [minimal, full, directDebit, cash, ...Array.from({ length: 60 }, (_, i) => randomInvoice(i + 1))])
      for (const [from, to] of [["ubl", "cii"], ["cii", "ubl"]] as const) expect(await convert(await write(input, from), to)).toEqual([])
  })

  it("finds what createInvoice fills in or calculates differently", async () => {
    const credit = await write({ ...minimal, typeCode: "381" }, "ubl")
    expect(await convert(credit.replace(/<cbc:CreditNoteTypeCode>.*/, ""), "cii")).toEqual([{ path: ["invoice", "typeCode"], after: "380" }])
    expect((await convert(credit.replace(">381<", ">380<"), "cii")).map((d) => d.path)).toEqual([["invoice", "typeCode"], ["unmapped", 0]])
    const xml = await write(minimal, "ubl")
    expect(await convert(xml.replace(/<cbc:DocumentCurrencyCode>.*/, "").replaceAll(' currencyID="EUR"', ""), "cii")).toEqual([{ path: ["invoice", "currency"], after: "EUR" }])
    const line = xml.replace(/(<cbc:LineExtensionAmount[^>]*>)1140.00(?=<\/cbc:LineExtensionAmount>\s*<cac:Item>)/, "$11141.00")
    expect(await convert(line, "cii")).toEqual([{ path: ["totals", "lines", 0, "net"], before: "1141.00", after: "1140.00" }])
  })

  it("tells a missing amount from 0, except where createInvoice leaves out a 0", async () => {
    const xml = await write({ ...minimal, prepaidAmount: "1356.60" }, "ubl")
    expect(await convert(xml.replace(/<cbc:PayableAmount.*/, ""), "cii")).toEqual([{ path: ["totals", "due"], after: "0.00" }])
    expect(await convert((await write(minimal, "ubl")).replace("<cbc:PayableAmount", '<cbc:PrepaidAmount currencyID="EUR">0.00</cbc:PrepaidAmount><cbc:PayableAmount'), "cii")).toEqual([])
    const result = await readInvoice(xml)
    const priced = { ...result, invoice: { ...result.invoice, lines: [{ ...result.invoice.lines[0]!, priceBaseQuantity: "0" }] } }
    expect(compareInvoices(result, priced)).toEqual([{ path: ["invoice", "lines", 0, "priceBaseQuantity"], after: "0" }])
  })

  it("compares the VAT breakdown in any order and names the right entry", async () => {
    const result = await readInvoice(await write(full, "ubl"))
    const { vatBreakdown } = result.totals
    const withBreakdown = (entries: typeof vatBreakdown) => ({ ...result, totals: { ...result.totals, vatBreakdown: entries } })
    expect(vatBreakdown.length).toBe(3)
    expect(compareInvoices(result, withBreakdown([...vatBreakdown].reverse()))).toEqual([])
    vatBreakdown.forEach((entry, i) => {
      expect(compareInvoices(result, withBreakdown(vatBreakdown.map((e) => (e === entry ? { ...e, tax: "0.99" } : e)).reverse()))).toEqual([{ path: ["totals", "vatBreakdown", i, "tax"], before: entry.tax, after: "0.99" }])
      expect(compareInvoices(result, withBreakdown(vatBreakdown.filter((e) => e !== entry)))).toEqual([{ path: ["totals", "vatBreakdown", i], before: entry }])
    })
    expect(compareInvoices(withBreakdown([]), result).map((d) => d.path.at(-1))).toEqual([0, 1, 2])
  })

  it("compares amounts by value and files by content", async () => {
    const result = await readInvoice(await write(full, "ubl"))
    expect(compareInvoices(result, { ...result, totals: { ...result.totals, due: `${result.totals.due}0` } })).toEqual([])
    const file = { ...result.invoice.attachments![0]!, content: new Uint8Array([1]) }
    expect(compareInvoices(result, { ...result, invoice: { ...result.invoice, attachments: [file] } }).map((d) => d.path)).toEqual([["invoice", "attachments", 0, "content"]])
  })
})

describe("types", () => {
  it("lets every field be missing, but not be a number or go unnoticed", () => {
    const empty: ReceivedInvoice = { lines: [{}] }
    const discount: ReceivedAdjustment = { amount: "1.00" }
    // @ts-expect-error amounts are strings
    const wrong: ReceivedAdjustment = { amount: 1 }
    // @ts-expect-error a field of the type is not given, so its reader was forgotten
    fields<{ a?: string; b?: string }>({ a: "1" })
    expect([empty, discount, wrong]).toHaveLength(3)
  })
})
