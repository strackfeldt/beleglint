// Extract the embedded invoice XML from a ZUGFeRD / Factur-X / XRechnung-in-PDF document.
//
// Small, dependency-free PDF reader that only does what attachment extraction needs:
// - finds every indirect object by scanning for "n g obj" (no reliance on the xref table, so
//   broken or incrementally updated files work; later definitions win);
// - expands compressed object streams (/Type /ObjStm), so PDF 1.5+ files with xref streams work;
// - decodes stream filters FlateDecode (via DecompressionStream), ASCIIHexDecode, ASCII85Decode,
//   with PNG/TIFF predictors;
// - reads file specifications (/EF) and their names (/UF, /F; PDFDocEncoding or UTF-16).
// - counts what it unpacks and stops at the limits of limits.ts.
// PDF/A-3 conformance is NOT checked.
import { Budget, MAX_MARKUP, PdfLimitError } from "./limits.ts"

export const isPdf = (b: Uint8Array) => {
  // "%PDF-" may be preceded by up to 1 KB of junk.
  for (let i = b.indexOf(37); i >= 0 && i < 1020; i = b.indexOf(37, i + 1))
    if (b[i + 1] === 80 && b[i + 2] === 68 && b[i + 3] === 70 && b[i + 4] === 45) return true
  return false
}

export type ExtractResult =
  | { readonly ok: true; readonly value: { readonly name: string; readonly bytes: Uint8Array; readonly attachments: ReadonlyArray<string> } }
  | { readonly ok: false; readonly error: string }

/** Known names of the invoice attachment, in order of preference (compared case-insensitively). */
export const INVOICE_NAMES = ["factur-x.xml", "zugferd-invoice.xml", "xrechnung.xml", "zugferd_invoice.xml", "order-x.xml"]

// ---------------------------------------------------------------------------------------------
// Objects

type PdfValue = null | boolean | number | string | PdfName | PdfRef | PdfValue[] | PdfDict
class PdfName {
  readonly name: string
  constructor(name: string) {
    this.name = name
  }
}
class PdfRef {
  readonly num: number
  readonly gen: number
  constructor(num: number, gen: number) {
    this.num = num
    this.gen = gen
  }
}
type PdfDict = Map<string, PdfValue>
/**
 * A PDF string: raw bytes (decoding depends on use). They are only taken out of the file when they are needed,
 * which is for a few of them: V8 needs hundreds of bytes for each array, and is slow to free many small ones.
 */
class PdfString {
  private source: Uint8Array
  private start: number
  private end: number
  private read: ((written: Uint8Array) => Uint8Array) | undefined
  /** `read` turns what is written between `start` and `end` into the bytes that it stands for. */
  constructor(source: Uint8Array, start = 0, end = source.length, read?: (written: Uint8Array) => Uint8Array) {
    this.source = source
    this.start = start
    this.end = end
    this.read = read
  }

  get bytes(): Uint8Array {
    const written = this.source.subarray(this.start, this.end)
    if (!this.read) return written
    this.source = this.read(written)
    this.start = 0
    this.end = this.source.length
    this.read = undefined
    return this.source
  }
}

interface PdfObject {
  readonly value: PdfValue | PdfString
  readonly stream?: { readonly data: Uint8Array }
}

const latin1 = (b: Uint8Array) => {
  let s = ""
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192) as unknown as number[])
  return s
}

const WS = new Set([0, 9, 10, 12, 13, 32])
/**
 * Sizes in memory, measured with Node 26 and rounded up. A value takes a place in the list or dictionary
 * it belongs to; the others are what each kind takes on top, without its characters.
 */
const VALUE = 24
const NAME = 48
const REFERENCE = 48
const STRING = 280 // most of it for a Uint8Array of its own, once its bytes are needed
const ARRAY = 32
const FIRST_ITEM = 160 // room for more is made at once
const DICTIONARY = 200
const ENTRY = 150 // of a table of objects
const MAX_DEPTH = 500
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/
/** Work for each character of a name that is written with codes such as #20. Hardly any name is. */
const ESCAPED = 10
/** A number may have any number of digits. The test files of veraPDF have one with 65,571. */
const MAX_TOKEN = 100_000
/**
 * PDF allows 127 bytes. Names are the keys of dictionaries, and from 16,384 characters on V8 only looks
 * at the length of a text to find its place in a Map: many such names would all be in the same one.
 */
const MAX_NAME = 4000
/** With more digits, objects could be numbered so that a Map finds many of them in the same place. PDF/A allows 8,388,607 objects. */
const MAX_NUMBER = 99_999_999
const DELIM = new Set([...("()<>[]{}/%".split("").map((c) => c.charCodeAt(0)))])
/** What ends a name or number, as a table, as every byte of them is looked up. */
const STOP = Uint8Array.from({ length: 256 }, (_, c) => (WS.has(c) ? 2 : DELIM.has(c) ? 1 : 0))
const BLANK = 2

class Parser {
  readonly b: Uint8Array
  pos: number
  private readonly budget: Budget
  private depth = 0
  constructor(b: Uint8Array, budget: Budget, pos = 0) {
    this.b = b
    this.budget = budget
    this.pos = pos
  }

  skipWs() {
    const start = this.pos
    for (;;) {
      while (STOP[this.b[this.pos]!] === BLANK) this.pos++
      if (this.b[this.pos] === 0x25 /* % */) {
        while (this.pos < this.b.length && this.b[this.pos] !== 10 && this.b[this.pos] !== 13) this.pos++
        continue
      }
      if (this.pos > start) this.budget.visit(this.pos - start)
      return
    }
  }

