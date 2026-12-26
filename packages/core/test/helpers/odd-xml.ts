// XML that is small, or packs well, but asks for much work or memory. Used by xml-odd.test.ts.
import { readFileSync } from "node:fs"

const read = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8")
const ubl = read("en16931.ubl.xml")
const cii = read("xrechnung.cii.xml")
const LINE = /<cac:InvoiceLine>[\s\S]*?<\/cac:InvoiceLine>/.exec(ubl)![0]
const SUBTOTAL = /<cac:TaxSubtotal>[\s\S]*?<\/cac:TaxSubtotal>/.exec(ubl)![0]

const many = (count: number, f: (i: number) => string) => Array.from({ length: count }, (_, i) => f(i)).join("")
/** An invoice with this before its end, so that it is also checked by the rules. */
const inUbl = (xml: string) => ubl.replace(/<\/(\w+:)?Invoice>\s*$/, (end) => xml + end)
const inCii = (xml: string) => cii.replace(/<\/(\w+:)?CrossIndustryInvoice>\s*$/, (end) => xml + end)
/** libxml2 joins the pieces of a text only in elements that it knows. The wrong element at the end makes it look. */
const inNote = (text: string) => inUbl("<x/>").replace("<cbc:DocumentCurrencyCode", (tag) => `<cbc:Note>${text}</cbc:Note>${tag}`)
/** The rules of XRechnung reject empty elements, also in extensions, where the schema allows anything. */
const inXRechnung = (xml: string) =>
  ubl
    .replace(/(<cbc:CustomizationID[^>]*>)[^<]*/, "$1urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0")
    .replace(/<(?:\w+:)?Invoice\b[^>]*>/, (tag) => `${tag}<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent>${xml}</e:ExtensionContent></e:UBLExtension></e:UBLExtensions>`)
/** Texts of the same length that differ only at their end. */
const long = (length: number, i: number) => "n".repeat(length) + String(i).padStart(6, "0")

