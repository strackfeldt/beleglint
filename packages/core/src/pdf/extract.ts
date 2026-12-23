// Extract the embedded invoice XML from a ZUGFeRD / Factur-X / XRechnung-in-PDF document.
//
// Small, dependency-free PDF reader that only does what attachment extraction needs:
// - finds every indirect object by scanning for "n g obj" (no reliance on the xref table, so
//   broken or incrementally updated files work; later definitions win);
// - expands compressed object streams (/Type /ObjStm), so PDF 1.5+ files with xref streams work;
// - decodes stream filters FlateDecode (via DecompressionStream), ASCIIHexDecode, ASCII85Decode,
//   with PNG/TIFF predictors;
// - reads file specifications (/EF) and their names (/UF, /F; PDFDocEncoding or UTF-16).
// PDF/A-3 conformance is NOT checked.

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
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return s
}

const WS = new Set([0, 9, 10, 12, 13, 32])
const DELIM = new Set([...("()<>[]{}/%".split("").map((c) => c.charCodeAt(0)))])

class Parser {
  readonly b: Uint8Array
  pos: number
  constructor(b: Uint8Array, pos = 0) {
    this.b = b
    this.pos = pos
  }

  skipWs() {
    for (;;) {
      while (this.pos < this.b.length && WS.has(this.b[this.pos]!)) this.pos++
      if (this.b[this.pos] === 0x25 /* % */) {
        while (this.pos < this.b.length && this.b[this.pos] !== 10 && this.b[this.pos] !== 13) this.pos++
        continue
      }
      return
    }
  }

  token(): string {
    const start = this.pos
    while (this.pos < this.b.length && !WS.has(this.b[this.pos]!) && !DELIM.has(this.b[this.pos]!)) this.pos++
    return latin1(this.b.subarray(start, this.pos))
  }

  value(): PdfValue | PdfString {
    this.skipWs()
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
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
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
    this.pos++
    let hex = ""
    while (this.pos < this.b.length && this.b[this.pos] !== 0x3e) {
      const ch = String.fromCharCode(this.b[this.pos]!)
      if (/[0-9A-Fa-f]/.test(ch)) hex += ch
      this.pos++
    }
    this.pos++
    if (hex.length % 2) hex += "0"
    const out = new Uint8Array(hex.length / 2)
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
    return new PdfString(out)
  }

  literalString(): PdfString {
    this.pos++
    const out: number[] = []
    let depth = 1
    while (this.pos < this.b.length) {
      const c = this.b[this.pos++]!
      if (c === 0x5c /* \ */) {
        const n = this.b[this.pos++]!
        const map: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12, 0x28: 0x28, 0x29: 0x29, 0x5c: 0x5c }
        if (map[n] !== undefined) out.push(map[n]!)
        else if (n >= 0x30 && n <= 0x37) {
          let v = n - 0x30
          for (let k = 0; k < 2 && this.b[this.pos]! >= 0x30 && this.b[this.pos]! <= 0x37; k++) v = v * 8 + (this.b[this.pos++]! - 0x30)
          out.push(v & 0xff)
        } else if (n === 13) {
          if (this.b[this.pos] === 10) this.pos++
        } else if (n !== 10) out.push(n)
        continue
      }
      if (c === 0x28) depth++
      if (c === 0x29 && --depth === 0) break
      out.push(c)
    }
    return new PdfString(Uint8Array.from(out))
  }
}

// ---------------------------------------------------------------------------------------------
// Filters

const inflate = async (data: Uint8Array): Promise<Uint8Array> => {
  // zlib ("deflate") first; some writers emit raw deflate.
  for (const format of ["deflate", "deflate-raw"] as const) {
    try {
      const ds = new DecompressionStream(format)
      const out = new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(ds))
      return new Uint8Array(await out.arrayBuffer())
    } catch {
      // try next / fall through
    }
  }
  // Truncated streams: decompress as much as possible.
  return inflatePartial(data)
}

