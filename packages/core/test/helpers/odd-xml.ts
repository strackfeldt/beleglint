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
  "one tag with very many attributes": [() => `<a${' a=""'.repeat(18_000_000)}/>`, "more than 1,500,000 tags and attributes"],
  "one tag with very many attributes, for the full parser": [() => `<é${' a=""'.repeat(18_000_000)}/>`, "more than 1,500,000 tags and attributes"],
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
  "quotes that never end": [() => `<é ${`a="' `.repeat(5_000_000)}`, "not well-formed|tags and attributes"],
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
    const own = pick("", "", 'xmlns:p="urn:p"', 'xmlns:ram="urn:p"', `xmlns="urn:${"x".repeat(size(20_000))}"`)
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
  const xml = pick(inUbl, inUbl, inCii, (x: string) => `<a>${x}</a>`, (x: string) => `<é>${x}</é>`)(several(4, () => content(0)))
  return r() < 0.1 ? xml.slice(0, Math.floor(r() * xml.length)) : xml
}
