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
/** A PDF string: raw bytes (decoding depends on use). */
class PdfString {
  readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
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
/** Rough sizes in memory: any value, and what a dictionary needs on top. */
const VALUE = 48
const DICTIONARY = 250
const ENTRY = 150 // of a cross-reference table
const MAX_DEPTH = 500
/** PDF allows names of 127 bytes, but a number may have any number of digits. The test files of veraPDF have one with 65,571. */
const MAX_TOKEN = 100_000
const DELIM = new Set([...("()<>[]{}/%".split("").map((c) => c.charCodeAt(0)))])
/** What ends a name or number, as a table, as every byte of them is looked up. */
const STOP = Uint8Array.from({ length: 256 }, (_, c) => (WS.has(c) || DELIM.has(c) ? 1 : 0))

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
      while (this.pos < this.b.length && WS.has(this.b[this.pos]!)) this.pos++
      if (this.b[this.pos] === 0x25 /* % */) {
        while (this.pos < this.b.length && this.b[this.pos] !== 10 && this.b[this.pos] !== 13) this.pos++
        continue
      }
      if (this.pos > start) this.budget.visit(this.pos - start)
      return
    }
  }

  token(): string {
    const start = this.pos
    const end = Math.min(this.b.length, start + MAX_TOKEN + 1)
    while (this.pos < end && !STOP[this.b[this.pos]!]) this.pos++
    const length = this.pos - start
    this.budget.visit(length)
    if (length > MAX_TOKEN) throw new Error("a name or number is too long")
    this.budget.object(length)
    return latin1(this.b.subarray(start, this.pos))
  }

  value(): PdfValue | PdfString {
    if (++this.depth > MAX_DEPTH) throw new Error("PDF objects are nested too deeply")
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
    if (c === undefined) throw new Error("unexpected end of PDF")
    if (c === 0x2f /* / */) {
      this.pos++
      return new PdfName(this.token().replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))))
    }
    if (c === 0x3c /* < */) {
      if (this.b[this.pos + 1] === 0x3c) return this.dict()
      return this.hexString()
    }
    if (c === 0x28 /* ( */) return this.literalString()
    if (c === 0x5b /* [ */) {
      this.pos++
      const arr: PdfValue[] = []
      for (;;) {
        this.skipWs()
        if (this.b[this.pos] === 0x5d) {
          this.pos++
          return arr
        }
        arr.push(this.value() as PdfValue)
      }
    }
    const tok = this.token()
    if (tok === "") {
      this.pos++
      return null
    }
    if (tok === "true") return true
    if (tok === "false") return false
    if (tok === "null") return null
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(tok)) {
      // Possibly "n g R".
      if (/^\d+$/.test(tok)) {
        const save = this.pos
        this.skipWs()
        const gen = this.token()
        if (/^\d+$/.test(gen)) {
          this.skipWs()
          if (this.b[this.pos] === 0x52 /* R */ && (WS.has(this.b[this.pos + 1] ?? 32) || DELIM.has(this.b[this.pos + 1] ?? 32))) {
            this.pos++
            return new PdfRef(Number(tok), Number(gen))
          }
        }
        this.pos = save
      }
      return Number(tok)
    }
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
      if (!(k instanceof PdfName)) throw new Error("dictionary key is not a name")
      d.set(k.name, this.value() as PdfValue)
    }
  }

  hexString(): PdfString {
    const start = ++this.pos
    while (this.pos < this.b.length && this.b[this.pos] !== 0x3e) this.pos++
    const digits = this.b.subarray(start, this.pos++)
    this.budget.visit(digits.length)
    this.budget.object(digits.length / 2)
    return new PdfString(hexBytes(digits))
  }

  literalString(): PdfString {
    const start = ++this.pos
    // The end first, so that the bytes can be counted before they are kept.
    let depth = 1
    for (; this.pos < this.b.length; this.pos++) {
      const c = this.b[this.pos]
      if (c === 0x5c /* \ */) this.pos++
      else if (c === 0x28) depth++
      else if (c === 0x29 && --depth === 0) break
    }
    const end = Math.min(this.pos, this.b.length)
    this.pos = end + 1
    this.budget.visit(end - start)
    this.budget.object(end - start)
    const out = new Uint8Array(end - start)
    let size = 0
    for (let i = start; i < end; ) {
      const c = this.b[i++]!
      if (c !== 0x5c) {
        out[size++] = c
        continue
      }
      const n = this.b[i++]
      if (n === undefined) break
      const escaped = ESCAPES[n]
      if (escaped !== undefined) out[size++] = escaped
      else if (n >= 0x30 && n <= 0x37) {
        let v = n - 0x30
        for (let k = 0; k < 2 && this.b[i]! >= 0x30 && this.b[i]! <= 0x37; k++) v = v * 8 + (this.b[i++]! - 0x30)
        out[size++] = v & 0xff
      } else if (n === 13) {
        if (this.b[i] === 10) i++
      } else if (n !== 10) out[size++] = n
    }
    return new PdfString(out.slice(0, size))
  }
}
const ESCAPES: Readonly<Record<number, number>> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12, 0x28: 0x28, 0x29: 0x29, 0x5c: 0x5c }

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
  budget.visit(4 * data.length)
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
    if (digits < 1 || digits > 10 || (i > 0 && !WS.has(b[i - 1]!) && !DELIM.has(b[i - 1]!))) continue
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

