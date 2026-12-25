// Structural mutations of invoice XML (syntax-agnostic, DOM level).
//
// Mutations target what business rules check: presence (delete / duplicate / graft an element
// from a donor document), values (code lists, dates, amounts ± 1 cent, identifiers, empty text)
// and attributes (scheme / currency / unit codes). Most mutants stay XSD-valid, so the Schematron
// steps run. Deterministic for a given random source.
import { DATES, NUMBERS, TEXTS } from "./values.ts"
import { Element, parseXmlDocument, serializeToWellFormedString, type Document, type Node } from "slimdom"

export type Random = () => number

/** mulberry32: small, fast, seedable. */
export const seeded = (seed: number): Random => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <A>(rnd: Random, xs: ReadonlyArray<A>): A => xs[Math.floor(rnd() * xs.length)]!

/** Values that business rules and code lists care about. */
const VALUES = [
  "", " ", "0", "0.00", "-1", "-0.01", "1.001", "100", "abc", "XX", "ZZZ", "XXX",
  // VAT categories, rates, exemption codes
  "S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B", "19", "7", "0", "VATEX-EU-79-C", "VATEX-EU-132", "VATEX-EU-AE", "VATEX-EU-IC", "VATEX-EU-G", "VATEX-EU-O", "VATEX-FR-FRANCHISE",
  // document types, payment means, allowance reasons
  "380", "381", "384", "389", "326", "875", "876", "877", "751", "71", "30", "31", "42", "48", "49", "54", "55", "57", "58", "59", "68", "97", "ZZZ", "1", "10", "95", "100", "102", "104", "AA", "ABL", "ADR", "FC",
  // currencies, countries, units, schemes
  "EUR", "USD", "SEK", "DE", "AT", "FR", "GB", "XI", "IT", "EL", "GR", "ES", "C62", "H87", "HUR", "XPP", "EA", "VA", "FC", "EM", "0088", "0204", "9930", "9958", "SEPA",
  // identifiers, dates, specification identifiers
  "DE123456789", "ATU12345678", "FR12345678901", "DE89370400440532013000", "DE00370400440532013000", "INVALIDIBAN", "info@example.com", "not-an-email", "04011000-12345-34",
  "2026-02-30", "2025-01-01", "2030-12-31", "20250101", "2025-1-1",
  "urn:cen.eu:en16931:2017", "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0", "urn:cen.eu:en16931:2017#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0",
  "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0",
]
const ATTR_VALUES = ["", "EUR", "USD", "XXX", "C62", "ZZZ", "VA", "FC", "EM", "0088", "0204", "9930", "SEPA", "102", "610", "203", "true", "x"]

const elements = (doc: Document): Element[] => {
  const out: Element[] = []
  const walk = (n: Node) => {
    for (const c of n.childNodes) if (c instanceof Element) (out.push(c), walk(c))
  }
  walk(doc)
  return out
}
const isLeaf = (e: Element) => e.children.length === 0
const path = (e: Element): string => (e.parentElement ? `${path(e.parentElement)}/${e.localName}` : e.localName)

const amountLike = /^-?\d+(\.\d+)?$/

export interface Mutation {
  readonly kind: string
  readonly path: string
  readonly detail?: string
}

/**
 * Apply one random mutation to `doc` (in place). `donors` are parsed documents of the same syntax
 * from which elements can be grafted. Returns undefined if nothing applicable was found.
 */
