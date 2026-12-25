// Documents that are wrong in one place. Whatever the change, a field either has the value it had, or
// the value that was put in its place, or none: a value never moves to a field that means something
// else. What is not in a field is in `unmapped`.
import type { InvoiceInput } from "../../src/create.ts"
import { toBase64 } from "../../src/create/shared.ts"
import { readInvoice } from "../../src/read.ts"
import { card, cash, directDebit, full, minimal } from "./invoices.ts"
import { lost } from "./read.ts"

const italian = { postalCode: "00184", city: "Roma", country: "IT" }
export const DOCUMENTS: Readonly<Record<string, InvoiceInput>> = {
  full,
  "credit note": { ...full, typeCode: "381" },
  "direct debit": { ...directDebit, payee: { name: "Inkasso GmbH", identifier: { value: "INK-1" } }, taxPointEvent: "delivery" },
  card,
  cash,
  "split payment": {
    ...minimal,
    seller: { ...minimal.seller, address: italian },
    buyer: { ...minimal.buyer, address: italian },
    lines: [{ ...minimal.lines[0]!, vat: { category: "B", rate: 22 } }],
    prepaidAmount: "50.00",
  },
}

/** Fields and their values, without the positions in lists. All accounts of a transfer are a choice, so which one is first does not matter. */
const entries = (value: unknown, path = ""): string[] =>
  value instanceof Uint8Array
    ? [`${path}=${toBase64(value)}`]
    : typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([k, v]) => entries(v, Array.isArray(value) || k === "furtherAccounts" ? path : `${path}.${k}`))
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

/** Fields that mean something else because of the change, and rightly so. */
const FOLLOWS: ReadonlyArray<readonly [change: RegExp, entry: RegExp]> = [
  // The method is what the code says, and without one it is "other".
  [/MeansCode|TypeCode|PaymentMeans/, /^\.invoice\.payment\.(?:method=other|code=)/],
  // EN 16931 only tells these apart by a code, whose absence has a meaning, too.
  [/<cbc:DocumentTypeCode>(?:50|130)</, /^\.invoice\.attachments\.id=/],
  // Without a clear subject, a note is only its text.
  [/SubjectCode/, /^\.invoice\.notes=/],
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

/** What is wrong after each change to the document, and after 500 random pairs of them. */
export const mistakesIn = async (xml: string): Promise<string[]> => {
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
  return wrong
}
