// XML Schema validation with libxml2: the reference for what is valid, and the only source of messages.
import { ParseOption, XmlBufferInputProvider, XmlDocument, XmlParseError, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from "libxml2-wasm"
import * as internals from "libxml2-wasm/lib/libxml2.mjs"
import { isAnyURI, trim } from "./fast/text.ts"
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
/** Whether KoSIT's validator accepts the value that an error is about. */
const isMistaken = (message: string): boolean => {
  const uri = URI_ERROR.exec(message)
  if (uri) return isAnyURI(uri[1]!)
  const [, value, type] = DATE_ERROR.exec(message) ?? []
  if (value === undefined || !type || trim(value) === value) return false
  const xml = <A>(text: string, f: (doc: XmlDocument) => A): A => {
    const doc = XmlDocument.fromString(text)
    try {
      return f(doc)
    } finally {
      doc.dispose()
    }
  }
  let validator = dateTypes.get(type)
  if (!validator) dateTypes.set(type, (validator = xml(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="v" type="xs:${type}"/></xs:schema>`, (doc) => XsdValidator.fromDoc(doc))))
  const v = validator
  return xml(`<v>${trim(value).replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</v>`, (doc) => {
    try {
      v.validate(doc)
      return true
    } catch (e) {
      if (!(e instanceof XmlValidateError)) throw e
      return false
    }
  })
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

/**
 * Any text can be the name of a namespace, but libxml2 wants a URI. For a document with others, what our
 * own parser read is written anew, with the names that libxml2 rejects as URIs that no schema has.
 */
const rewritten = (doc: Document, e: unknown): Uint8Array => {
  const rejected = new Set(e instanceof XmlParseError ? e.details.flatMap((d) => /^xmlns[^']*: '([^]*)' is not a valid URI\s*$/.exec(d.message)?.[1] ?? []) : [])
  if (rejected.size === 0) throw unreadable(e)
  const escaped = (s: string) => s.replace(/[&<>"\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`)
  const out: string[] = []
  // Without recursion, for deep documents.
  const todo: Array<Node | string> = [doc.documentElement!]
  for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
    if (typeof n === "string") out.push(n)
    else if (n.nodeType === 3) out.push(escaped(n.nodeValue!))
    else if (n.nodeType === 1) {
      const attributes = (n as Element).attributes.map(({ name, value }) => ` ${name}="${escaped(/^xmlns(?::|$)/.test(name) && rejected.has(value) ? `urn:x:${encodeURIComponent(value)}` : value)}"`)
      out.push(`<${n.nodeName}${attributes.join("")}>`)
      todo.push(`</${n.nodeName}>`)
      for (let c = n.lastChild; c; c = c.previousSibling) todo.push(c)
    }
  }
  return new TextEncoder().encode(out.join(""))
}

// The types leave out addFunction.
const { addFunction, error, XmlErrorStruct } = internals as typeof internals & { readonly addFunction: (f: (index: number, e: number) => void, signature: string) => number }
/**
 * Collects errors as libxml2-wasm does, but without the path to the element. To find it, libxml2 counts all
 * elements before it, for each error, which takes minutes if very many next to each other are wrong.
 */
const collect: number = addFunction((index, e) => {
  error.storage.get(index).push({ message: XmlErrorStruct.message(e), level: XmlErrorStruct.level(e), line: XmlErrorStruct.line(e), col: XmlErrorStruct.col(e) })
}, "vii")
const validateDocument = (validator: XsdValidator, doc: XmlDocument) => {
  const { errorCollector } = error
  error.errorCollector = collect
  try {
    validator.validate(doc)
  } finally {
    // Others may use libxml2-wasm, too.
    error.errorCollector = errorCollector
  }
}

/** @param corrected whether to leave out errors that are mistaken; for shipped schemas */
export const schemaErrors = (validator: XsdValidator, bytes: Uint8Array, doc: Document, corrected: boolean): Array<{ message: string; line?: number }> => {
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
  try {
    validateDocument(validator, xdoc)
    return []
  } catch (e) {
    if (!(e instanceof XmlValidateError)) throw e
    return e.details.map((d) => ({ message: d.message.trim(), ...(d.line && hasLines ? { line: d.line } : {}) })).filter((d) => !corrected || !isMistaken(d.message))
  } finally {
    xdoc.dispose()
  }
}