/** The error of each, or "ok" if it is checked to the end. "é" is left to the full parser. */
export const known: Readonly<Record<string, readonly [() => string, string]>> = {
  "a long namespace with many names": [() => inUbl(`<x xmlns="urn:${"x".repeat(9900)}">${many(20_000, (i) => `<n${i}/>`)}</x>`), "ok"],
  "a namespace that is too long": [() => `<a xmlns="urn:${"x".repeat(20_000)}">${many(5000, (i) => `<n${i}/>`)}</a>`, "name or namespace has more than 10,000 characters"],
  "many long namespaces": [() => `<a>${many(2500, (i) => `<b xmlns="urn:${long(16_400, i)}"/>`)}</a>`, "name or namespace has more"],
  "many long names": [() => `<a>${many(2500, (i) => `<${long(16_400, i)}/>`)}</a>`, "name or namespace has more"],
  "many long names in an invoice": [() => inCii(many(2500, (i) => `<${long(9900, i)}/>`)), "ok"],
  "many long names of attributes": [() => `<a ${many(2500, (i) => `${long(16_400, i)}="" `)}/>`, "name or namespace has more"],
  "many long names of attributes, for the full parser": [() => `<é ${many(2500, (i) => `${long(16_400, i)}="" `)}/>`, "name or namespace has more"],
  "attributes with a prefix that is declared last": [() => inUbl(`<x é="" ${many(20_000, (i) => `p:a${i}="" `)} xmlns:p="urn:p"/>`), "ok"],
  "attributes with a prefix each": [() => inUbl(`<x é="" ${many(20_000, (i) => `xmlns:p${i}="urn:${i}" p${i}:a="" `)}/>`), "ok"],
  "a prefix that is declared far outside": [() => inUbl(`<é xmlns:q="urn:q">${"<b>".repeat(240)}${'<a q:b=""/>'.repeat(100_000)}${"</b>".repeat(240)}</é>`), "ok"],
  "declarations on every level": [() => inUbl(`<é>${many(200, (i) => `<b ${many(50, (k) => `xmlns:p${i}x${k}="urn:p" `)}>`)}${"<c/>".repeat(200_000)}${"</b>".repeat(200)}</é>`), "ok"],
  "deep nesting": [() => "<a>".repeat(300) + "</a>".repeat(300), "nested more than 256 levels"],
  "deep nesting that never ends": [() => "<a>".repeat(5_000_000), "nested more than 256 levels"],
  "one tag with very many attributes": [() => `<a${' a=""'.repeat(18_000_000)}/>`, "more than 50,000 attributes"],
  "one tag with very many attributes, for the full parser": [() => `<é${' a=""'.repeat(18_000_000)}/>`, "more than 50,000 attributes"],
  "very many elements": [() => `<é>${"<a/>".repeat(20_000_000)}</é>`, "more than 1,500,000 tags and attributes"],
  "long values that a code list does not have": [() => ubl.replace(LINE, () => many(1500, (i) => LINE.replace(/currencyID="[^"]*/g, `currencyID="${long(18_000, i)}`))), "ok"],
  "long values that are compared with each other": [() => ubl.replace(SUBTOTAL, () => many(1500, (i) => SUBTOTAL.replace(/(<cac:TaxCategory>\s*<cbc:ID>)[^<]*/, `$1${long(18_000, i)}`))), "ok"],
  "very many wrong URIs": [() => ubl.replace("<cac:AccountingSupplierParty>", (tag) => many(150_000, (i) => `<cac:AdditionalDocumentReference><cbc:ID schemeURI="http://a#b#${i}">1</cbc:ID></cac:AdditionalDocumentReference>\n`) + tag), "ok"],
  "very many wrong dates": [() => ubl.replace("<cac:AccountingSupplierParty>", (tag) => many(150_000, () => "<cac:AdditionalDocumentReference><cbc:ID>1</cbc:ID><cbc:IssueDate>x</cbc:IssueDate></cac:AdditionalDocumentReference>\n") + tag), "ok"],
  // Only libxml2 can say what is wrong with these, and it joins the pieces of a text one by one.
  "a text of very many CDATA sections": [() => inUbl(`<x>${"a<![CDATA[b]]>".repeat(1_400_000)}</x>`), "ok"],
  "a long text of very many references": [() => inUbl(`<x>${"a".repeat(50_000_000)}${"a&#65;".repeat(1_400_000)}</x>`), "ok"],
  "a text with very many comments": [() => inUbl(`<x>${"a<!---->".repeat(1_400_000)}</x>`), "very many comments"],
  "a long text with many instructions": [() => inUbl(`<x>${"a".repeat(100_000_000)}${"a<?b?>".repeat(2000)}</x>`), "very many comments"],
  "a tag that never ends": [() => `<a ${" ".repeat(50_000_000)}`, "not well-formed"],
  "quotes that never end": [() => `<é ${`a="' `.repeat(5_000_000)}`, "not well-formed|more than 50,000 attributes"],
  "a note with comments before CDATA sections": [() => inNote("a".repeat(5_000_000) + "<!----><![CDATA[a>]]>".repeat(100_000)), "very many comments"],
  "a short note with very many comments": [() => inNote("a".repeat(200_000) + "<!---->a".repeat(70_000)), "very many comments"],
  "a note with as many comments as it may have": [() => inNote("a".repeat(5_000_000) + "<!---->a".repeat(5900)), "ok"],
  "a note of CDATA sections": [() => inNote("a".repeat(5_000_000) + "<![CDATA[a]]>b".repeat(20_000)), "ok"],
}

const NS = `xmlns:p="urn:${"x".repeat(9900)}"`
const DEEP = 190
const empty = (count: number, ns: string) => inXRechnung(`<a xmlns="${ns}">${"<a>".repeat(DEEP)}${"<b/>".repeat(count)}${"</a>".repeat(DEEP + 1)}`)
const references = (count: number, f: (i: number) => string, root = "") =>
  ubl.replace("<cac:AccountingSupplierParty>", (tag) => many(count, (i) => `<cac:AdditionalDocumentReference>${f(i)}</cac:AdditionalDocumentReference>`) + tag).replace(/<(?:\w+:)?Invoice\b/, (tag) => `${tag} ${root}`)

