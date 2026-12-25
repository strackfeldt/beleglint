import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { createInvoice, type InvoiceInput } from "../src/create.ts"
import { toBase64 } from "../src/create/shared.ts"
import * as Beleglint from "../src/effect.ts"
import { InputError, readInvoice, type ReadResult, type ReceivedAdjustment, type ReceivedInvoice } from "../src/read.ts"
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
    it.each([["minimal", minimal], ["full", full], ["direct debit", directDebit], ["cash", cash]])(`gives the same ${syntax} invoice and credit note: %s`, async (_, input) => {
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
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["1234", "no-field", "BT-87"], ["VISA", "no-field", undefined], ["58", "repeated", undefined], ["AT61", "repeated", undefined]])
  })

  it("does not take a proprietary account number for an IBAN", async () => {
    const { invoice, unmapped } = await changed(minimal, "cii", [/<ram:IBANID>[^<]*<\/ram:IBANID>/, "<ram:ProprietaryID>123456789</ram:ProprietaryID>"])
    expect(invoice.payment).toMatchObject({ method: "transfer", code: "58" })
    expect(invoice.payment).not.toHaveProperty("iban")
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["123456789", "no-field", "BT-84"]])
    // Without an IBAN, code 42 is no transfer for createInvoice, but nothing contradicts the account either.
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
      expect({ invoice, totals }).toEqual({ invoice: plain.invoice, totals: plain.totals })
      expect(unmapped.filter((u) => u.value === "OTHER")).toHaveLength(syntax === "ubl" ? 4 : 3)
      expect(new Set(unmapped.map((u) => u.reason))).toEqual(new Set(["no-field"]))
      // The terms are about VAT: BT-151 and, in CII, BT-8.
      expect(unmapped.filter((u) => u.term)).toEqual([])
      // Not even if it is the only one.
      const only = await changed(minimal, syntax, [/>VAT</g, ">OTHER<"])
      expect(only.invoice.lines[0]).not.toHaveProperty("vat")
      expect(only.totals.vatBreakdown).toEqual([])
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