  token(most = MAX_TOKEN): string {
    const start = this.pos
    const end = Math.min(this.b.length, start + most + 1)
    while (this.pos < end && !STOP[this.b[this.pos]!]) this.pos++
    const length = this.pos - start
    this.budget.visit(length)
    if (length > most) this.fail("a name or number is too long")
    this.budget.object(length)
    // Most are short, for which a view of their own would take most of the time.
    if (length > 20) return latin1(this.b.subarray(start, this.pos))
    let s = ""
    for (let i = start; i < this.pos; i++) s += String.fromCharCode(this.b[i]!)
    return s
  }

  /** The number of an object, or undefined if there is no digit. Not exact for one that is too large to exist. */
  private digits(): number | undefined {
    const start = this.pos
    let n = 0
    for (let c: number | undefined; isDigit((c = this.b[this.pos])); this.pos++) n = n * 10 + c! - 0x30
    this.budget.visit(this.pos - start)
    return this.pos > start ? n : undefined
  }

  /** "12 0 R", or undefined without having moved. Most numbers are none, so nothing is created before that is known. */
  private reference(): PdfRef | undefined {
    const start = this.pos
    const num = this.digits()
    if (num !== undefined) {
      this.skipWs()
      const gen = this.digits()
      if (gen !== undefined) {
        this.skipWs()
        if (this.b[this.pos] === 0x52 /* R */ && STOP[this.b[this.pos + 1] ?? 32]) {
          this.pos++
          this.budget.object(REFERENCE)
          return new PdfRef(num, gen)
        }
      }
    }
    this.pos = start
    return undefined
  }

  private name(): PdfName {
    this.pos++
    this.budget.object(NAME)
    const written = this.token(MAX_NAME)
    if (!written.includes("#")) return new PdfName(written)
    this.budget.visit(ESCAPED * written.length)
    return new PdfName(written.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))))
  }

  private fail(reason: string): never {
    // Creating an error takes a while, and it passes every level.
    this.budget.visit(200 + 10 * this.depth)
    throw new Error(reason)
  }

  value(): PdfValue | PdfString {
    if (++this.depth > MAX_DEPTH) this.fail("PDF objects are nested too deeply")
    try {
      return this.read()
    } finally {
      this.depth--
    }
  }

  private read(): PdfValue | PdfString {
    this.skipWs()
    this.budget.object(VALUE)
    const c = this.b[this.pos]
    if (c === undefined) this.fail("unexpected end of PDF")
    if (c === 0x2f /* / */) return this.name()
    if (c === 0x3c /* < */) {
      if (this.b[this.pos + 1] === 0x3c) return this.dict()
      return this.hexString()
    }
    if (c === 0x28 /* ( */) return this.literalString()
    if (c === 0x5b /* [ */) {
      this.pos++
      this.budget.object(ARRAY)
      const arr: PdfValue[] = []
      for (;;) {
        this.skipWs()
        if (this.b[this.pos] === 0x5d) {
          this.pos++
          return arr
        }
        if (!arr.length) this.budget.object(FIRST_ITEM)
        arr.push(this.value() as PdfValue)
      }
    }
    const ref = this.reference()
    if (ref) return ref
    const tok = this.token()
    if (tok === "") {
      this.pos++
      return null
    }
    if (c <= 0x39) return NUMBER.test(tok) ? Number(tok) : tok
    if (tok === "true") return true
    if (tok === "false") return false
    if (tok === "null") return null
    return tok // keyword (e.g. "stream", "endobj", "obj") — callers check
  }

  dict(): PdfDict {
    this.pos += 2
    this.budget.object(DICTIONARY)
    const d: PdfDict = new Map()
    for (;;) {
      this.skipWs()
      if (this.b[this.pos] === 0x3e && this.b[this.pos + 1] === 0x3e) {
        this.pos += 2
        return d
      }
      const k = this.value()
      if (!(k instanceof PdfName)) this.fail("dictionary key is not a name")
      d.set(k.name, this.value() as PdfValue)
    }
  }

  hexString(): PdfString {
    const start = ++this.pos
    while (this.pos < this.b.length && this.b[this.pos] !== 0x3e) this.pos++
    const digits = this.b.subarray(start, this.pos++)
    this.budget.visit(digits.length)
    this.budget.object(STRING + digits.length / 2)
    return new PdfString(this.b, start, start + digits.length, hexBytes)
  }

  literalString(): PdfString {
    const start = ++this.pos
    // The end first, so that the bytes can be counted before they are kept.
    let depth = 1
    let plain = true
    for (; this.pos < this.b.length; this.pos++) {
      const c = this.b[this.pos]
      if (c === 0x5c /* \ */) {
        this.pos++
        plain = false
      }
      else if (c === 0x28) depth++
      else if (c === 0x29 && --depth === 0) break
    }
    const end = Math.min(this.pos, this.b.length)
    this.pos = end + 1
    this.budget.visit(end - start)
    this.budget.object(STRING + end - start)
    return new PdfString(this.b, start, end, plain ? undefined : unescape)
  }
}
const ESCAPES: Readonly<Record<number, number>> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12, 0x28: 0x28, 0x29: 0x29, 0x5c: 0x5c }

