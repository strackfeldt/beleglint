// XML Schema validation with libxml2: the reference for what is valid, and the only source of messages.
import { ParseOption, XmlBufferInputProvider, XmlDocument, XmlParseError, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from "libxml2-wasm"
import * as internals from "libxml2-wasm/lib/libxml2.mjs"
import { isAboutValue, isAnyURI, trim } from "./fast/text.ts"
import type { Document, Element, Node } from "./dom.ts"
import { UnreadableError } from "./input.ts"
import type { XsdStep } from "./types.ts"

export type { XsdValidator }

// libxml2 resolves xs:import/xs:include through one global input provider; schema files are
// registered under a virtual root so relative schemaLocations resolve within the rule data.
const XSD_ROOT = "/beleglint-rules/"
let provider: XmlBufferInputProvider | undefined
const registerSchemaFile = (path: string, bytes: Uint8Array) => {
  if (!provider) {
    provider = new XmlBufferInputProvider({})
    xmlRegisterInputProvider(provider)
  }
  provider.addBuffer(XSD_ROOT + path, bytes)
}

export const compileSchema = (step: XsdStep, need: (path: string) => Uint8Array): XsdValidator => {
  for (const f of step.files) registerSchemaFile(f, need(f))
  registerSchemaFile(step.schema, need(step.schema))
  const xsdDoc = XmlDocument.fromBuffer(need(step.schema), { url: XSD_ROOT + step.schema })
  try {
    return XsdValidator.fromDoc(xsdDoc)
  } finally {
    xsdDoc.dispose()
  }
}

const URI_ERROR = /^Element '[^']*'(?:, attribute '[^']*')?: '([^]*)' is not a valid value of the atomic type 'xs:anyURI'\.$/
// libxml2 rejects dates and times with white space around them, which XML Schema allows.
const DATE_ERROR = /^Element '[^']*'(?:, attribute '[^']*')?: '([^']*)' is not a valid value of the atomic type 'xs:(date|time|dateTime|gYear|gYearMonth|gMonth|gMonthDay|gDay|duration)'\.$/
const dateTypes = new Map<string, XsdValidator>()
const withDocument = <A>(xml: string, f: (doc: XmlDocument) => A): A => {
  const doc = XmlDocument.fromString(xml)
  try {
    return f(doc)
  } finally {
    doc.dispose()
  }
}
const isDateOfType = (value: string, type: string): boolean => {
  let validator = dateTypes.get(type)
  if (!validator) dateTypes.set(type, (validator = withDocument(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="v" type="xs:${type}"/></xs:schema>`, (doc) => XsdValidator.fromDoc(doc))))
  const v = validator
  if (/[&<>]/.test(value)) return false
  return withDocument(`<v>${value}</v>`, (doc) => validateDocument(v, doc, () => {}))
}
/** Whether KoSIT's validator accepts the value that an error is about. `known` has the dates of the document so far. */
const isMistaken = (message: string, known: Map<string, boolean>): boolean => {
  if (!isAboutValue(message)) return false
  const uri = URI_ERROR.exec(message)
  if (uri) return isAnyURI(uri[1]!)
  const [, value, type] = DATE_ERROR.exec(message) ?? []
  if (value === undefined || !type) return false
  const date = trim(value)
  if (date === value) return false
  const key = `${type} ${date}`
  let mistaken = known.get(key)
  if (mistaken === undefined) known.set(key, (mistaken = isDateOfType(date, type)))
  return mistaken
}

/**
 * SKIP_IDS: whether an xml:id is a name and occurs only once is no question of being well-formed.
 * HUGE: otherwise texts may only have 10 MB. xml-limits.ts says what protects us instead.
 * NOCDATA: the schema check joins all parts of a text one by one, and this makes its CDATA sections one part
 * with what is around them.
 */
const OPTIONS = { option: ParseOption.XML_PARSE_SKIP_IDS | ParseOption.XML_PARSE_HUGE | ParseOption.XML_PARSE_NOCDATA }
const parse = (xml: Uint8Array) => XmlDocument.fromBuffer(xml, OPTIONS)
const unreadable = (e: unknown) => (e instanceof XmlParseError ? new UnreadableError(e.message.trim().split("\n")[0], { cause: e }) : e)

/** libxml2-wasm passes on no more errors than this. */
const MAX_ERRORS = 100
const escaped = (s: string) => s.replace(/[&<>"\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`)
const detailsOf = (e: unknown) => (e instanceof XmlParseError ? e.details : [])
/** The namespaces that errors of the parser say are no URIs. */
const rejectedIn = (e: unknown) => detailsOf(e).flatMap((d) => /^xmlns[^']*: '([^]*)' is not a valid URI\s*$/.exec(d.message)?.[1] ?? [])
/** All that libxml2 rejects: asked about a few at once, it says so of each. */
const rejectedOf = (doc: Document): Set<string> => {
  const uris = new Set<string>()
  const todo: Element[] = [doc.documentElement!]
  for (let e = todo.pop(); e; e = todo.pop()) {
    for (const { name, value } of e.attributes) if (/^xmlns(?::|$)/.test(name) && value) uris.add(value)
    for (const c of e.children) todo.push(c)
  }
  const all = [...uris]
  const rejected = new Set<string>()
  const AT_ONCE = MAX_ERRORS / 2
  for (let i = 0; i < all.length; i += AT_ONCE)
    try {
      parse(new TextEncoder().encode(`<a${all.slice(i, i + AT_ONCE).map((uri, k) => ` xmlns:p${k}="${escaped(uri)}"`).join("")}/>`)).dispose()
    } catch (e) {
      for (const uri of rejectedIn(e)) rejected.add(uri)
    }
  return rejected
}
// Written so that nothing can make a text of 100 MB several times as long. Every character that is written longer
// was a reference before, or a part of another CDATA section, and xml-limits.ts limits how many of those there are.
const writtenText = (s: string): string =>
  /[&<\r]|\]\]>|^\]?>/.test(s) ? `<![CDATA[${s.split("]]>").join("]]]]><![CDATA[>").split("\r").join("]]>&#13;<![CDATA[")}]]>` : s
const count = (s: string, c: string): number => {
  let n = 0
  for (let at = s.indexOf(c); at >= 0; at = s.indexOf(c, at + 1)) n++
  return n
}
const writtenAttribute = (s: string): string => {
  const [quote, entity] = s.includes('"') && count(s, '"') > count(s, "'") ? ["'", "&#39;"] : ['"', "&#34;"]
  let out = s
  for (const [c, reference] of [["&", "&#38;"], ["<", "&#60;"], ["\t", "&#9;"], ["\n", "&#10;"], ["\r", "&#13;"], [quote, entity]] as const) if (out.includes(c)) out = out.split(c).join(reference)
  return `${quote}${out}${quote}`
}
/**
 * Any text can be the name of a namespace, but libxml2 wants a URI. For a document with others, what our
 * own parser read is written anew, with the names that libxml2 rejects as URIs that no schema has.
 */
const rewritten = (doc: Document, e: unknown): Uint8Array => {
  const rejected = detailsOf(e).length >= MAX_ERRORS ? rejectedOf(doc) : new Set(rejectedIn(e))
  if (rejected.size === 0) throw unreadable(e)
  const out: string[] = []
  // Without recursion, for deep documents.
  const todo: Array<Node | string> = [doc.documentElement!]
  for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
    if (typeof n === "string") out.push(n)
    else if (n.nodeType === 3) out.push(writtenText(n.nodeValue!))
    else if (n.nodeType === 1) {
      const attributes = (n as Element).attributes.map(({ name, value }) => ` ${name}=${/^xmlns(?::|$)/.test(name) && rejected.has(value) ? `"urn:x:${encodeURIComponent(value)}"` : writtenAttribute(value)}`)
      out.push(`<${n.nodeName}${attributes.join("")}>`)
      todo.push(`</${n.nodeName}>`)
      for (let c = n.lastChild; c; c = c.previousSibling) todo.push(c)
    }
  }
  return new TextEncoder().encode(out.join(""))
}

// The types leave out addFunction.
const { addFunction, error, XmlErrorStruct } = internals as typeof internals & { readonly addFunction: (f: (index: number, e: number) => void, signature: string) => number }
type OnError = (message: string, line: number) => void
let report: OnError = () => {}
/**
 * Passes each error on at once: libxml2-wasm would collect and join them all, which can take gigabytes. It also asks
 * for the path to the element, for which libxml2 counts all elements before it; that takes minutes if very many next
 * to each other are wrong.
 */
const collect: number = addFunction((_, e) => report(XmlErrorStruct.message(e), XmlErrorStruct.line(e)), "vii")
/** Whether the document is valid. `onError` may validate another one meanwhile. */
const validateDocument = (validator: XsdValidator, doc: XmlDocument, onError: OnError): boolean => {
  const before = { errorCollector: error.errorCollector, report }
  report = (message, line) => {
    // For whoever uses libxml2-wasm meanwhile.
    error.errorCollector = before.errorCollector
    onError(message, line)
  }
  error.errorCollector = collect
  try {
    validator.validate(doc)
    return true
  } catch (e) {
    if (!(e instanceof XmlValidateError)) throw e
    return false
  } finally {
    error.errorCollector = before.errorCollector
    report = before.report
  }
}

/**
 * Reports what is wrong with a document.
 * @param corrected whether to leave out errors that are mistaken; for shipped schemas
 */
export const schemaErrors = (validator: XsdValidator, bytes: Uint8Array, doc: Document, corrected: boolean, onError: (message: string, line?: number) => void): void => {
  let xdoc: XmlDocument
  let hasLines = true
  try {
    xdoc = parse(bytes)
  } catch (e) {
    const other = rewritten(doc, e)
    hasLines = false
    try {
      xdoc = parse(other)
    } catch (e) {
      throw unreadable(e)
    }
  }
  const dates = new Map<string, boolean>()
  try {
    validateDocument(validator, xdoc, (text, line) => {
      const message = text.trim()
      if (corrected && isMistaken(message, dates)) return
      onError(message, line && hasLines ? line : undefined)
    })
  } finally {
    xdoc.dispose()
  }
}