const CII_LINE = /<ram:IncludedSupplyChainTradeLineItem>[\s\S]*?<\/ram:IncludedSupplyChainTradeLineItem>/.exec(cii)![0]
/** The rules of this profile look codes up in lists of their own. */
const extended = (lines: string) =>
  cii.replace(/(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/, "$1urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended").replace(CII_LINE, () => lines)

/** Very many findings or much unmapped content, each with something long. They may not take more than the heap of a small server. */
export const crowded: Readonly<Record<string, () => string>> = {
  "few deep elements in a long namespace": () => empty(200, `urn:${"x".repeat(9900)}`),
  "many deep elements in a long namespace": () => empty(5000, `urn:${"x".repeat(9900)}`),
  "very many deep elements": () => empty(1_000_000, "urn:x"),
  "very many empty elements": () => inXRechnung(`<a xmlns="urn:x">${"<b/>".repeat(1_000_000)}</a>`),
  "very many texts": () => inUbl(`<a xmlns="urn:x">${"<b>1</b>".repeat(700_000)}</a>`),
  "deep texts in a long namespace": () => inUbl(`<a xmlns="urn:${"x".repeat(9900)}">${"<a>".repeat(DEEP)}${"<b>1</b>".repeat(100_000)}${"</a>".repeat(DEEP + 1)}`),
  "wrong attributes in a long namespace": () => references(1, () => `<cbc:ID ${NS} ${many(40_000, (i) => `p:a${i}="1" `)}>1</cbc:ID>`),
  "wrong attributes in a long namespace, in CII": () => cii.replace(/<ram:ID\b/, (tag) => `${tag} ${NS} ${many(40_000, (i) => `p:a${i}="1" `)}`),
  "attributes of many elements in a long namespace": () => inUbl(`<a ${NS}>${many(400_000, (i) => `<b p:a${i}="1"/>`)}</a>`),
  "wrong elements in the long namespace of the root": () => references(50_000, () => "<p:a/>", NS),
  "very many wrong elements in the long namespace of the root": () => references(100_000, () => "<p:a/>", NS),
  "wrong attributes in the long namespace of the root": () => references(50_000, () => '<cbc:ID p:a="1">1</cbc:ID>', NS),
  "very many lines without content": () => ubl.replace(LINE, () => "<cac:InvoiceLine/>".repeat(700_000)),
  "values that a list does not have": () => references(200_000, () => '<cbc:ID>1</cbc:ID><cbc:DocumentTypeCode languageID="1 2 3">1</cbc:DocumentTypeCode>'),
  "very many wrong dates": () => references(200_000, () => "<cbc:ID>1</cbc:ID><cbc:IssueDate> x </cbc:IssueDate>"),
  "codes that a ZUGFeRD list does not have": () => extended(many(1500, (i) => CII_LINE.replace(/(unitCode=")[^"]*/g, `$1${long(18_000, i)}`))),
  "one very long code in ZUGFeRD": () => extended(CII_LINE.replace(/(unitCode=")[^"]*/g, `$1${"x".repeat(25_000_000)}`)),
  "very many lines in ZUGFeRD": () => extended(CII_LINE.repeat(15_000)),
  "very many different wrong dates": () => references(100_000, (i) => `<cbc:ID>1</cbc:ID><cbc:IssueDate> 2026-02-30${i} </cbc:IssueDate>`),
}

/** As much as may be in a PDF, of the same few characters. */
const fill = (unit: string) => unit.repeat(Math.floor(99_000_000 / Buffer.byteLength(unit)))
const note = (text: string) => ubl.replace("<cbc:DocumentCurrencyCode", (tag) => `<cbc:Note>${text}</cbc:Note>${tag}`)
const attribute = (value: string) => ubl.replace("<cbc:ID>", `<cbc:ID schemeURI="${value}">`)
/** "é" is left to the full parser, and a namespace that is no URI makes libxml2 read the document written anew. */
const full = (xml: string) => xml.replace("<cbc:DocumentCurrencyCode", (tag) => `<é/>${tag}`)
const rewritten = (xml: string) => xml.replace(/<(?:\w+:)?Invoice\b/, (tag) => `${tag} xmlns:odd="a b ["`)
const category = (id: string) => ubl.replace(/(<cac:TaxCategory>\s*<cbc:ID>)[^<]*/, (_, tag: string) => tag + id)

/** One value of 100 MB in which something has to be done at every character. The memory may only depend on its size. */
export const monotonous: Readonly<Record<string, () => string | Uint8Array>> = {
  "a text of line breaks": () => note(fill("\r\n")),
  "a text of old line breaks": () => note(fill("\r")),
  "a CDATA section of line breaks": () => note(`<![CDATA[${fill("\r\n")}]]>`),
  "a comment of line breaks": () => note(`<!--${fill("\r\n")}-->`),
  "an attribute of line breaks": () => attribute(fill("\r\n")),
  "an attribute of tabs": () => attribute(fill("\t")),
  "white space between elements": () => ubl.replace("<cbc:DocumentCurrencyCode", (tag) => fill("\r\n") + tag),
  "an XML declaration of line breaks": () => ubl.replace(/^<\?xml[^>]*>/, () => `<?xml version="1.0"${fill("\r\n")}encoding="ISO-8859-1"?>`),
  "control characters in ISO-8859-1": () => Buffer.from(note("\u0085".repeat(99_000_000)).replace(/^<\?xml[^>]*>/, '<?xml version="1.0" encoding="ISO-8859-1"?>'), "latin1"),
  "a code of spaces": () => category(`S${fill("a  ")}`),
  "a code with spaces behind it": () => category(`S${fill(" ")}`),
  "a code of accented letters": () => category(fill("é ")),
  "a code of emoji": () => category(fill("😀")),
  "an IBAN of spaces": () => cii.replace(/(<ram:IBANID>)[^<]*/, (_, tag: string) => `${tag}DE${fill("a ")}`),
  "payment terms of empty lines": () => cii.replace(/(<ram:Description>)[^<]*/, (_, tag: string) => tag + fill("\n")),
  "schema locations": () => ubl.replace(/<(?:\w+:)?Invoice\b/, (tag) => `${tag} xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${fill("urn:oasis:names:specification:ubl:schema:xsd:Invoice-2 x ")}"`),
  "a text of line breaks, for the full parser": () => full(note(fill("\r\n"))),
  "an attribute of line breaks, for the full parser": () => full(ubl).replace("<é", () => `<é a="${fill("\n")}"`),
  "a text of line breaks in a file that is cut off": () => note(fill("\r\n")).slice(0, -20),
  "an attribute of line breaks in a tag that is cut off": () => ubl.slice(0, ubl.indexOf("<cbc:DocumentCurrencyCode")) + `<é a="${fill("\n")}"`,
  "an attribute of line breaks that is cut off": () => ubl.slice(0, ubl.indexOf("<cbc:DocumentCurrencyCode")) + `<é a="${fill("\n")}`,
  "an XML declaration of spaces and line breaks": () => ubl.replace(/^<\?xml[^>]*>/, () => `<?xml version="1.0"${fill(" \n")}encoding="ISO-8859-1"?>`),
  "a text of characters that XML writes differently, written anew": () => rewritten(note(`<![CDATA[${fill("<&")}]]>`)),
  "a text of line breaks, written anew": () => rewritten(note(fill("\r\n"))),
  "an attribute of quotes, written anew": () => rewritten(ubl.replace("<cbc:ID>", () => `<cbc:ID schemeURI='${fill('"')}'>`)),
}

/** Random XML from the same parts. The same seed gives the same one. */
export const oddXml = (seed: number): string => {
  let state = seed
  const r = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(...options: ReadonlyArray<T>): T => options[Math.floor(r() * options.length)]!
  /** Mostly small, sometimes up to `most`. */
  const size = (most: number) => Math.floor(Math.exp(r() * Math.log(most)))
  let left = 10_000_000
  const several = (most: number, f: (i: number) => string) => {
    const out: string[] = []
    for (let i = size(most); i > 0 && left > 0; i--) {
      out.push(f(i))
      left -= out.at(-1)!.length
    }
    return out.join("")
  }
  const name = () => {
    const base = pick("a", "b", "é", "cbc:ID", "ram:ID", "p:a", "n".repeat(size(20_000)))
    return pick(() => base, (i: number) => `${base}${i}`, (i: number) => base + String(i).padStart(6, "0"))
  }
  const value = () => pick("", "1", "19.00", "&lt;", " x ", "9".repeat(size(5000)), "n".repeat(size(30_000)))
  const attributes = () => {
    const [n, v] = [name(), value()]
    const own = pick("", "", 'xmlns:p="urn:p"', 'xmlns:ram="urn:p"', `xmlns="urn:${"x".repeat(size(20_000))}"`, `xmlns:p="urn:${"x".repeat(size(9900))}"`)
    const list = several(pick(1, 3, 30_000), (i) => pick(` ${n(i)}="${v}"`, ` xmlns:p${i}="urn:${i}" p${i}:a="${v}"`))
    return pick(`${list} ${own}`, ` ${own}${list}`)
  }
  const content = (depth: number): string => {
    const [n, a, v] = [name(), attributes(), value()]
    return pick(
      () => several(pick(10, 50_000), (i) => `<${n(i)}${a}/>`),
      () => several(pick(10, 50_000), (i) => `<${n(i)}>${v}${i}</${n(i)}>`),
      () => several(pick(10, 5000), () => pick(`${v}<!-- ${v} -->`, `<![CDATA[${v}]]>`, `<?p ${v}?>`)),
      () => {
        const levels = Math.min(size(400), Math.max(1, Math.floor(left / (a.length + n(0).length))))
        left -= levels * a.length
        const inner = depth < 3 ? content(depth + 1) : v
        return `<${n(0)}${a}>`.repeat(levels) + inner + `</${n(0)}>`.repeat(levels)
      },
      () => several(pick(3, 2000), (i) => pick(LINE, LINE, SUBTOTAL).replace(/>[^<>]*<\/cbc:(ID|Percent|Name)>/g, (_, tag: string) => `>${v}${i}</cbc:${tag}>`)),
    )()
  }
  const xml = pick(inUbl, inUbl, inCii, inXRechnung, inNote, (x: string) => `<a>${x}</a>`, (x: string) => `<é>${x}</é>`)(several(4, () => content(0)))
  return r() < 0.1 ? xml.slice(0, Math.floor(r() * xml.length)) : xml
}