/** What a string with backslashes stands for. */
const unescape = (written: Uint8Array): Uint8Array => {
  const out = new Uint8Array(written.length)
  let size = 0
  for (let i = 0; i < written.length; ) {
    const c = written[i++]!
    if (c !== 0x5c) {
      out[size++] = c
      continue
    }
    const n = written[i++]
    if (n === undefined) break
    const escaped = ESCAPES[n]
    if (escaped !== undefined) out[size++] = escaped
    else if (n >= 0x30 && n <= 0x37) {
      let v = n - 0x30
      for (let k = 0; k < 2 && written[i]! >= 0x30 && written[i]! <= 0x37; k++) v = v * 8 + (written[i++]! - 0x30)
      out[size++] = v & 0xff
    } else if (n === 13) {
      if (written[i] === 10) i++
    } else if (n !== 10) out[size++] = n
  }
  return out.slice(0, size)
}

/** Pairs of hexadecimal digits as bytes; anything else is skipped, and a last single digit counts as x0. */
const hexBytes = (digits: Uint8Array): Uint8Array => {
  const out = new Uint8Array(Math.ceil(digits.length / 2))
  let n = 0
  for (const c of digits) {
    const v = c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 0x37 : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1
    if (v < 0) continue
    out[n >> 1]! |= n % 2 ? v : v << 4
    n++
  }
  return out.slice(0, Math.ceil(n / 2))
}

// ---------------------------------------------------------------------------------------------
// Filters

/** Browsers may unpack all of one write before they hand over its first byte. Deflate grows up to 1032 times, so this is 16 MB. */
const WRITE_SIZE = 16 * 1024

/**
 * Decompress until the end, the first error or a limit. If the data is cut off, Cloudflare Workers drop
 * what they have not handed over yet; `drain` waits for that first.
 */
const decompress = async (data: Uint8Array, format: "deflate" | "deflate-raw", budget: Budget, drain = false): Promise<{ readonly chunks: Uint8Array[]; readonly size: number; readonly complete: boolean }> => {
  const ds = new DecompressionStream(format)
  const writer = ds.writable.getWriter()
  const reader = ds.readable.getReader()
  let stopped = false
  const feed = async () => {
    for (let at = 0; at < data.length && !stopped; at += WRITE_SIZE) await writer.write(data.subarray(at, at + WRITE_SIZE) as Uint8Array<ArrayBuffer>)
    for (let seen = -1; drain && seen !== size; ) {
      seen = size
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    if (!stopped) await writer.close()
  }
  const chunks: Uint8Array[] = []
  let size = 0
  // The reader gets the same error.
  feed().catch(() => undefined)
  for (;;) {
    let value: Uint8Array | undefined
    try {
      value = (await reader.read()).value
    } catch {
      return { chunks, size, complete: false }
    }
    if (!value) return { chunks, size, complete: true }
    size += value.length
    try {
      budget.unpack(value.length, size)
    } catch (e) {
      // Without this, the rest would still be unpacked.
      stopped = true
      await reader.cancel().catch(() => undefined)
      throw e
    }
    chunks.push(value)
  }
}

interface Decoded {
  readonly bytes: Uint8Array
  /** False if the data is cut off or damaged, and `bytes` is what could be read. */
  readonly complete: boolean
}

const inflate = async (data: Uint8Array, budget: Budget): Promise<Decoded> => {
  // Starting a decompressor takes a while, too.
  budget.visit(data.length + 5000)
  // zlib ("deflate") first; some writers emit raw deflate.
  let result = await decompress(data, "deflate", budget)
  if (!result.complete) {
    const raw = await decompress(data, "deflate-raw", budget)
    if (raw.complete) result = raw
    else {
      // Truncated or slightly corrupt zlib data: keep what could be read.
      // This waits a few milliseconds, and hardly any PDF has more than one such part.
      budget.visit(100_000)
      result = await decompress(data, "deflate", budget, true)
      if (result.size === 0) throw new Error("FlateDecode failed")
    }
  }
  const out = new Uint8Array(result.size)
  let o = 0
  for (const c of result.chunks) {
    out.set(c, o)
    o += c.length
  }
  return { bytes: out, complete: result.complete }
}

const asciiHex = (data: Uint8Array, budget: Budget) => {
  budget.visit(data.length)
  let digits = 0
  for (const c of data) if ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66)) digits++
  const size = Math.ceil(digits / 2)
  budget.unpack(size, size)
  return hexBytes(data)
}

const ascii85 = (data: Uint8Array, budget: Budget): Uint8Array => {
  budget.visit(data.length)
  let start = 0
  while (WS.has(data[start] ?? 0) && start < data.length) start++
  if (data[start] === 0x3c && data[start + 1] === 0x7e) start += 2 // <~
  // Five characters stand for four bytes, but a single z does, too. So the size first, to count it before it is kept.
  let end = start
  let count = 0
  let length = 0
  for (; end < data.length; end++) {
    const c = data[end]!
    if (WS.has(c)) continue
    if (c === 0x7e) {
      let next = end + 1
      while (WS.has(data[next] ?? -1)) next++
      if (data[next] === 0x3e) break // ~>
    }
    if ((c === 0x7a && count === 0) || ++count === 5) {
      length += 4
      count = 0
    }
  }
  if (count) length += count - 1
  budget.unpack(length, length)

  const out = new Uint8Array(length)
  let size = 0
  let v = 0
  const put = (n: number) => {
    for (let k = 0; k < n; k++) out[size++] = (v >>> (24 - 8 * k)) & 255
    count = v = 0
  }
  count = 0
  for (let i = start; i < end; i++) {
    const c = data[i]!
    if (WS.has(c)) continue
    if (c === 0x7a && count === 0) put(4)
    else {
      v = v * 85 + c - 33
      if (++count === 5) put(4)
    }
  }
  if (count) {
    const n = count
    while (count++ < 5) v = v * 85 + 84
    put(n - 1)
  }
  return out
}

