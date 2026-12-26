// A PDF as objects that can be changed and written again. Reading is that of extract.ts; writing
// starts a new file with every object still in use, which also repairs what PDF/A forbids in the
// file structure (offsets, line ends, stream lengths, LZW, leftovers of earlier versions).
import { decode, latin1, Parser, type PdfDict, PdfName, type PdfObject, PdfObjects, PdfRef, PdfString, type PdfValue } from "./extract.ts"
import { Budget, MAX_WORK, type PdfLimitError } from "./limits.ts"

export { PdfName, PdfRef, PdfString, Parser, latin1 }
export type { PdfDict }

/** extract.ts types strings separately because it treats them as no value. */
export type Value = PdfValue | PdfString
export interface Stream {
  readonly dict: PdfDict
  data: Uint8Array
}

export const nameOf = (v: Value | undefined): string | undefined => (v instanceof PdfName ? v.name : undefined)
export const isDict = (v: Value | undefined): v is PdfDict => v instanceof Map

const encoder = new TextEncoder()
export const concat = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

export const deflate = async (data: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer())

/** Values of a dictionary, without the entries that are undefined. */
export const dict = (entries: Readonly<Record<string, Value | undefined>>): PdfDict =>
  new Map(Object.entries(entries).filter((e): e is [string, PdfValue] => e[1] !== undefined))
export const pdfName = (name: string) => new PdfName(name)
/** A text string: ASCII as it is, anything else as UTF-16. */
export const text = (s: string): PdfString => {
  if (/^[\x20-\x7e]*$/.test(s)) return new PdfString(encoder.encode(s))
  const out = new Uint8Array(2 + s.length * 2)
  out.set([0xfe, 0xff])
  for (let i = 0; i < s.length; i++) out.set([s.charCodeAt(i) >> 8, s.charCodeAt(i) & 255], 2 + i * 2)
  return new PdfString(out)
}

