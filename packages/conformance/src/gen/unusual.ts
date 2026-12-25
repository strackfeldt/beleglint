// Invoices with one unusual value each: white space that XML does not count as such, numbers with more
// digits than a double has, characters beyond the basic plane. No real invoice in the corpus has them,
// and engines that calculate or compare a little differently only disagree there.
//
// Every place of the upstream invoices that has a value gets some of them, by turns, so that every rule
// that looks at the place meets them. Made anew for each run, always in the same way.
import type { Element } from "slimdom"
import { retarget, syntaxOfText, variantLabel, type CorpusItem } from "../corpus.ts"
import { parse, serialize } from "./mutate.ts"
import { BINARY, DATES, MORE, NUMBERS, TEXTS, URIS, type Change } from "./values.ts"

const NUMBER = /^[+-]?\d+(?:\.\d*)?$/
const isAmount = (e: Element) => e.localName!.endsWith("Amount")
/** Values that look like numbers, but are identifiers or codes. */
const isNumber = (e: Element, value: string) => NUMBER.test(value) && /(?:Amount|Quantity|Percent|Rate|Numeric|Measure|Value|RateApplicablePercent)$/.test(e.localName!)

const leaves = (e: Element): Element[] => (e.children.length === 0 ? [e] : e.children.flatMap(leaves))
const pathOf = (e: Element): string => (e.parentElement ? `${pathOf(e.parentElement)}/${e.localName}` : e.localName!)
const write = (doc: ReturnType<typeof parse>) => new TextEncoder().encode(serialize(doc))

/** Every amount with its point moved, so that the sums still are what they were. */
const shifted = (v: string, places: number): string => {
  const [, sign = "", whole = "0", fraction = ""] = /^([+-]?)(\d*)\.?(\d*)$/.exec(v.trim()) ?? []
  const digits = whole + fraction.padEnd(places + 2, "0")
  return `${sign}${digits.slice(0, whole.length + places)}.${digits.slice(whole.length + places)}`
}
const WHOLE: ReadonlyArray<readonly [string, (v: string, i: number) => string]> = [
  ["all-huge", (v) => shifted(v, 14)],
  // One amount is a cent more.
  ["all-huge-one-off", (v, i) => (i === 3 ? shifted(v, 14).replace(/(\d)$/, (d) => String((Number(d) + 1) % 10)) : shifted(v, 14))],
  ["all-more", (v) => (v.includes(".") ? v : v + ".") + MORE],
  ["all-zeros-after", (v) => (v.includes(".") ? v : v + ".") + "0".repeat(20)],
]

/**
 * @param base upstream invoices
 * @param identifiers the specification identifiers to give them by turns, for each root element
 * @param turns how many values a place gets by turns; with Infinity, every value there is for it
 * @param always whether every element also gets the most telling values, like every attribute; without, a code may only get values that change nothing
 */
export const unusualVariants = (base: ReadonlyArray<CorpusItem>, identifiers: ReadonlyMap<string, ReadonlySet<string>>, turns = 3, prefix = "unusual/", always = true): CorpusItem[] => {
  const ids = new Map([...identifiers].map(([root, set]) => [root, [...set].sort()] as const))
  const out: CorpusItem[] = []
  const seen = new Set<string>()
  let turn = 0
  const add = (item: CorpusItem, root: string, what: string, bytes: Uint8Array) => {
    // Every rule set in turn; the specification identifier itself is one of the places.
    const choices = ids.get(root)!
    const id = choices[turn % choices.length]!
    const target = /(?:CustomizationID|GuidelineSpecifiedDocumentContextParameter\/ID)/.test(what) ? undefined : retarget(bytes, id)
    out.push({ name: `${prefix}${item.name}#${target ? variantLabel(id) + ":" : ""}${what}`, origin: "unusual", bytes: target ?? bytes })
  }
  // Real invoices first: in one that is rejected anyway, a wrong rejection does not show.
  const made = (item: CorpusItem) => Number(item.origin !== "upstream")
  for (const item of [...base].sort((a, b) => made(a) - made(b) || a.bytes.length - b.bytes.length || a.name.localeCompare(b.name))) {
    const text = new TextDecoder().decode(item.bytes)
    const syntax = syntaxOfText(text)
    if (!syntax || text.length > 60_000) continue
    const doc = parse(text)
    const root = syntax === "cii" ? "cii" : doc.documentElement!.localName === "CreditNote" ? "ubl-creditnote" : "ubl-invoice"
    const all = leaves(doc.documentElement!)
    let isNew = false
    for (const e of all) {
      const old = e.textContent ?? ""
      const value = old.trim()
      const place = pathOf(e)
      const attempt = (key: string, changes: ReadonlyArray<Change>, telling: number, set: (v: string) => void, original: string) => {
        if (seen.has(key)) return
        seen.add(key)
        isNew = true
        const first = always || key.includes("@") ? telling : 0
        const rest = changes.slice(first)
        for (const [label, change] of [...changes.slice(0, first), ...Array.from({ length: Math.min(turns, rest.length) }, () => rest[turn++ % rest.length]!)]) {
          set(change(original))
          add(item, root, `${key}=${label}`, write(doc))
          turn++
        }
      }
      if (value.length < 2000) {
        const changes = e.localName!.endsWith("BinaryObject") ? BINARY : isNumber(e, value) ? NUMBERS : /^\d{4}-\d\d-\d\d$|^\d{8}$/.test(value) ? DATES : TEXTS
        attempt(place, changes, changes === BINARY ? BINARY.length : 2, (v) => (e.textContent = v), value)
        e.textContent = old
      }
      for (const a of e.attributes.filter((a) => !a.name.startsWith("xmlns"))) {
        const was = a.value
        attempt(`${place}/@${a.localName}`, TEXTS, 1, (v) => e.setAttributeNS(a.namespaceURI, a.name, v.replace(/[\r\n\t]/g, " ")), was)
        e.setAttributeNS(a.namespaceURI, a.name, was)
      }
    }
    if (isNew && syntax === "ubl" && !seen.has("schemeURI")) {
      const id = all.find((e) => e.localName === "ID")
      if (id) {
        seen.add("schemeURI")
        URIS.forEach((uri, i) => {
          id.setAttribute("schemeURI", uri)
          add(item, root, `schemeURI=${i}`, write(doc))
        })
        id.removeAttribute("schemeURI")
      }
    }
    // Whole invoices, for the sums. Those that bring nothing new are left out.
    const amounts = all.filter(isAmount)
    if (isNew && amounts.length > 3) {
      const before = amounts.map((e) => e.textContent ?? "")
      for (const [label, change] of WHOLE) {
        amounts.forEach((e, i) => (e.textContent = change(before[i]!, i)))
        add(item, root, label, write(doc))
        turn++
      }
      amounts.forEach((e, i) => (e.textContent = before[i]!))
    }
  }
  return out
}