/** Best effort for slightly corrupt zlib data: read chunks until the decoder errors. */
const inflatePartial = async (data: Uint8Array): Promise<Uint8Array> => {
  const ds = new DecompressionStream("deflate")
  const writer = ds.writable.getWriter()
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => undefined)
  writer.close().catch(() => undefined)
  const reader = ds.readable.getReader()
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
    }
  } catch {
    // keep what we have
  }
  if (chunks.length === 0) throw new Error("FlateDecode failed")
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

const asciiHex = (data: Uint8Array) => new Parser(Uint8Array.from([0x3c, ...data.filter((c) => c !== 0x3e), 0x3e])).hexString().bytes

const ascii85 = (data: Uint8Array): Uint8Array => {
  const s = latin1(data).replace(/\s+/g, "").replace(/^<~/, "").replace(/~>.*$/, "")
  const out: number[] = []
  let group: number[] = []
  for (const ch of s) {
    if (ch === "z" && group.length === 0) {
      out.push(0, 0, 0, 0)
      continue
    }
    group.push(ch.charCodeAt(0) - 33)
    if (group.length === 5) {
      let v = 0
      for (const g of group) v = v * 85 + g
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)
      group = []
    }
  }
  if (group.length) {
    const n = group.length
    while (group.length < 5) group.push(84)
    let v = 0
    for (const g of group) v = v * 85 + g
    out.push(...[(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].slice(0, n - 1))
  }
  return Uint8Array.from(out)
}

const unpredict = (data: Uint8Array, parms: PdfDict | undefined): Uint8Array => {
  const predictor = num(parms?.get("Predictor")) ?? 1
  if (predictor < 2) return data
  const colors = num(parms?.get("Colors")) ?? 1
  const bpc = num(parms?.get("BitsPerComponent")) ?? 8
  const columns = num(parms?.get("Columns")) ?? 1
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8))
  const rowLen = Math.ceil((colors * bpc * columns) / 8)
  if (predictor === 2) {
    const out = Uint8Array.from(data)
    for (let r = 0; r < out.length; r += rowLen) for (let i = r + bpp; i < Math.min(r + rowLen, out.length); i++) out[i] = (out[i]! + out[i - bpp]!) & 255
    return out
  }
  // PNG predictors: each row prefixed by a filter-type byte.
  const rows = Math.floor(data.length / (rowLen + 1))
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
const name = (v: PdfValue | undefined) => (v instanceof PdfName ? v.name : undefined)