const writeNumber = (n: number) => {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n)
  const s = String(n)
  return s.includes("e") ? n.toFixed(10).replace(/\.?0+$/, "") : s
}
const writeName = (name: string) => `/${name.replace(/[^!-~]|[()<>[\]{}/%#]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`)}`
const DIGITS = Uint8Array.from("0123456789abcdef", (c) => c.charCodeAt(0))
const hex = (b: Uint8Array) => {
  const out = new Uint8Array(b.length * 2)
  b.forEach((c, i) => {
    out[i * 2] = DIGITS[c >> 4]!
    out[i * 2 + 1] = DIGITS[c & 15]!
  })
  return latin1(out)
}
const writeString = (b: Uint8Array) =>
  b.every((c) => c >= 0x20 && c <= 0x7e) ? `(${latin1(b).replace(/[\\()]/g, "\\$&")})` : `<${hex(b)}>`

export const writeValue = (v: Value, ref: (r: PdfRef) => string): string => {
  if (v === null) return "null"
  if (typeof v === "number") return writeNumber(v)
  if (typeof v !== "object") return String(v)
  if (v instanceof PdfName) return writeName(v.name)
  if (v instanceof PdfRef) return ref(v)
  if (v instanceof PdfString) return writeString(v.bytes)
  if (Array.isArray(v)) return `[${v.map((x) => writeValue(x, ref)).join(" ")}]`
  return `<<${[...v].map(([k, x]) => `${writeName(k)} ${writeValue(x, ref)}`).join(" ")}>>`
}

/** The number of the first new object of a document. */
export const FIRST = -1

export class PdfDocument {
  readonly objects: Map<number, { value: PdfValue | PdfString; stream?: { data: Uint8Array } }>
  readonly root: PdfRef
  readonly info: PdfValue | undefined
  /** The part of the file's identity that stays the same when it changes. */
  readonly id: PdfString | undefined
  /** The number of the next new object. They are negative, as a file may refer to any other number, also to an object it does not have. */
  private next = FIRST
  private readonly budget: Budget
  /** For what is read again. */
  readonly work: Budget
  private readonly decoded = new Set<PdfDict>()

  constructor(objects: Map<number, PdfObject>, trailer: PdfDict, budget = new Budget(0), fileSize = 0) {
    // Reading the same part again must not allow for more work.
    this.work = new Budget(fileSize, MAX_WORK, 0)
    this.budget = budget
    this.objects = objects as PdfDocument["objects"]
    this.root = trailer.get("Root") as PdfRef
    const id = this.get(trailer.get("ID"))
    const first = Array.isArray(id) ? (this.get(id[0]) as Value) : undefined
    // Programs write 16 or 32 bytes. Anything much longer is no identity, and PDF/A limits texts.
    this.id = first instanceof PdfString && first.bytes.length > 0 && first.bytes.length <= 255 ? first : undefined
    // It has to be an object of its own.
    const info = trailer.get("Info")
    this.info = isDict(info) ? this.add(info) : this.dict(info) ? info : undefined
  }

  /** What a value stands for. A reference leads to it directly, see `settle`. */
  get(v: Value | undefined): Value | undefined {
    if (v instanceof PdfRef) v = this.objects.get(v.num)?.value
    // Any number of objects may share one long list, and whoever asks for it goes through it.
    if (Array.isArray(v)) this.work.visit(v.length)
    return v === null ? undefined : v
  }
  dict(v: Value | undefined): PdfDict | undefined {
    const d = this.get(v)
    return isDict(d) ? d : undefined
  }
  array(v: Value | undefined): PdfValue[] | undefined {
    const a = this.get(v)
    return Array.isArray(a) ? a : undefined
  }
  name(v: Value | undefined): string | undefined {
    return nameOf(this.get(v))
  }
  integer(v: Value | undefined): number | undefined {
    const n = this.number(v)
    return Number.isInteger(n) ? n : undefined
  }
  number(v: Value | undefined): number | undefined {
    const n = this.get(v)
    return typeof n === "number" ? n : undefined
  }
  stream(v: Value | undefined): Stream | undefined {
    const o = v instanceof PdfRef ? this.objects.get(v.num) : undefined
    const s = o?.stream
    if (!s || !isDict(o.value)) return undefined
    return { dict: o.value, get data() { return s.data }, set data(d) { s.data = d } } // prettier-ignore
  }
  /** Rejects if the content is damaged or cut off, as its rest would then not be checked. */
  async decode(s: Stream): Promise<Uint8Array> {
    const budget = this.decoded.has(s.dict) ? this.work : this.budget
    this.decoded.add(s.dict)
    const { bytes, complete } = await decode(s.dict, s.data, (v) => this.get(v) as PdfValue | undefined, budget)
    if (!complete) throw new Error("the content is damaged")
    return bytes
  }
  /** Count something that stays in memory. */
  keep(bytes: number) {
    this.budget.keep(() => this.budget.object(bytes))
  }
  /** Set once a limit is reached. Whoever ignores damaged parts must look here at the end. */
  get exceeded(): PdfLimitError | undefined {
    return this.budget.exceeded ?? this.work.exceeded
  }

  /** A reference to the object that holds this value. A value that is written where it is used becomes an object of its own. */
  refTo(v: Value): PdfRef {
    return v instanceof PdfRef ? v : this.add(v)
  }
  add(value: Value, data?: Uint8Array): PdfRef {
    this.objects.set(this.next, { value, ...(data ? { stream: { data } } : {}) })
    return new PdfRef(this.next--, 0)
  }
  async addCompressed(entries: PdfDict, data: Uint8Array): Promise<PdfRef> {
    entries.set("Filter", pdfName("FlateDecode"))
    return this.add(entries, await deflate(data))
  }

  /** The numbers of all objects in use, in the order they are found. */
  used(): number[] {
    const found = new Set<number>()
    const visit = (v: Value) => {
      if (v instanceof PdfRef) {
        if (this.objects.has(v.num)) found.add(v.num)
      } else if (Array.isArray(v)) v.forEach(visit)
      else if (isDict(v)) for (const x of v.values()) visit(x)
    }
    visit(this.root)
    if (this.info) visit(this.info)
    for (const n of found) visit(this.objects.get(n)!.value) // grows while it runs
    return [...found]
  }

  /** Where programs begin to read. */
  trailer(size: number, id: PdfString): PdfDict {
    return dict({ Size: size, Root: this.root, Info: this.info, ID: [this.id ?? id, id] as unknown as PdfValue })
  }

  write(): Uint8Array {
    const order = this.used()
    const numbers = new Map(order.map((n, i) => [n, i + 1]))
    const ref = (r: PdfRef) => (numbers.has(r.num) ? `${numbers.get(r.num)} 0 R` : "null")
    // The comment of four high bytes marks the file as binary.
    const chunks: Uint8Array[] = [Uint8Array.from([...encoder.encode("%PDF-1.7\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 10])]
    let at = chunks[0]!.length
    const push = (chunk: Uint8Array | string) => {
      const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk
      chunks.push(bytes)
      at += bytes.length
    }
    const offsets: number[] = []
    for (const n of order) {
      const { value, stream } = this.objects.get(n)!
      offsets.push(at)
      push(`${numbers.get(n)} 0 obj\n`)
      if (stream) {
        push(`${writeValue(new Map([...(value as PdfDict), ["Length", stream.data.length]]), ref)}\nstream\n`)
        push(stream.data)
        push("\nendstream")
      } else push(writeValue(value, ref))
      push("\nendobj\n")
    }
    const id = new PdfString(fingerprint(chunks))
    const start = at
    push(`xref\n0 ${order.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`)
    push(`trailer\n${writeValue(this.trailer(order.length + 1, id), ref)}\nstartxref\n${start}\n%%EOF\n`)
    return concat(chunks)
  }
}

/** 16 bytes that tell files apart. No secret, so a plain hash (FNV-1a with four seeds) will do. */
const fingerprint = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x7f4a7c15]
  for (const chunk of chunks)
    for (let i = 0; i < chunk.length; i++) {
      const k = i & 3
      h[k] = Math.imul(h[k]! ^ chunk[i]! ^ (h[(k + 1) & 3]! >>> 15), 0x01000193)
    }
  return Uint8Array.from(h.flatMap((x) => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]))
}

/** The trailer, or in its place the last catalog. */
const trailerOf = (file: PdfObjects, objects: ReadonlyMap<number, PdfObject>): PdfDict | undefined => {
  const trailer = file.trailer()
  if (trailer) return trailer
  for (const [num, o] of [...objects].reverse()) if (o.value instanceof Map && nameOf(o.value.get("Type")) === "Catalog") return new Map([["Root", new PdfRef(num, 0)]])
  return undefined
}

/** Longer names have no meaning in PDF, and with many references to one, the file would grow. */
const MAX_INLINE = 127

/**
 * Makes everything in use say directly what it stands for, once and for the whole document: a name, number or
 * true/false stands where it is used, a reference leads to a list, dictionary, stream or text, and an entry without a
 * value is gone. So no check after it can mistake a value behind a reference for something else.
 *
 * Returns the number of an object that is in use and in the file, but cannot be read. Its content would be lost.
 */
const settle = (objects: ReadonlyMap<number, PdfObject>, trailer: PdfDict, isUnreadable: (n: number) => boolean): { readonly trailer: PdfDict; readonly unreadable: number | undefined } => {
  let unreadable: number | undefined
  const ends = new Map<number, number | undefined>()
  /** The last object of a chain of references. Undefined if there is none. */
  const endOf = (from: number): number | undefined => {
    const chain = new Set<number>()
    let n = from
    while (!ends.has(n)) {
      if (chain.has(n)) unreadable ??= n // a circle
      const next = chain.has(n) ? undefined : objects.get(n)?.value
      if (!(next instanceof PdfRef)) {
        const isThere = !chain.has(n) && objects.has(n)
        if (!isThere && isUnreadable(n)) unreadable ??= n
        ends.set(n, isThere ? n : undefined)
        break
      }
      chain.add(n)
      n = next.num
    }
    for (const x of chain) ends.set(x, ends.get(n))
    return ends.get(n)
  }
  const used = new Set<number>()
  const settled = (v: PdfValue): PdfValue => {
    if (v instanceof PdfRef) {
      const n = endOf(v.num)
      const value = n === undefined ? null : objects.get(n)!.value
      if (value === null || typeof value === "number" || typeof value === "boolean" || (value instanceof PdfName && value.name.length <= MAX_INLINE)) return value
      used.add(n!)
      return n === v.num ? v : new PdfRef(n!, 0)
    }
    if (Array.isArray(v)) v.forEach((x, i) => (v[i] = settled(x)))
    else if (isDict(v))
      for (const [key, x] of v) {
        const value = settled(x)
        if (value === null) v.delete(key)
        else if (value !== x) v.set(key, value)
      }
    return v
  }
  const start = settled(new Map(["Root", "Info", "ID"].flatMap((key) => (trailer.has(key) ? [[key, trailer.get(key)!]] : [])))) as PdfDict
  for (const n of used) settled(objects.get(n)!.value as PdfValue) // grows while it runs
  return { trailer: start, unreadable }
}

/** Undefined if the bytes hold no readable catalog. Throws a PdfLimitError if they describe too much. The trailer says whether the file is encrypted. */
export const openPdf = async (bytes: Uint8Array): Promise<{ readonly doc: PdfDocument; readonly encrypted: boolean; readonly unreadable?: string | undefined } | undefined> => {
  const budget = new Budget(bytes.length)
  const file = await PdfObjects.open(bytes, budget)
  const objects = new Map<number, PdfObject>()
  for (const { num } of file.all()) {
    const object = file.get(num)
    // Not an earlier version: the pages would show something else than the PDF does.
    if (object && !file.isUnreadable(num)) objects.set(num, object)
  }
  const trailer = trailerOf(file, objects)
  if (budget.exceeded) throw budget.exceeded
  // In an encrypted file with object streams not even the catalog is readable.
  const encrypted = trailer ? trailer.get("Encrypt") !== undefined : /\/Encrypt\s/.test(latin1(bytes.subarray(Math.max(0, bytes.length - 4096))))
  if (encrypted) return { doc: new PdfDocument(new Map(), new Map(), budget, bytes.length), encrypted }
  if (!trailer) return undefined
  const { trailer: start, unreadable } = settle(objects, trailer, (n) => file.isUnreadable(n))
  if (budget.exceeded) throw budget.exceeded
  return { doc: new PdfDocument(objects, start, budget, bytes.length), encrypted, unreadable: file.skipped ?? (unreadable === undefined ? undefined : `object ${unreadable}`) }
}