const unpredict = (data: Uint8Array, parms: PdfDict | undefined, budget: Budget): Uint8Array => {
  const predictor = num(parms?.get("Predictor")) ?? 1
  if (predictor < 2) return data
  budget.visit(data.length)
  const colors = int(parms?.get("Colors")) ?? 1
  const bpc = int(parms?.get("BitsPerComponent")) ?? 8
  const columns = int(parms?.get("Columns")) ?? 1
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8))
  const rowLen = Math.ceil((colors * bpc * columns) / 8)
  if (!(rowLen > 0)) throw new Error("bad predictor")
  if (predictor === 2) {
    const out = Uint8Array.from(data)
    for (let r = 0; r < out.length; r += rowLen) for (let i = r + bpp; i < Math.min(r + rowLen, out.length); i++) out[i] = (out[i]! + out[i - bpp]!) & 255
    return out
  }
  // PNG predictors: each row prefixed by a filter-type byte.
  const rows = Math.floor(data.length / (rowLen + 1))
  if (rows === 0) return new Uint8Array() // the length of a row is not to be trusted
  const out = new Uint8Array(rows * rowLen)
  let prev = new Uint8Array(rowLen)
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]!
    const row = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1))
    const cur = new Uint8Array(rowLen)
    for (let i = 0; i < rowLen; i++) {
      const a = i >= bpp ? cur[i - bpp]! : 0
      const b = prev[i]!
      const c = i >= bpp ? prev[i - bpp]! : 0
      const x = row[i]!
      cur[i] =
        type === 0
          ? x
          : type === 1
            ? (x + a) & 255
            : type === 2
              ? (x + b) & 255
              : type === 3
                ? (x + ((a + b) >> 1)) & 255
                : (x + paeth(a, b, c)) & 255
    }
    out.set(cur, r * rowLen)
    prev = cur
  }
  return out
}
const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

const num = (v: PdfValue | undefined) => (typeof v === "number" ? v : undefined)
/** For sizes, counts and positions. */
const int = (v: PdfValue | PdfString | undefined) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined)
const name = (v: PdfValue | undefined) => (v instanceof PdfName ? v.name : undefined)

const decode = async (dict: PdfDict, data: Uint8Array, resolve: (v: PdfValue | undefined) => PdfValue | undefined, budget: Budget): Promise<Decoded> => {
  const f = resolve(dict.get("Filter"))
  if (Array.isArray(f)) budget.filters(f.length)
  const filters = Array.isArray(f) ? f.map((x) => name(resolve(x))) : f ? [name(f)] : []
  const p = resolve(dict.get("DecodeParms"))
  let out = data
  let complete = true
  for (const [i, filter] of filters.entries()) {
    const own = Array.isArray(p) ? resolve(p[i]) : i === 0 ? p : undefined
    const parm = own instanceof Map ? own : undefined
    if (filter === "FlateDecode" || filter === "Fl") {
      const inflated = await inflate(out, budget)
      out = unpredict(inflated.bytes, parm, budget)
      complete &&= inflated.complete
    } else if (filter === "ASCIIHexDecode" || filter === "AHx") out = asciiHex(out, budget)
    else if (filter === "ASCII85Decode" || filter === "A85") out = ascii85(out, budget)
    else throw new Error(`unsupported stream filter ${filter}`)
  }
  return { bytes: out, complete }
}
/** The content of a stream, or what can be read of it. */
const decodeStream = async (...args: Parameters<typeof decode>): Promise<Uint8Array> => (await decode(...args)).bytes

// ---------------------------------------------------------------------------------------------
// Document

/** Damaged parts are skipped, but a limit ends the reading. */
const passLimit = (e: unknown) => {
  if (e instanceof PdfLimitError) throw e
}

const isDigit = (c: number | undefined) => c !== undefined && c >= 0x30 && c <= 0x39

/** Where "12 0 obj" is in the file. From the word backwards, as that never reads a part twice. */
function* objectStarts(text: string, b: Uint8Array): Generator<{ readonly num: number; readonly start: number; readonly end: number }> {
  for (let at = text.indexOf("obj"); at >= 0; at = text.indexOf("obj", at + 3)) {
    const end = at + 3
    if (end < b.length && !WS.has(b[end]!) && !DELIM.has(b[end]!) && /\w/.test(text[end]!)) continue
    let i = at
    const back = (is: (c: number) => boolean) => {
      const from = i
      while (i > 0 && is(b[i - 1]!)) i--
      return from - i
    }
    const isSpace = (c: number) => WS.has(c)
    if (!back(isSpace) || !back(isDigit) || !back(isSpace)) continue
    const digits = back(isDigit)
    if (digits < 1 || digits > String(MAX_NUMBER).length || (i > 0 && !WS.has(b[i - 1]!) && !DELIM.has(b[i - 1]!))) continue
    yield { num: Number(text.slice(i, i + digits)), start: i, end }
  }
}