const decodeStream = async (dict: PdfDict, data: Uint8Array, resolve: (v: PdfValue | undefined) => PdfValue | undefined): Promise<Uint8Array> => {
  const f = resolve(dict.get("Filter"))
  const filters = Array.isArray(f) ? f.map((x) => name(resolve(x))) : f ? [name(f)] : []
  const p = resolve(dict.get("DecodeParms"))
  const parms = Array.isArray(p) ? p.map((x) => resolve(x)) : [p]
  let out = data
  for (const [i, filter] of filters.entries()) {
    const parm = parms[i] instanceof Map ? (parms[i] as PdfDict) : undefined
    if (filter === "FlateDecode" || filter === "Fl") out = unpredict(await inflate(out), parm)
    else if (filter === "ASCIIHexDecode" || filter === "AHx") out = asciiHex(out)
    else if (filter === "ASCII85Decode" || filter === "A85") out = ascii85(out)
    else throw new Error(`unsupported stream filter ${filter}`)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Document

const OBJ_RE = /(\d+)\s+(\d+)\s+obj\b/g

const indexOfBytes = (b: Uint8Array, needle: string, from: number) => {
  const n = Array.from(needle, (c) => c.charCodeAt(0))
  outer: for (let i = from; i <= b.length - n.length; i++) {
    for (let k = 0; k < n.length; k++) if (b[i + k] !== n[k]) continue outer
    return i
  }
  return -1
}

/** Objects via the xref chain (authoritative for incremental updates). Undefined if the chain is unusable. */
const readObjectsXref = async (b: Uint8Array): Promise<Map<number, PdfObject> | undefined> => {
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
    const p = new Parser(b, at.off + at.m[0].length)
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
    const l = resolveNum(dict.get("Length"))
    const endsAt = (pos: number) => /^\s{0,3}endstream/.test(latin1(b.subarray(pos, pos + 12)))
    if (l !== undefined && start + l <= b.length && endsAt(start + l)) return l
    const end = indexOfBytes(b, "endstream", start)
    let len = end >= 0 ? end - start : b.length - start
    while (len > 0 && (b[start + len - 1] === 10 || b[start + len - 1] === 13)) len--
    return len
  }
  try {
    let offset: number | undefined = Number(/startxref\s+(\d+)/.exec(text.slice(sx))?.[1])
    const visited = new Set<number>()
    while (offset !== undefined && !Number.isNaN(offset) && !visited.has(offset)) {
      visited.add(offset)
      let trailer: PdfDict
      const tableAt = [offset, offset + Math.max(0, header)].find((o) => text.startsWith("xref", o))
      if (tableAt !== undefined) {
        const p = new Parser(b, tableAt + 4)
        for (;;) {
          p.skipWs()
          const t = p.token()
          if (t === "trailer") break
          if (!/^\d+$/.test(t)) throw new Error("bad xref table")
          p.skipWs()
          const count = Number(p.token())
          for (let i = 0; i < count; i++) {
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
        const stm = num(trailer.get("XRefStm"))
        if (stm !== undefined) await readXrefStream(stm)
      } else {
        trailer = await readXrefStream(offset)
      }
      const prev = num(trailer.get("Prev"))
      offset = prev
    }
    async function readXrefStream(off: number): Promise<PdfDict> {
      const o = parseObjAt(off)
      if (!(o.value instanceof Map) || o.streamStart === undefined) throw new Error("bad xref stream")
      const dict = o.value
      const data = await decodeStream(dict, b.subarray(o.streamStart, o.streamStart + lengthOf(dict, o.streamStart, num)), (v) => v)
      const w = (dict.get("W") as number[]).map(Number)
      const index = (dict.get("Index") as number[] | undefined) ?? [0, num(dict.get("Size")) ?? 0]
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
  } catch {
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
    } catch {
      // missing object: ignore
    }
  }
  const missing = [...entries].filter(([n, e]) => e.type === 1 && e.offset >= 0 && !direct.has(n)).map(([n]) => n)
  const resolveNum = (v: PdfValue | undefined) => (v instanceof PdfRef ? num(direct.get(v.num)?.value as PdfValue) : num(v))
  const objects = new Map<number, PdfObject>()
  if (missing.length) {
    // Wrong offsets in the xref table (common in hand-edited or badly written PDFs): fill the gaps
    // from a full scan, keeping every object the xref located correctly.
    const scanned = await readObjectsScan(b)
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
          const data = await decodeStream(s.value, s.stream.data, (v) => (v instanceof PdfRef ? (objects.get(v.num)?.value as PdfValue) : v))
          const count = num(s.value.get("N")) ?? 0
          const first = num(s.value.get("First")) ?? 0
          const hp = new Parser(data)
          const offs: number[] = []
          for (let i = 0; i < count; i++) {
            hp.value()
            offs.push(hp.value() as number)
          }
          members = offs.map((off) => new Parser(data, first + off).value())
        } catch {
          // ignore
        }
      }
      objStms.set(e.stream, members)
    }
    const v = members[e.index]
    if (v !== undefined) objects.set(n, { value: v })
  }
  return objects
}

const readObjects = async (b: Uint8Array): Promise<Map<number, PdfObject>> => (await readObjectsXref(b)) ?? readObjectsScan(b)