/** Objects via the xref chain (authoritative for incremental updates). Undefined if the chain is unusable. */
const readObjectsXref = async (b: Uint8Array, budget: Budget): Promise<Map<number, PdfObject> | undefined> => {
  const text = latin1(b)
  const sx = text.lastIndexOf("startxref")
  if (sx < 0) return undefined
  const header = text.indexOf("%PDF-")
  const entries = new Map<number, { type: 1; offset: number } | { type: 2; stream: number; index: number }>()
  const objAt = (offset: number) => {
    for (const off of [offset, offset + Math.max(0, header)]) {
      const m = /^(\d+)\s+(\d+)\s+obj\b/.exec(text.slice(off, off + 40))
      if (m) return { off, m }
    }
    return undefined
  }
  const parseObjAt = (offset: number) => {
    const at = objAt(offset)
    if (!at) throw new Error(`no object at offset ${offset}`)
    const p = new Parser(b, budget, at.off + at.m[0].length)
    const value = p.value()
    p.skipWs()
    const save = p.pos
    let streamStart: number | undefined
    if (p.token() === "stream") {
      if (b[p.pos] === 13) p.pos++
      if (b[p.pos] === 10) p.pos++
      streamStart = p.pos
    } else p.pos = save
    return { num: Number(at.m[1]), value, streamStart }
  }
  const lengthOf = (dict: PdfDict, start: number, resolveNum: (v: PdfValue | undefined) => number | undefined) => {
    const l = int(resolveNum(dict.get("Length")))
    const endsAt = (pos: number) => /^\s{0,3}endstream/.test(latin1(b.subarray(pos, pos + 12)))
    if (l !== undefined && start + l <= b.length && endsAt(start + l)) return l
    return measure(b, start, budget)
  }
  try {
    let offset: number | undefined = Number(/startxref\s+(\d+)/.exec(text.slice(sx))?.[1])
    const visited = new Set<number>()
    while (offset !== undefined && !Number.isNaN(offset) && !visited.has(offset)) {
      visited.add(offset)
      let trailer: PdfDict
      const tableAt = [offset, offset + Math.max(0, header)].find((o) => text.startsWith("xref", o))
      if (tableAt !== undefined) {
        const p = new Parser(b, budget, tableAt + 4)
        for (;;) {
          p.skipWs()
          const t = p.token()
          if (t === "trailer") break
          if (!/^\d+$/.test(t)) throw new Error("bad xref table")
          p.skipWs()
          const count = Number(p.token())
          for (let i = 0; i < count; i++) {
            budget.object(ENTRY)
            p.skipWs()
            const off = Number(p.token())
            p.skipWs()
            p.token()
            p.skipWs()
            const kind = p.token()
            const n = Number(t) + i
            if (kind === "n" && !entries.has(n)) entries.set(n, { type: 1, offset: off })
            else if (kind === "f" && !entries.has(n)) entries.set(n, { type: 1, offset: -1 })
          }
        }
        trailer = p.value() as PdfDict
        const stm = int(trailer.get("XRefStm"))
        if (stm !== undefined) await readXrefStream(stm)
      } else {
        trailer = await readXrefStream(offset)
      }
      const prev = int(trailer.get("Prev"))
      offset = prev
    }
    async function readXrefStream(off: number): Promise<PdfDict> {
      const o = parseObjAt(off)
      if (!(o.value instanceof Map) || o.streamStart === undefined) throw new Error("bad xref stream")
      const dict = o.value
      const data = await decodeStream(dict, b.subarray(o.streamStart, o.streamStart + lengthOf(dict, o.streamStart, num)), (v) => v, budget)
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
          budget.object(ENTRY)
          const n = index[i]! + k
          const type = field(row, 0, w[0]!, 1)
          const f2 = field(row, w[0]!, w[1]!, 0)
          const f3 = field(row, w[0]! + w[1]!, w[2]!, 0)
          if (entries.has(n)) continue
          if (type === 1) entries.set(n, { type: 1, offset: f2 })
          else if (type === 2) entries.set(n, { type: 2, stream: f2, index: f3 })
          else entries.set(n, { type: 1, offset: -1 })
        }
      return dict
    }
  } catch (e) {
    passLimit(e)
    return undefined
  }
  if (entries.size === 0) return undefined

  // Load objects.
  const direct = new Map<number, { value: PdfValue | PdfString; streamStart?: number }>()
  for (const [n, e] of entries) {
    if (e.type !== 1 || e.offset < 0) continue
    try {
      const o = parseObjAt(e.offset)
      if (o.num === n) direct.set(n, { value: o.value, ...(o.streamStart !== undefined ? { streamStart: o.streamStart } : {}) })
    } catch (e) {
      passLimit(e) // missing object: ignore
    }
  }
  const missing = [...entries].filter(([n, e]) => e.type === 1 && e.offset >= 0 && !direct.has(n)).map(([n]) => n)
  const resolveNum = (v: PdfValue | undefined) => (v instanceof PdfRef ? num(direct.get(v.num)?.value as PdfValue) : num(v))
  const objects = new Map<number, PdfObject>()
  if (missing.length) {
    // Wrong offsets in the xref table (common in hand-edited or badly written PDFs): fill the gaps
    // from a full scan, keeping every object the xref located correctly.
    const scanned = await readObjectsScan(b, budget)
    for (const n of missing) {
      const o = scanned.get(n)
      if (o) objects.set(n, o)
    }
  }
  for (const [n, o] of direct) {
    if (o.streamStart !== undefined && o.value instanceof Map) objects.set(n, { value: o.value, stream: { data: b.subarray(o.streamStart, o.streamStart + lengthOf(o.value, o.streamStart, resolveNum)) } })
    else objects.set(n, { value: o.value })
  }
  const objStms = new Map<number, Array<PdfValue | PdfString>>()
  for (const [n, e] of entries) {
    if (e.type !== 2) continue
    let members = objStms.get(e.stream)
    if (!members) {
      members = []
      const s = objects.get(e.stream)
      if (s?.stream && s.value instanceof Map) {
        try {
          const data = await decodeStream(s.value, s.stream.data, (v) => (v instanceof PdfRef ? (objects.get(v.num)?.value as PdfValue) : v), budget)
          const count = int(s.value.get("N")) ?? 0
          const first = int(s.value.get("First")) ?? 0
          const hp = new Parser(data, budget)
          const offs: number[] = []
          for (let i = 0; i < count; i++) {
            hp.value()
            offs.push(hp.value() as number)
          }
          members = offs.map((off) => new Parser(data, budget, first + off).value())
        } catch (e) {
          passLimit(e)
        }
      }
      objStms.set(e.stream, members)
    }
    const v = members[e.index]
    if (v !== undefined) objects.set(n, { value: v })
  }
  return objects
}