/** The length of a stream that does not say it correctly: up to "endstream", without the line break before it. */
const measure = (b: Uint8Array, start: number, budget: Budget) => {
  const word = [0x65, 0x6e, 0x64, 0x73, 0x74, 0x72, 0x65, 0x61, 0x6d] // endstream
  let end = start
  while (end < b.length && !(b[end] === word[0] && word.every((c, k) => b[end + k] === c))) end++
  budget.visit(end - start)
  let length = end - start
  while (length > 0 && (b[start + length - 1] === 10 || b[start + length - 1] === 13)) length--
  return length
}

/** Where an object is: after its "12 0 obj", or in an object stream. */
type Place = { readonly at: number; readonly stream?: { readonly start: number; readonly length: number } } | { readonly container: Container; readonly offset: number }
interface Container {
  readonly data: Uint8Array
  /** Where its objects start, by their index. */
  readonly offsets: ReadonlyArray<number | undefined>
  /** Their numbers, if the file has to be read without its cross-reference table. */
  readonly numbers: ReadonlyArray<number | undefined>
}

/**
 * The objects of a file. Only their places are kept; an object is read when it is asked for. Large tagged
 * PDFs have hundreds of thousands, of which an invoice needs a handful.
 */
class PdfObjects {
  private readonly b: Uint8Array
  private readonly text: string
  /** Offsets may not count what stands before it. */
  private readonly header: number
  private readonly budget: Budget
  private places = new Map<number, Place>()
  /** By the position of their stream. */
  private readonly containers = new Map<number, Container | undefined>()
  private readonly kept = new Map<number, PdfObject | undefined>()
  /** Places from a scan of the file, for objects that the table places wrongly. */
  private scanned: Map<number, Place> | undefined
  /** Whether an object could not be read at its place in the table. An earlier version may be readable. */
  private damaged = false

  private constructor(b: Uint8Array, budget: Budget) {
    this.b = b
    this.text = latin1(b)
    this.header = Math.max(0, this.text.indexOf("%PDF-"))
    this.budget = budget
  }

  static async open(b: Uint8Array, budget: Budget): Promise<PdfObjects> {
    const objects = new PdfObjects(b, budget)
    const table = await objects.readTable()
    if (table) await objects.usePlaces(table)
    else objects.places = objects.scanned = await objects.scan()
    if (budget.exceeded) throw budget.exceeded
    return objects
  }

  /** An object, which then stays in memory. */
  get(n: number): PdfObject | undefined {
    if (this.kept.has(n) || !this.places.has(n)) return this.kept.get(n)
    this.kept.set(n, undefined) // for one that needs itself
    const object = this.budget.keep(() => this.read(n))
    this.kept.set(n, object)
    return object
  }

  /** What a value stands for, following references. */
  resolve(v: PdfValue | PdfString | undefined): PdfValue | PdfString | undefined {
    for (let i = 0; i < 32 && v instanceof PdfRef; i++) v = this.get(v.num)?.value
    return v
  }

  /** The numbers of all objects. */
  numbers() {
    return this.places.keys()
  }

  /** An object that is forgotten at the next `release` of the budget. */
  look(n: number): PdfObject | undefined {
    return this.kept.get(n) ?? this.read(n)
  }

  /**
   * If an object could not be read so far, look for all versions of the objects, once. True if that was done, and
   * reading again may find more: an update of the PDF may have a damaged version of an object, but not the first.
   */
  async findEarlier(): Promise<boolean> {
    if (!this.damaged || this.scanned) return false
    this.scanned = await this.scan()
    return true
  }

  private read(n: number): PdfObject | undefined {
    const place = this.places.get(n)
    const object = place && this.readAt(place)
    if (object || !place || this.places === this.scanned) return object
    this.damaged = true
    if (!this.scanned) return undefined
    const other = this.scanned.get(n)
    return other && this.readAt(other)
  }

  /** Undefined if there is no readable object. */
  private readAt(place: Place): PdfObject | undefined {
    try {
      if ("container" in place) {
        return { value: new Parser(place.container.data, this.budget, place.offset).value() }
      }
      const { value, streamStart } = this.parse(place.at)
      if (streamStart === undefined || !(value instanceof Map)) return { value }
      const { start, length } = place.stream ?? { start: streamStart, length: this.lengthOf(value, streamStart, (n) => this.numberAt(this.places.get(n))) }
      return { value, stream: { data: this.b.subarray(start, start + length) } }
    } catch (e) {
      passLimit(e)
      return undefined
    }
  }

  /** The value at a place, and where the data of its stream starts. */
  private parse(at: number): { readonly value: PdfValue | PdfString; readonly streamStart?: number } {
    const { b } = this
    const p = new Parser(b, this.budget, at)
    const value = p.value()
    p.skipWs()
    if (!this.text.startsWith("stream", p.pos) || !STOP[b[p.pos + 6] ?? 0]) return { value }
    p.pos += 6
    if (b[p.pos] === 13) p.pos++
    if (b[p.pos] === 10) p.pos++
    return { value, streamStart: p.pos }
  }

  /** A length that is an object of its own. */
  private numberAt(place: Place | undefined): number | undefined {
    if (!place || "container" in place) return undefined
    const p = new Parser(this.b, this.budget, place.at)
    p.skipWs()
    const digits = p.token()
    return /^\+?\d+$/.test(digits) ? int(Number(digits)) : undefined
  }