/** Fallback without xref: scan for "n g obj", skipping stream bodies; later definitions win. */
const readObjectsScan = async (b: Uint8Array): Promise<Map<number, PdfObject>> => {
  const text = latin1(b)
  const matches = [...text.matchAll(OBJ_RE)].filter((m) => m.index === 0 || WS.has(b[m.index - 1]!) || DELIM.has(b[m.index - 1]!))
  const parseAt = (m: RegExpMatchArray) => {
    const p = new Parser(b, m.index! + m[0].length)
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
      naive.set(Number(m[1]), parseAt(m).value)
    } catch {
      // ignore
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
    if (m.index! < skipUntil) continue
    let o: { value: PdfValue | PdfString; streamStart?: number }
    try {
      o = parseAt(m)
    } catch {
      continue
    }
    let length: number | undefined
    if (o.streamStart !== undefined && o.value instanceof Map) {
      let lv = o.value.get("Length")
      if (lv instanceof PdfRef) lv = naive.get(lv.num) as PdfValue
      if (typeof lv === "number" && o.streamStart + lv <= b.length && endsAt(o.streamStart + lv)) length = lv
      else {
        const end = indexOfBytes(b, "endstream", o.streamStart)
        length = end >= 0 ? end - o.streamStart : b.length - o.streamStart
        while (length > 0 && (b[o.streamStart + length - 1] === 10 || b[o.streamStart + length - 1] === 13)) length--
      }
      skipUntil = o.streamStart + length
    }
    raw.set(Number(m[1]), { ...o, ...(length !== undefined ? { length } : {}) })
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
      const data = await decodeStream(dict, o.stream.data, (v) => resolveRaw(v))
      const count = num(dict.get("N")) ?? 0
      const first = num(dict.get("First")) ?? 0
      const hp = new Parser(data)
      const pairs: Array<[number, number]> = []
      for (let i = 0; i < count; i++) pairs.push([hp.value() as number, hp.value() as number])
      for (const [objNum, off] of pairs) {
        if (raw.has(objNum) && objects.has(objNum)) continue
        objects.set(objNum, { value: new Parser(data, first + off).value() })
      }
    } catch {
      // ignore broken object stream
    }
  }
  return objects
}

const decodeText = (s: PdfValue | PdfString | undefined): string | undefined => {
  if (!(s instanceof PdfString)) return undefined
  const b = s.bytes
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2))
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2))
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3))
  return latin1(b) // PDFDocEncoding ≈ Latin-1 for file names
}

export interface Attachment {
  readonly name: string
  readonly bytes: Uint8Array
  readonly relationship?: string
}

export const listAttachments = async (pdf: Uint8Array): Promise<Attachment[]> => {
  const objects = await readObjects(pdf)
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
    const nameRaw = fs.get("UF") ?? fs.get("F")
    const fileName = decodeText(nameRaw instanceof PdfRef ? objects.get(nameRaw.num)?.value : nameRaw) ?? `attachment-${streamNum}`
    try {
      const bytes = await decodeStream(stream.value, stream.stream.data, resolve)
      const rel = name(resolve(fs.get("AFRelationship")))
      out.push({ name: fileName, bytes, ...(rel ? { relationship: rel } : {}) })
    } catch {
      // undecodable attachment: skip
    }
  }
  return out
}

const looksLikeInvoice = (b: Uint8Array) => /<(\w+:)?(CrossIndustryInvoice|Invoice|CreditNote)\b/.test(latin1(b.subarray(0, 4096)))

export const extractInvoiceFromPdf = async (pdf: Uint8Array): Promise<ExtractResult> => {
  if (/\/Encrypt\s/.test(latin1(pdf.subarray(Math.max(0, pdf.length - 4096))))) {
    // Encrypted PDFs (even with an empty user password) encrypt embedded streams too.
    const atts = await listAttachments(pdf).catch(() => [])
    if (!atts.some((a) => looksLikeInvoice(a.bytes))) return { ok: false, error: "the PDF is encrypted; embedded files cannot be read" }
  }
  let attachments: Attachment[]
  try {
    attachments = await listAttachments(pdf)
  } catch (e) {
    return { ok: false, error: `could not read PDF: ${(e as Error).message}` }
  }
  const names = attachments.map((a) => a.name)
  const byName = (n: string) => attachments.find((a) => a.name.toLowerCase() === n)
  const chosen = INVOICE_NAMES.map(byName).find((a) => a && looksLikeInvoice(a.bytes)) ?? attachments.find((a) => a.name.toLowerCase().endsWith(".xml") && looksLikeInvoice(a.bytes))
  if (!chosen)
    return {
      ok: false,
      error: attachments.length ? `no invoice XML among the PDF's attachments (${names.join(", ")})` : "the PDF has no embedded files; it is not a ZUGFeRD / Factur-X invoice",
    }
  return { ok: true, value: { name: chosen.name, bytes: chosen.bytes, attachments: names } }
}