export const mutateOnce = (doc: Document, rnd: Random, donors: ReadonlyArray<Document>): Mutation | undefined => {
  const els = elements(doc).filter((e) => e !== doc.documentElement)
  if (els.length === 0) return undefined
  const r = rnd()
  if (r < 0.18) {
    const e = pick(rnd, els)
    e.parentNode!.removeChild(e)
    return { kind: "delete", path: path(e) }
  }
  if (r < 0.28) {
    const e = pick(rnd, els)
    e.parentNode!.insertBefore(e.cloneNode(true), e.nextSibling)
    return { kind: "duplicate", path: path(e) }
  }
  if (r < 0.5 && donors.length) {
    // Graft: an element from a donor whose parent path exists here, placed next to a same-named
    // sibling or before the first following sibling (by donor order) that exists here.
    const donor = pick(rnd, donors)
    const cand = elements(donor).filter((e) => e.parentElement && e.parentElement !== donor.documentElement?.parentElement)
    for (let attempt = 0; attempt < 8 && cand.length; attempt++) {
      const d = pick(rnd, cand)
      const parentPath = path(d.parentElement!)
      const parents = els.filter((e) => path(e) === parentPath).concat(path(doc.documentElement!) === parentPath ? [doc.documentElement!] : [])
      if (!parents.length) continue
      const parent = pick(rnd, parents)
      const copy = doc.importNode(d, true)
      const same = parent.children.filter((c) => c.localName === d.localName && c.namespaceURI === d.namespaceURI)
      if (same.length) {
        const last = same[same.length - 1]!
        parent.insertBefore(copy, last.nextSibling)
      } else {
        let ref: Node | null = null
        for (let s = d.nextElementSibling; s && !ref; s = s.nextElementSibling) ref = parent.children.find((c) => c.localName === s!.localName && c.namespaceURI === s!.namespaceURI) ?? null
        parent.insertBefore(copy, ref)
      }
      return { kind: "graft", path: path(copy) }
    }
    return undefined
  }
  const leaves = els.filter(isLeaf)
  if (r < 0.62) {
    // Amount / quantity perturbation.
    const nums = leaves.filter((e) => amountLike.test(e.textContent?.trim() ?? ""))
    if (!nums.length) return undefined
    const e = pick(rnd, nums)
    const v = e.textContent!.trim()
    const dec = v.includes(".") ? v.split(".")[1]!.length : 0
    const step = dec ? 10 ** -dec : 1
    const n = Number(v)
    if (rnd() < 0.3) {
      const [label, change] = pick(rnd, NUMBERS)
      e.textContent = change(v)
      return { kind: "number", path: path(e), detail: `${v} → ${label}` }
    }
    const choice = pick(rnd, [n + step, n - step, -n, n * 2, 0])
    e.textContent = choice.toFixed(dec)
    return { kind: "number", path: path(e), detail: `${v} → ${e.textContent}` }
  }
  if (r < 0.88) {
    // Value from the pool, or a value copied from another leaf (cross-field consistency rules).
    const e = pick(rnd, leaves)
    const old = e.textContent ?? ""
    if (rnd() < 0.25) {
      const [label, change] = pick(rnd, /^\d{4}-\d\d-\d\d$/.test(old) ? DATES : TEXTS)
      e.textContent = change(old)
      return { kind: "value", path: path(e), detail: `${old} → ${label}` }
    }
    e.textContent = rnd() < 0.75 ? pick(rnd, VALUES) : (pick(rnd, leaves).textContent ?? "")
    return { kind: "value", path: path(e), detail: `${old} → ${e.textContent}` }
  }
  // Attributes.
  const withAttrs = els.filter((e) => e.attributes.length)
  if (!withAttrs.length) return undefined
  const e = pick(rnd, withAttrs)
  const a = pick(rnd, e.attributes)
  if (rnd() < 0.25) {
    e.removeAttributeNS(a.namespaceURI, a.localName)
    return { kind: "attr-delete", path: `${path(e)}/@${a.name}` }
  }
  const old = a.value
  e.setAttributeNS(a.namespaceURI, a.name, pick(rnd, ATTR_VALUES))
  return { kind: "attr", path: `${path(e)}/@${a.name}`, detail: `${old} → ${e.getAttributeNS(a.namespaceURI, a.localName)}` }
}

export const parse = (xml: string) => parseXmlDocument(xml)
export const serialize = (doc: Document) => `<?xml version="1.0" encoding="UTF-8"?>\n${serializeToWellFormedString(doc).replaceAll("\r", "&#13;")}\n`