  /** The stated length of a stream if it ends there, or else the distance to its end. */
  private lengthOf(dict: PdfDict, start: number, lookUp: (n: number) => number | undefined): number {
    const v = dict.get("Length")
    const stated = v instanceof PdfRef ? lookUp(v.num) : int(v)
    if (stated !== undefined && start + stated <= this.b.length && /^\s{0,4}endstream/.test(this.text.slice(start + stated, start + stated + 13))) return stated
    return measure(this.b, start, this.budget)
  }

  private async openContainer(place: Place | undefined): Promise<Container | undefined> {
    // Only streams of the file itself can hold objects.
    if (!place || "container" in place) return undefined
    if (this.containers.has(place.at)) return this.containers.get(place.at)
    this.containers.set(place.at, undefined) // what cannot be read is not tried again
    const object = this.readAt(place)
    if (!object?.stream || !(object.value instanceof Map)) return undefined
    const dict = object.value
    try {
      const data = await decodeStream(dict, object.stream.data, (v) => this.resolve(v) as PdfValue | undefined, this.budget)
      const count = int(dict.get("N")) ?? 0
      const first = int(dict.get("First")) ?? 0
      const p = new Parser(data, this.budget)
      const [numbers, offsets]: Array<Array<number | undefined>> = [[], []]
      const sum = (v: number | undefined) => (v === undefined ? undefined : first + v)
      for (let i = 0; i < count; i++) {
        this.budget.keep(() => this.budget.object(2 * VALUE))
        numbers!.push(int(p.value()))
        offsets!.push(sum(int(p.value())))
        this.budget.release()
      }
      const container = { data, offsets: offsets!, numbers: numbers! }
      this.containers.set(place.at, container)
      return container
    } catch (e) {
      passLimit(e)
      return undefined
    }
  }

  // --- Cross-reference table ---------------------------------------------------------------------

  /** Places by the table (authoritative for incremental updates). Undefined if it is unusable. */
  private async readTable(): Promise<Map<number, TableEntry> | undefined> {
    const { b, text, header, budget } = this
    const sx = text.lastIndexOf("startxref")
    if (sx < 0) return undefined
    const entries = new Map<number, TableEntry>()
    const add = (n: number, entry: TableEntry) => {
      if (n <= MAX_NUMBER && !entries.has(n)) entries.set(n, entry)
    }
    const count = () => budget.keep(() => budget.object(ENTRY))
    try {
      let offset: number | undefined = Number(/startxref\s+(\d+)/.exec(text.slice(sx, sx + 1000))?.[1])
      const visited = new Set<number>()
      while (offset !== undefined && !Number.isNaN(offset) && !visited.has(offset)) {
        visited.add(offset)
        count()
        let trailer: PdfDict
        const tableAt = [offset, offset + header].find((o) => text.startsWith("xref", o))
        if (tableAt !== undefined) {
          const p = new Parser(b, budget, tableAt + 4)
          for (;;) {
            p.skipWs()
            const t = p.token()
            if (t === "trailer") break
            if (!/^\d+$/.test(t)) throw new Error("bad xref table")
            p.skipWs()
            const rows = Number(p.token())
            for (let i = 0; i < rows; i++) {
              count()
              p.skipWs()
              const off = Number(p.token())
              p.skipWs()
              p.token()
              p.skipWs()
              const kind = p.token()
              if (kind === "n") add(Number(t) + i, { offset: off })
              else if (kind === "f") add(Number(t) + i, { offset: -1 })
              budget.release()
            }
          }
          trailer = p.value() as PdfDict
          const stm = int(trailer.get("XRefStm"))
          if (stm !== undefined) await this.readTableStream(stm, count, add)
        } else trailer = await this.readTableStream(offset, count, add)
        offset = int(trailer.get("Prev"))
        budget.release()
      }
    } catch (e) {
      passLimit(e)
      return undefined
    } finally {
      budget.release()
    }
    return entries.size ? entries : undefined
  }

  /** Like a table, but packed. Returns its trailer. */
  private async readTableStream(offset: number, count: () => void, add: (n: number, entry: TableEntry) => void): Promise<PdfDict> {
    const { dict, data } = await this.streamAt(offset)
    const ints = (v: PdfValue | undefined, most: number) => {
      if (!Array.isArray(v) || !v.every((x) => (int(x) ?? Infinity) <= most)) throw new Error("bad xref stream")
      return v as number[]
    }
    const w = ints(dict.get("W"), 8)
    if (w.length < 3) throw new Error("bad xref stream")
    const index = dict.has("Index") ? ints(dict.get("Index"), Number.MAX_SAFE_INTEGER) : [0, int(dict.get("Size")) ?? 0]
    const rowLen = w[0]! + w[1]! + w[2]!
    const field = (row: number, start: number, len: number, dflt: number) => {
      if (len === 0) return dflt
      let v = 0
      for (let k = 0; k < len; k++) v = v * 256 + data[row * rowLen + start + k]!
      return v
    }
    let row = 0
    for (let i = 0; i < index.length; i += 2)
      for (let k = 0; k < index[i + 1]!; k++, row++) {
        if ((row + 1) * rowLen > data.length) break
        count()
        const n = index[i]! + k
        const type = field(row, 0, w[0]!, 1)
        const f2 = field(row, w[0]!, w[1]!, 0)
        if (type === 1) add(n, { offset: f2 })
        else if (type === 2) add(n, { container: f2, index: field(row, w[0]! + w[1]!, w[2]!, 0) })
        else add(n, { offset: -1 })
      }
    return dict
  }

