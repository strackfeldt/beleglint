// Turning user input (string / bytes; XML or PDF) into bytes + a parsed document. Pure.
import type { Document } from "./dom.ts"
import { parseDocument, withLineEnds } from "./fast/documents.ts"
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

/** The encoding that the BOM or the XML declaration says, and the length of the BOM. */
const encodingOf = (bytes: Uint8Array): readonly [string, number] => {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return ["utf-8", 3]
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return ["utf-16le", 2]
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return ["utf-16be", 2]
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200))
  // Not <?xml-stylesheet …?>, which may have an encoding of its own.
  return [/^<\?xml\s[^>]*encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(head)?.[1] ?? "utf-8", 0]
}

/** Decode XML bytes honouring the BOM and the XML declaration's encoding. */
export const decodeXml = (bytes: Uint8Array): string => {
  const [encoding, start] = encodingOf(bytes)
  // Only one mark is no part of the document.
  return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(start))
}

export const declareUtf8 = (xml: string) => xml.replace(/^(<\?xml[^>]*?\sencoding\s*=\s*)(?:"[^"]*"|'[^']*')/, '$1"UTF-8"')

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
  let t: string
  try {
    t = text?.replace(/^\ufeff/, "") ?? decodeXml(bytes)
  } catch (e) {
    return { ok: false, error: `cannot decode XML: ${(e as Error).message}` }
  }
  try {
    if (t.startsWith("\ufeff")) throw new Error("there is more than one byte order mark")
    // libxml2 reads the bytes. The encoding that text declares is the one that it had once, and
    // libxml2 does not know the line ends of XML 1.1.
    const lines = withLineEnds(t)
    if (lines !== t || (text !== undefined && (t !== text || !/^utf-?8$/i.test(encodingOf(bytes)[0])))) {
      t = lines
      bytes = new TextEncoder().encode(declareUtf8(t))
      text = t
    }
    const doc = parseDocument(t, bytes, text !== undefined || /^utf-?8$/i.test(encodingOf(bytes)[0]))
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
