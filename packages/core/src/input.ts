// Turning user input (string / bytes; XML or PDF) into bytes + a parsed document. Pure.
import type { Document } from "./dom.ts"
import { parseDocument } from "./fast/documents.ts"
import { Missing, xmlParser } from "./lazy.ts"
import type { Input } from "./types.ts"
import { extractInvoiceFromPdf, isPdf } from "./pdf/extract.ts"

export type { Input } from "./types.ts"

export interface ParsedInput {
  readonly source: "xml" | "pdf"
  readonly attachment?: string
  readonly bytes: Uint8Array
  readonly doc: Document
}

export type ParseResult = { readonly ok: true; readonly value: ParsedInput } | { readonly ok: false; readonly error: string }

/** The document has something that libxml2 cannot read, although it is well-formed. */
export class UnreadableError extends Error {
  override readonly name = "UnreadableError"
}

/** The encoding in the XML declaration, not in <?xml-stylesheet …?>, which may have one of its own. */
const declaredEncoding = (xml: string) => /^<\?xml\s[^>]*\sencoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/.exec(xml)?.[1]
const isUtf8 = (encoding: string | undefined) => encoding === undefined || /^utf-?8$/i.test(encoding)
// Names that only browsers, and so TextDecoder, know.
const BROWSER_NAME =
  /^(?:x-(?!sjis$|euc-jp$).*|unicode[12][01]utf8|iso8859\d\d?|iso-?8859-1[04]|iso8859-11|iso-8859-[68]-[ei]|csiso885.*|csisolatin6|latin6|l6|iso-ir-(?:58|157)|logical|visual|koi|koi8-ru|(?:cs)?macintosh|mac|dos-874|chinese|gb_2312-80|csiso58gb231280|cn-big5)$/i

/**
 * Decode XML bytes honouring the BOM and the XML declaration's encoding. Bytes that the declared encoding does
 * not have are an error, and so is a declaration that cannot be true. Otherwise the BOM counts more.
 */
export const decodeXml = (bytes: Uint8Array): string => {
  const [a, b, c, d] = bytes
  const marked = a === 0xef && b === 0xbb && c === 0xbf
  // Without a BOM, UTF-16 must begin with "<?".
  const wide = (a === 0xff && b === 0xfe) || (a === 60 && b === 0 && c === 63 && d === 0) ? "utf-16le" : (a === 0xfe && b === 0xff) || (a === 0 && b === 60 && c === 0 && d === 63) ? "utf-16be" : undefined
  // Only one mark is no part of the document.
  const read = (encoding: string, start = 0) => new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(start))
  if (wide) {
    const text = read(wide, a === 60 || a === 0 ? 0 : 2)
    const declared = declaredEncoding(text)?.toLowerCase()
    if (declared && declared !== "utf-16" && declared !== wide) throw new TypeError(`The document is ${wide.toUpperCase()}, but declares ${declared.toUpperCase()}`)
    return text
  }
  const start = marked ? 3 : 0
  // Up to the first ">".
  const declared = bytes[start] === 60 && bytes[start + 1] === 63 ? declaredEncoding(new TextDecoder("latin1").decode(bytes.subarray(start, bytes.indexOf(62) + 1))) : undefined
  if (declared === undefined || isUtf8(declared)) return read("utf-8", start)
  if (BROWSER_NAME.test(declared)) throw new RangeError(`The "${declared}" encoding is not supported`)
  const { encoding } = new TextDecoder(declared)
  if (/^utf-16/.test(encoding)) throw new TypeError(`The document declares ${declared}, but is not`)
  let text = read(declared, start)
  // To browsers, ASCII and ISO-8859-1 are other names of windows-1252.
  if (encoding === "windows-1252" && !/1252/.test(declared)) {
    if (/ascii|x3\.4|646/i.test(declared) && bytes.subarray(start).some((b) => b > 0x7f)) throw new TypeError(`The encoded data was not valid for encoding ${declared}`)
    if (bytes.some((b) => b >= 0x80 && b < 0xa0)) text = text.replace(/[^\0-\x7f\xa0-\xff]/g, (_, i: number) => String.fromCharCode(bytes[start + i]!))
  }
  return marked ? read("utf-8", start) : text
}

const VALUE = (v: string) => `[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"(?:${v})"|'(?:${v})')`
const DECLARATION = new RegExp(`^<\\?xml[ \\t\\r\\n]+version${VALUE("1\\.0")}(?:[ \\t\\r\\n]+encoding${VALUE("[A-Za-z][A-Za-z0-9._-]*")})?(?:[ \\t\\r\\n]+standalone${VALUE("yes|no")})?[ \\t\\r\\n]*\\?>`)
/** The document as UTF-8, for libxml2. Every line stays where it is; a wrong declaration is left for the parser to report. */
const plain = (xml: string): string => xml.replace(DECLARATION, (d) => `<?xml version="1.0" encoding="UTF-8"?>${"\n".repeat(d.split(/\r\n?|\n/).length - 1)}`)

/** What begins like XML is XML, even if it mentions "%PDF-" where a PDF may have it. */
export const isPdfInput = (bytes: Uint8Array): boolean => {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  while (bytes[i] === 32 || bytes[i] === 9 || bytes[i] === 10 || bytes[i] === 13) i++
  return bytes[i] !== 60 && isPdf(bytes)
}

/** Parse user input. PDF extraction is asynchronous (DecompressionStream), hence a Promise. */
export const parseInputAsync = async (input: Input): Promise<ParseResult> => {
  const bytes = toBytes(input)
  if (!isPdfInput(bytes)) return parseXml(bytes, "xml", undefined, typeof input === "string" ? input : undefined)
  const r = await extractInvoiceFromPdf(bytes)
  if (!r.ok) return r
  return parseXml(r.value.bytes, "pdf", r.value.name)
}

export const toBytes = (input: Input) => (typeof input === "string" ? new TextEncoder().encode(input) : input instanceof Uint8Array ? input : new Uint8Array(input))

export const parseXml = (bytes: Uint8Array, source: "xml" | "pdf", attachment?: string, text?: string): ParseResult => {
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
    const doc = parseDocument(xml, bytes)
    return { ok: true, value: { source, ...(attachment ? { attachment } : {}), bytes, doc } }
  } catch (e) {
    if (e instanceof Missing) throw e
    const kind = xmlParser.get().errorKind(e)
    const reason = kind === "Unsupported" ? "unsupported XML" : kind === "Limit" ? "XML limit exceeded" : "not well-formed XML"
    return { ok: false, error: `${reason}${attachment ? ` (${attachment})` : ""}: ${(e as Error).message.split("\n")[0]}` }
  }
}

/** Parse XML input synchronously (PDFs are rejected; use parseInputAsync). */
export const parseInput = (input: Input): ParseResult => {
  const bytes = toBytes(input)
  if (isPdfInput(bytes)) return { ok: false, error: "PDF input needs parseInputAsync" }
  return parseXml(bytes, "xml", undefined, typeof input === "string" ? input : undefined)
}