  /** The stream that starts at an offset, for the table itself. */
  private async streamAt(offset: number) {
    const at = this.startAt(offset)
    const o = at && this.parse(at.end)
    if (!o || !(o.value instanceof Map) || o.streamStart === undefined) throw new Error("no stream")
    const length = this.lengthOf(o.value, o.streamStart, () => undefined)
    return { dict: o.value, data: await decodeStream(o.value, this.b.subarray(o.streamStart, o.streamStart + length), (v) => v, this.budget) }
  }

  /** The object that starts at an offset. */
  private startAt(offset: number): { readonly num: number; readonly end: number } | undefined {
    this.budget.visit(40)
    for (const off of [offset, offset + this.header]) {
      const m = /^(\d+)\s+(\d+)\s+obj\b/.exec(this.text.slice(off, off + 40))
      if (m) return { num: Number(m[1]), end: off + m[0].length }
    }
    return undefined
  }

  private async usePlaces(entries: ReadonlyMap<number, TableEntry>): Promise<void> {
    const missing: number[] = []
    const direct = new Map<number, Place>()
    for (const [n, e] of entries) {
      if ("container" in e || e.offset < 0) continue
      const at = this.startAt(e.offset)
      if (at?.num === n) direct.set(n, { at: at.end })
      else missing.push(n)
    }
    if (missing.length) {
      // Wrong offsets (common in hand-edited or badly written PDFs): fill the gaps from a scan of the
      // file, keeping every object that the table places correctly.
      this.scanned = await this.scan()
      for (const n of missing) {
        const place = this.scanned.get(n)
        if (place) this.places.set(n, place)
      }
    }
    for (const [n, place] of direct) this.places.set(n, place)
    for (const [n, e] of entries) {
      if (!("container" in e)) continue
      const place = this.places.get(e.container)
      if (place && "at" in place && !this.containers.has(place.at) && !this.readAt(place)) {
        // Damaged, so an earlier version of the whole stream.
        this.scanned ??= await this.scan()
        const other = this.scanned.get(e.container)
        if (other) this.places.set(e.container, other)
      }
      const container = await this.openContainer(this.places.get(e.container))
      const offset = container?.offsets[e.index]
      if (container && offset !== undefined) this.places.set(n, { container, offset })
      this.budget.release()
    }
  }

  // --- Without a table -----------------------------------------------------------------------------

  /** Look for "n g obj", skipping the data of streams, where other PDFs may be; later definitions win. */
  private async scan(): Promise<Map<number, Place>> {
    const { budget } = this
    const starts = [...this.countStarts()]
    // Where a length may be that is an object of its own.
    const last = new Map(starts.map((m) => [m.num, { at: m.end }]))
    const places = new Map<number, Place>()
    const streams = new Set<number>()
    let skipUntil = 0
    for (const { num: n, start, end: at } of starts) {
      if (start < skipUntil) continue
      budget.release()
      let o: ReturnType<PdfObjects["parse"]>
      try {
        o = this.parse(at)
      } catch (e) {
        passLimit(e)
        continue
      }
      streams.delete(n)
      if (o.streamStart === undefined || !(o.value instanceof Map)) {
        places.set(n, { at })
        continue
      }
      const length = this.lengthOf(o.value, o.streamStart, (num) => this.numberAt(last.get(num)))
      skipUntil = o.streamStart + length
      places.set(n, { at, stream: { start: o.streamStart, length } })
      if (name(o.value.get("Type")) === "ObjStm") streams.add(n)
    }
    budget.release()
    // Objects of the file itself come before those in object streams (incremental updates).
    const direct = new Set(places.keys())
    const usual = this.places
    this.places = places // for what the streams refer to
    for (const n of streams) {
      const container = await this.openContainer(places.get(n))
      container?.numbers.forEach((num, i) => {
        const offset = container.offsets[i]
        if (num === undefined || offset === undefined || num > MAX_NUMBER || direct.has(num)) return
        budget.keep(() => budget.object(ENTRY))
        places.set(num, { container, offset })
      })
      budget.release()
    }
    this.places = usual
    this.kept.clear() // an object may have another place in the table
    return places
  }

  private *countStarts() {
    for (const m of objectStarts(this.text, this.b)) {
      this.budget.keep(() => this.budget.object(2 * ENTRY))
      yield m
    }
  }
}
type TableEntry = { readonly offset: number } | { readonly container: number; readonly index: number }

/** Without its middle, as the end of a file name says what the file is. The even numbers keep UTF-16 intact. */
const shorten = (b: Uint8Array) => (b.length > 2000 ? Uint8Array.from([...b.subarray(0, 1000), ...b.subarray(b.length - 1000 + (b.length % 2))]) : b)

const decodeText = (s: PdfValue | PdfString | undefined, short = false): string | undefined => {
  if (!(s instanceof PdfString)) return undefined
  const b = short ? shorten(s.bytes) : s.bytes
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2))
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2))
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3))
  return latin1(b) // PDFDocEncoding ≈ Latin-1 for file names
}

export interface Attachment {
  readonly name: string
  readonly bytes: Uint8Array
  readonly relationship?: string
  /** The file is cut off or damaged, and `bytes` is only what could be read. */
  readonly incomplete?: true
}

