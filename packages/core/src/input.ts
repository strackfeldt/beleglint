// Turning user input (string / bytes; XML or PDF) into bytes + a parsed document. Pure.
import { type Advice, within } from "./advice.ts"
import type { Document } from "./dom.ts"
import { parseDocument } from "./fast/documents.ts"
import { lineBreaks } from "./fast/text.ts"
import { declaredEncoding, decodeXml, isUtf8 } from "./encoding.ts"
import { Missing, xmlParser } from "./lazy.ts"
import { shorten } from "./limited.ts"
import { MAX_XML, maxTagsOf, TooManyTags, XmlLimitError } from "./xml-limits.ts"
import type { Input } from "./types.ts"
import { isPdf } from "./pdf/is-pdf.ts"

export { decodeXml } from "./encoding.ts"
export type { Input } from "./types.ts"

export interface ParsedInput {
  readonly source: "xml" | "pdf"
  readonly attachment?: string
  readonly bytes: Uint8Array
  readonly doc: Document
}

export type ParseResult = { readonly ok: true; readonly value: ParsedInput } | { readonly ok: false; readonly error: string; readonly tooLarge?: true; readonly advice?: Advice }

export interface ParseOptions {
  /** See `ValidateOptions`. */
  readonly maxTags?: number | undefined
}

/** The document has something that libxml2 cannot read, although it is well-formed. */
export class UnreadableError extends Error {
  override readonly name = "UnreadableError"
}

const VALUE = (v: string) => `[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"(?:${v})"|'(?:${v})')`
const DECLARATION = new RegExp(`^<\\?xml[ \\t\\r\\n]+version${VALUE("1\\.0")}(?:[ \\t\\r\\n]+encoding${VALUE("[A-Za-z][A-Za-z0-9._-]*")})?(?:[ \\t\\r\\n]+standalone${VALUE("yes|no")})?[ \\t\\r\\n]*\\?>`)
/** The document as UTF-8, for libxml2. Every line stays where it is; a wrong declaration is left for the parser to report. */
const plain = (xml: string): string =>
  xml.replace(DECLARATION, (d) => {
    const s = lineBreaks(d)
    let lines = 0
    for (let at = s.indexOf("\n"); at >= 0; at = s.indexOf("\n", at + 1)) lines++
    return `<?xml version="1.0" encoding="UTF-8"?>${"\n".repeat(lines)}`
  })

/** What begins like XML is XML, even if it mentions "%PDF-" where a PDF may have it. */
export const isPdfInput = (bytes: Uint8Array): boolean => {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  while (bytes[i] === 32 || bytes[i] === 9 || bytes[i] === 10 || bytes[i] === 13) i++
  return bytes[i] !== 60 && isPdf(bytes)
}

/** Parse user input. PDF extraction is asynchronous (DecompressionStream), hence a Promise. */
export const parseInputAsync = async (input: Input, options: ParseOptions = {}): Promise<ParseResult> => {
  const bytes = toBytes(input)
  const maxTags = maxTagsOf(options)
  if (!isPdfInput(bytes)) return parseXml(bytes, "xml", undefined, typeof input === "string" ? input : undefined, maxTags)
  const { extractInvoiceFromPdf } = await import("./pdf/extract.ts")
  const r = await extractInvoiceFromPdf(bytes)
  if (!r.ok) return r
  return parseXml(r.value.bytes, "pdf", r.value.name, undefined, maxTags)
}

export const toBytes = (input: Input) => (typeof input === "string" ? new TextEncoder().encode(input) : input instanceof Uint8Array ? input : new Uint8Array(input))

export const parseXml = (bytes: Uint8Array, source: "xml" | "pdf", attachment?: string, text?: string, maxTags = maxTagsOf({})): ParseResult => {
  const named = attachment ? ` (${attachment})` : ""
  const tooLong = { ok: false, error: `the invoice is too large${named}: its XML has more than ${MAX_XML / 1024 / 1024} MB`, tooLarge: true } as const
  if (bytes.length > MAX_XML) return tooLong
  let xml: string
  try {
    // Text is decoded already, whatever encoding it declares.
    xml = text?.replace(/^\ufeff/, "") ?? decodeXml(bytes)
  } catch (e) {
    return { ok: false, error: `cannot decode XML: ${(e as Error).message}` }
  }
  try {
    if (xml.startsWith("\ufeff")) throw new Error("there is more than one byte order mark")
    const isUtf16 = bytes[0]! >= 0xfe || bytes[0] === 0 || bytes[1] === 0
    if (isUtf16 || !isUtf8(declaredEncoding(xml))) bytes = new TextEncoder().encode((xml = plain(xml)))
    // Some encodings are shorter than UTF-8.
    if (bytes.length > MAX_XML) return tooLong
    const doc = parseDocument(xml, bytes, maxTags)
    return { ok: true, value: { source, ...(attachment ? { attachment } : {}), bytes, doc } }
  } catch (e) {
    if (e instanceof Missing) throw e
    if (e instanceof TooManyTags) {
      const { message, advice } = within(`the invoice is too large${named}: `, e.text)
      return { ok: false, error: message, tooLarge: true, ...(advice ? { advice } : {}) }
    }
    if (e instanceof XmlLimitError) return { ok: false, error: `XML limit exceeded${named}: ${e.message}`, tooLarge: true }
    const kind = xmlParser.get().errorKind(e)
    const reason = kind === "Unsupported" ? "unsupported XML" : kind === "Limit" ? "XML limit exceeded" : "not well-formed XML"
    return { ok: false, error: `${reason}${named}: ${shorten((e as Error).message.split("\n")[0]!)}` }
  }
}

/** Parse XML input synchronously (PDFs are rejected; use parseInputAsync). */
export const parseInput = (input: Input, options: ParseOptions = {}): ParseResult => {
  const bytes = toBytes(input)
  if (isPdfInput(bytes)) return { ok: false, error: "PDF input needs parseInputAsync" }
  return parseXml(bytes, "xml", undefined, typeof input === "string" ? input : undefined, maxTagsOf(options))
}