const readObjects = async (b: Uint8Array, budget: Budget): Promise<Map<number, PdfObject>> => {
  const objects = (await readObjectsXref(b, budget)) ?? (await readObjectsScan(b, budget))
  if (budget.exceeded) throw budget.exceeded
  return objects
}

/** Fallback without xref: scan for "n g obj", skipping stream bodies; later definitions win. */
const readObjectsScan = async (b: Uint8Array, budget: Budget): Promise<Map<number, PdfObject>> => {
  const text = latin1(b)
  const matches: Array<{ readonly num: number; readonly start: number; readonly end: number }> = []
  for (const m of objectStarts(text, b)) {
    budget.object(64)
    matches.push(m)
  }
  const parseAt = (m: { readonly end: number }) => {
    const p = new Parser(b, budget, m.end)
    const value = p.value()
    p.skipWs()
    const save = p.pos
    const kw = p.token()
    let streamStart: number | undefined
    if (kw === "stream") {
      if (b[p.pos] === 13) p.pos++
      if (b[p.pos] === 10) p.pos++
      streamStart = p.pos
    } else p.pos = save
    return { value, ...(streamStart !== undefined ? { streamStart } : {}) }
  }
  // Pass 1 (naive, may include objects inside uncompressed embedded PDFs): only to resolve
  // indirect /Length values.
  const naive = new Map<number, PdfValue | PdfString>()
  for (const m of matches) {
    try {
      naive.set(m.num, parseAt(m).value)
    } catch (e) {
      passLimit(e)
    }
  }
  const endsAt = (pos: number) => {
    let q = pos
    while (WS.has(b[q] ?? 0) && q < pos + 4) q++
    return latin1(b.subarray(q, q + 9)) === "endstream"
  }
  // Pass 2: sequential, skipping stream bodies so embedded files' objects are not mistaken for ours.
  const raw = new Map<number, { value: PdfValue | PdfString; streamStart?: number; length?: number }>()
  let skipUntil = 0
  for (const m of matches) {
    if (m.start < skipUntil) continue
    let o: { value: PdfValue | PdfString; streamStart?: number }
    try {
      o = parseAt(m)
    } catch (e) {
      passLimit(e)
      continue
    }
    let length: number | undefined
    if (o.streamStart !== undefined && o.value instanceof Map) {
      const l = o.value.get("Length")
      const stated = int(l instanceof PdfRef ? naive.get(l.num) : l)
      length = stated !== undefined && o.streamStart + stated <= b.length && endsAt(o.streamStart + stated) ? stated : measure(b, o.streamStart, budget)
      skipUntil = o.streamStart + length
    }
    raw.set(m.num, { ...o, ...(length !== undefined ? { length } : {}) })
  }
  const resolveRaw = (v: PdfValue | undefined): PdfValue | undefined => {
    for (let i = 0; i < 32 && v instanceof PdfRef; i++) v = raw.get(v.num)?.value as PdfValue | undefined
    return v
  }
  const objects = new Map<number, PdfObject>()
  for (const [n, o] of raw) {
    if (o.streamStart === undefined || !(o.value instanceof Map)) {
      objects.set(n, { value: o.value })
      continue
    }
    const data = b.subarray(o.streamStart, o.streamStart + (o.length ?? 0))
    objects.set(n, { value: o.value, stream: { data } })
  }
  // Expand object streams; objects defined directly in the file take precedence (incremental updates).
  for (const o of [...objects.values()]) {
    const dict = o.value
    if (!(dict instanceof Map) || name(dict.get("Type")) !== "ObjStm" || !o.stream) continue
    try {
      const data = await decodeStream(dict, o.stream.data, (v) => resolveRaw(v), budget)
      const count = int(dict.get("N")) ?? 0
      const first = int(dict.get("First")) ?? 0
      const hp = new Parser(data, budget)
      const pairs: Array<[number, number]> = []
      for (let i = 0; i < count; i++) pairs.push([hp.value() as number, hp.value() as number])
      for (const [objNum, off] of pairs) {
        if (raw.has(objNum) && objects.has(objNum)) continue
        objects.set(objNum, { value: new Parser(data, budget, first + off).value() })
      }
    } catch (e) {
      passLimit(e) // ignore broken object stream
    }
  }
  return objects
}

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
  const objects = await readObjects(pdf, budget)
  const resolve = (v: PdfValue | PdfString | undefined): PdfValue | undefined => {
    for (let i = 0; i < 32 && v instanceof PdfRef; i++) v = objects.get(v.num)?.value
    return v instanceof PdfString ? undefined : v
  }
  const out: Attachment[] = []
  const seen = new Set<number>()
  for (const o of objects.values()) {
    const fs = o.value
    if (!(fs instanceof Map)) continue
    const ef = resolve(fs.get("EF"))
    if (!(ef instanceof Map)) continue
    const ref = ef.get("UF") ?? ef.get("F")
    const streamNum = ref instanceof PdfRef ? ref.num : undefined
    if (streamNum === undefined || seen.has(streamNum)) continue
    const stream = objects.get(streamNum)
    if (!stream?.stream || !(stream.value instanceof Map)) continue
    seen.add(streamNum)
    budget.file(seen.size)
    const nameRaw = fs.get("UF") ?? fs.get("F")
    // Many files may share one long name.
    const fileName = decodeText(nameRaw instanceof PdfRef ? objects.get(nameRaw.num)?.value : nameRaw, true) ?? `attachment-${streamNum}`
    try {
      const { bytes, complete } = await decode(stream.value, stream.stream.data, resolve, budget)
      const rel = name(resolve(fs.get("AFRelationship")))
      out.push({ name: fileName, bytes, ...(rel ? { relationship: rel } : {}), ...(complete ? {} : { incomplete: true }) })
    } catch (e) {
      passLimit(e) // undecodable attachment: skip
    }
  }
  if (budget.exceeded) throw budget.exceeded
  return out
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