/** Rejects with an error named `PdfLimitError` if the PDF takes up too much memory. */
export const listAttachments = async (pdf: Uint8Array): Promise<Attachment[]> => {
  const budget = new Budget(pdf.length)
  const objects = await PdfObjects.open(pdf, budget)
  const resolve = (v: PdfValue | PdfString | undefined): PdfValue | undefined => {
    const value = objects.resolve(v)
    return value instanceof PdfString ? undefined : value
  }
  /** By the number of their stream. */
  const out = new Map<number, Attachment>()
  /** Returns the number of the stream if it was added. `again` is what the same object has added before. */
  const readFile = async (fs: PdfObject["value"] | undefined, again?: number): Promise<number | undefined> => {
    const ef = fs instanceof Map ? resolve(fs.get("EF")) : undefined
    if (!(fs instanceof Map) || !(ef instanceof Map)) return undefined
    const ref = ef.get("UF") ?? ef.get("F")
    const streamNum = ref instanceof PdfRef ? ref.num : undefined
    if (streamNum === undefined || (out.has(streamNum) && streamNum !== again)) return undefined
    const stream = objects.get(streamNum)
    if (!stream?.stream || !(stream.value instanceof Map)) return undefined
    budget.file(out.size + 1)
    const nameRaw = fs.get("UF") ?? fs.get("F")
    // Many files may share one long name.
    const fileName = decodeText(nameRaw instanceof PdfRef ? objects.get(nameRaw.num)?.value : nameRaw, true) ?? `attachment-${streamNum}`
    try {
      const { bytes, complete } = await decode(stream.value, stream.stream.data, resolve, budget)
      const rel = name(resolve(fs.get("AFRelationship")))
      out.set(streamNum, { name: fileName, bytes, ...(rel ? { relationship: rel } : {}), ...(complete ? {} : { incomplete: true }) })
      return streamNum
    } catch (e) {
      passLimit(e) // undecodable attachment: skip
      return undefined
    }
  }
  for (const n of objects.numbers()) {
    const added = await readFile(objects.look(n)?.value)
    if (await objects.findEarlier()) await readFile(objects.look(n)?.value, added)
    budget.release()
  }
  if (budget.exceeded) throw budget.exceeded
  return [...out.values()]
}

const looksLikeInvoice = (b: Uint8Array) => /<(\w+:)?(CrossIndustryInvoice|Invoice|CreditNote)\b/.test(latin1(b.subarray(0, 4096)))

/** Whether the last tag closes the root element. Comments and the like may contain anything, so they are skipped. */
const isWholeInvoice = (b: Uint8Array) => {
  const xml = latin1(b)
  let last = ""
  for (let at = xml.indexOf("<"); at >= 0; at = xml.indexOf("<", at)) {
    const close = xml.startsWith("<!--", at) ? "-->" : xml.startsWith("<![CDATA[", at) ? "]]>" : xml.startsWith("<?", at) ? "?>" : ">"
    const end = xml.indexOf(close, at + (close === "-->" ? 4 : 1))
    if (end < 0) return false
    if (close === ">") last = xml.slice(at + 1, end)
    at = end + close.length
  }
  return /^\/(\w+:)?(CrossIndustryInvoice|Invoice|CreditNote)\s*$/.test(last)
}

export const extractInvoiceFromPdf = async (pdf: Uint8Array): Promise<ExtractResult> => {
  try {
    return await extractInvoice(pdf)
  } catch (e) {
    // Also what the runtime throws, such as a RangeError for a text that is too long.
    return { ok: false, error: `could not read PDF: ${(e as Error).message}` }
  }
}

/** For messages: the PDF may contain any number of names of any length. */
const listed = (names: ReadonlyArray<string>) => {
  const shown = names.slice(0, 10).map((n) => (n.length > 100 ? `${n.slice(0, 100)}…` : n))
  return `${shown.join(", ")}${names.length > shown.length ? ` and ${names.length - shown.length} more` : ""}`
}

const extractInvoice = async (pdf: Uint8Array): Promise<ExtractResult> => {
  // Encrypted PDFs (even with an empty user password) encrypt embedded streams too.
  const encrypted = /\/Encrypt\s/.test(latin1(pdf.subarray(Math.max(0, pdf.length - 4096))))
  let attachments: Attachment[]
  try {
    attachments = await listAttachments(pdf)
  } catch (e) {
    if (!encrypted || e instanceof PdfLimitError) throw e
    attachments = []
  }
  if (encrypted && !attachments.some((a) => looksLikeInvoice(a.bytes))) return { ok: false, error: "the PDF is encrypted; embedded files cannot be read" }
  const names = attachments.map((a) => a.name)
  const byName = (n: string) => attachments.find((a) => a.name.toLowerCase() === n)
  const chosen = INVOICE_NAMES.map(byName).find((a) => a && looksLikeInvoice(a.bytes)) ?? attachments.find((a) => a.name.toLowerCase().endsWith(".xml") && looksLikeInvoice(a.bytes))
  if (!chosen)
    return {
      ok: false,
      error: attachments.length ? `no invoice XML among the PDF's attachments (${listed(names)})` : "the PDF has no embedded files; it is not a ZUGFeRD / Factur-X invoice",
    }
  if (chosen.incomplete && !isWholeInvoice(chosen.bytes)) return { ok: false, error: `the invoice in the PDF is cut off or damaged (${listed([chosen.name])})` }
  // Parsed, an element takes up many times the space of its tags.
  let markup = 0
  for (const c of chosen.bytes) if (c === 0x3c /* < */ || c === 0x3d /* = */) markup++
  if (markup > MAX_MARKUP) return { ok: false, error: `the invoice in the PDF is too large: it has too many tags and attributes` }
  return { ok: true, value: { name: chosen.name, bytes: chosen.bytes, attachments: names } }
}
