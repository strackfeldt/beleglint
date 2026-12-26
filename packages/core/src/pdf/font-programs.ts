// Reads embedded font programs as far as PDF/A needs it: which glyph a code or name shows and how
// wide it is. TrueType, CFF and Type 1; a program that cannot be read throws.
import { CFF_STRINGS, STANDARD } from "./encodings.ts"
import { concat, latin1, Parser, type Value } from "./document.ts"
import { hexBytes } from "./extract.ts"
import { Budget } from "./limits.ts"
import { runType1 } from "./postscript.ts"

/** Widths are in thousandths of the font size. */
export interface SimpleProgram {
  /** Built-in encoding: the glyph name for each code. */
  readonly encoding: ReadonlyArray<string | undefined>
  /** Undefined if there is no such glyph. */
  readonly widthOf: (glyph: string) => number | undefined
}
export interface CidProgram {
  /** Undefined if there is no such glyph. */
  readonly widthOf: (cid: number) => number | undefined
}

// ---------------------------------------------------------------------------------------------
// TrueType

export interface Cmap {
  readonly platform: number
  readonly encoding: number
  readonly glyph: (code: number) => number
}
export interface TrueType {
  readonly view: DataView
  readonly tables: ReadonlyMap<string, Table>
  readonly unitsPerEm: number
  readonly glyphs: number
  readonly cmaps: ReadonlyArray<Cmap>
  /** In font units. */
  readonly advance: (gid: number) => number
}

/** The tables of a TrueType or OpenType font. Programs stumble over a damaged table even if they have no use for it. */
export const readTables = (bytes: Uint8Array): ReadonlyMap<string, Table> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const start = latin1(bytes.subarray(0, 4)) === "ttcf" ? view.getUint32(12) : 0
  const tables = new Map<string, Table>()
  for (let i = 0, o = start + 12; i < view.getUint16(start + 4); i++, o += 16) {
    const name = latin1(bytes.subarray(o, o + 4))
    const table = { offset: view.getUint32(o + 8), length: view.getUint32(o + 12) }
    if (tables.has(name)) throw new Error(`two ${name} tables`)
    if (table.offset + table.length > bytes.length) throw new Error(`the ${name} table is cut off`)
    tables.set(name, table)
  }
  return tables
}

export const readTrueType = (bytes: Uint8Array): TrueType => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (o: number) => view.getUint16(o)
  const u32 = (o: number) => view.getUint32(o)
  const tables = readTables(bytes)
  const table = (name: string) => {
    const t = tables.get(name)
    if (!t) throw new Error(`no ${name} table`)
    return t.offset
  }
  const metrics = Math.max(1, u16(table("hhea") + 34))
  const hmtx = table("hmtx")
  const glyphs = u16(table("maxp") + 4)

  const readCmap = (o: number): ((code: number) => number) | undefined => {
    const format = u16(o)
    const length = format < 8 ? u16(o + 2) : format < 14 ? u32(o + 4) : u32(o + 2)
    const least = format === 0 ? 262 : format === 4 ? 16 + u16(o + 6) * 4 : format === 6 ? 10 + u16(o + 8) * 2 : format === 12 ? 16 + u32(o + 12) * 12 : 0
    if (length < least || o + length > bytes.length) throw new Error("a character map is cut off")
    if (format === 0) return (c) => (c < 256 ? view.getUint8(o + 6 + c) : 0)
    if (format === 4) {
      const segments = u16(o + 6) / 2
      const ends = o + 14
      const starts = ends + segments * 2 + 2
      // Programs search the segments in different ways, which only gives the same if they are in order.
      for (let i = 0; i < segments; i++) {
        const [first, last] = [u16(starts + i * 2), u16(ends + i * 2)]
        const at = starts + segments * 4 + i * 2
        if (first > last || (i && first <= u16(ends + i * 2 - 2)) || (u16(at) && at + u16(at) + (last - first) * 2 + 2 > bytes.length)) throw new Error("a character map is damaged")
      }
      return (c) => {
        for (let i = 0; i < segments; i++) {
          if (c > u16(ends + i * 2)) continue
          const first = u16(starts + i * 2)
          if (c < first) return 0
          const delta = u16(starts + segments * 2 + i * 2)
          const at = starts + segments * 4 + i * 2
          const range = u16(at)
          if (range === 0) return (c + delta) & 0xffff
          const where = at + range + (c - first) * 2
          const g = where + 2 <= view.byteLength ? u16(where) : 0
          return g ? (g + delta) & 0xffff : 0
        }
        return 0
      }
    }
    if (format === 6) return (c) => (c >= u16(o + 6) && c < u16(o + 6) + u16(o + 8) ? u16(o + 10 + (c - u16(o + 6)) * 2) : 0)
    if (format === 12)
      return (c) => {
        for (let i = 0, g = o + 16; i < u32(o + 12); i++, g += 12) if (c >= u32(g) && c <= u32(g + 4)) return u32(g + 8) + c - u32(g)
        return 0
      }
    return undefined
  }
  const cmaps: Cmap[] = []
  const cmap = tables.get("cmap")
  if (cmap)
    for (let i = 0; i < u16(cmap.offset + 2); i++) {
      const o = cmap.offset + 4 + i * 8
      const glyph = readCmap(cmap.offset + u32(o + 4))
      cmaps.push({ platform: u16(o), encoding: u16(o + 2), glyph: glyph ?? (() => { throw new Error("unknown cmap format") }) }) // prettier-ignore
    }
  const unitsPerEm = u16(table("head") + 18)
  if (!unitsPerEm) throw new Error("the head table is damaged")
  return { view, tables, unitsPerEm, glyphs, cmaps, advance: (gid) => u16(hmtx + Math.min(gid, metrics - 1) * 4) }
}

/** Throws if the glyphs cannot be found, so that a damaged font does not pass as an embedded one. */
export const checkTrueType = ({ view, tables, glyphs }: TrueType) => {
  for (const [name, least] of [["glyf", 0], ["loca", 0], ["head", 54], ["hhea", 36], ["hmtx", 0], ["maxp", 6]] as const) {
    const table = tables.get(name)
    if (!table) throw new Error(`no ${name} table`)
    if (table.length < least) throw new Error(`the ${name} table is too short`)
  }
  const [head, loca, glyf, hmtx] = ["head", "loca", "glyf", "hmtx"].map((name) => tables.get(name)!) as [Table, Table, Table, Table]
  if (view.getUint32(head.offset + 12) !== 0x5f0f3cf5) throw new Error("the head table is damaged")
  const long = view.getInt16(head.offset + 50) === 1
  if (loca.length < (glyphs + 1) * (long ? 4 : 2)) throw new Error("the loca table is too short")
  const metrics = view.getUint16(tables.get("hhea")!.offset + 34)
  if (!metrics || metrics > glyphs || hmtx.length < metrics * 4 + (glyphs - metrics) * 2) throw new Error("the hmtx table is too short")
  const post = tables.get("post")
  if (post) {
    const version = view.getUint32(post.offset)
    if (post.length < 32 || (version === 0x20000 && post.length < 34 + view.getUint16(post.offset + 32) * 2)) throw new Error("the post table is too short")
  }
  for (let g = 0, last = 0; g <= glyphs; g++) {
    const at = long ? view.getUint32(loca.offset + g * 4) : view.getUint16(loca.offset + g * 2) * 2
    if (at < last || at > glyf.length) throw new Error("the loca table is damaged")
    last = at
  }
}
type Table = { readonly offset: number; readonly length: number }

/** Glyph names of the post table (format 2), by name. */
export const postNames = (font: TrueType, bytes: Uint8Array): ReadonlyMap<string, number> => {
  const names = new Map<string, number>()
  const post = font.tables.get("post")
  if (!post || font.view.getUint32(post.offset) !== 0x20000) return names
  const count = font.view.getUint16(post.offset + 32)
  const strings: string[] = []
  for (let o = post.offset + 34 + count * 2; o < post.offset + post.length; ) {
    const length = bytes[o]!
    strings.push(latin1(bytes.subarray(o + 1, o + 1 + length)))
    o += 1 + length
  }
  for (let g = 0; g < count; g++) {
    const index = font.view.getUint16(post.offset + 34 + g * 2)
    const name = index >= 258 ? strings[index - 258] : undefined
    if (name) names.set(name, g)
  }
  return names
}

// ---------------------------------------------------------------------------------------------
// CFF

interface Cff {
  readonly cid: boolean
  readonly glyphs: number
  /** Per glyph: its name as a string number, or its CID. */
  readonly charset: ReadonlyArray<number>
  readonly nameOf: (sid: number) => string
  readonly encoding: ReadonlyArray<string | undefined>
  readonly width: (gid: number) => number
}

/** Parts of a CFF font by number. Not as an array, because a font can name the same ones very often. */
interface Index {
  readonly length: number
  readonly item: (i: number) => Uint8Array | undefined
}
const EMPTY: Index = { length: 0, item: () => undefined }

/** Counts steps whose number the file decides: many fonts may share one slow program. */
export type Visit = (count: number) => void

/** How many numbers belong to an entry of the Top DICT. The others have lists, or are unknown. */
const TOP_OPERANDS: Readonly<Record<number, number>> = { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 4, 13: 1, 15: 1, 16: 1, 17: 1, 18: 2, 1200: 1, 1201: 1, 1202: 1, 1203: 1, 1204: 1, 1205: 1, 1206: 1, 1207: 6, 1208: 1, 1220: 1, 1221: 1, 1222: 1, 1230: 3, 1231: 1, 1232: 1, 1233: 1, 1234: 1, 1235: 1, 1236: 1, 1237: 1, 1238: 1 } // prettier-ignore

/** The entries of a Private DICT that have lists. */
const PRIVATE_LISTS = [6, 7, 8, 9, 1212, 1213]

const readCff = (bytes: Uint8Array, visit: Visit): Cff => {
  const u8 = (o: number) => {
    const b = bytes[o]
    if (b === undefined) throw new Error("the CFF font is cut off")
    return b
  }
  const u16 = (o: number) => (u8(o) << 8) | u8(o + 1)
  const index = (o: number) => {
    const count = u16(o)
    if (count === 0) return { ...EMPTY, end: o + 2 }
    const size = u8(o + 2)
    const offset = (i: number) => {
      let v = 0
      for (let k = 0; k < size; k++) v = v * 256 + u8(o + 3 + i * size + k)
      return v
    }
    const base = o + 2 + (count + 1) * size
    if (!(size >= 1 && size <= 4) || offset(0) !== 1 || base + offset(count) > bytes.length) throw new Error("bad CFF index")
    // Every program finds the same parts only if they follow each other.
    visit(count)
    for (let i = 0; i < count; i++) if (offset(i) > offset(i + 1)) throw new Error("bad CFF index")
    return { length: count, item: (i: number) => (i >= 0 && i < count ? bytes.subarray(base + offset(i), base + offset(i + 1)) : undefined), end: base + offset(count) }
  }
  const dictionary = (b: Uint8Array) => {
    const entries = new Map<number, number[]>()
    let operands: number[] = []
    let i = 0
    const next = () => {
      const v = b[i++]
      if (v === undefined) throw new Error("bad CFF dictionary")
      return v
    }
    while (i < b.length) {
      const c = next()
      if (c <= 21) {
        const key = c === 12 ? 1200 + next() : c
        if (entries.has(key)) throw new Error("bad CFF dictionary")
        entries.set(key, operands)
        operands = []
      } else if (c === 28) operands.push(((next() << 24) | (next() << 16)) >> 16)
      else if (c === 29) operands.push((next() << 24) | (next() << 16) | (next() << 8) | next())
      else if (c === 30) {
        let s = ""
        for (let done = false; !done; ) {
          const pair = next()
          for (const n of [pair >> 4, pair & 15]) {
            if (n === 15) {
              done = true
              break
            }
            s += "0123456789.EE?-"[n] + (n === 12 ? "-" : "")
          }
        }
        if (!s || !Number.isFinite(Number(s))) throw new Error("bad CFF number")
        operands.push(Number(s))
      } else if (c < 32) throw new Error("bad CFF dictionary")
      else if (c <= 246) operands.push(c - 139)
      else if (c <= 250) operands.push((c - 247) * 256 + next() + 108)
      else if (c < 255) operands.push(-(c - 251) * 256 - next() - 108)
      else throw new Error("bad CFF dictionary")
    }
    if (operands.length) throw new Error("bad CFF dictionary")
    return entries
  }

  const tops = index(index(u8(2)).end)
  const strings = index(tops.end)
  const globals = index(strings.end)
  const top = dictionary(tops.item(0)!)
  const charStrings = index(top.get(17)![0]!)
  const glyphs = charStrings.length
  const cid = top.has(1230)
  const nameOf = (sid: number) => {
    const own = strings.item(sid - 391)
    if (sid < 0 || (sid >= 391 && !own)) throw new Error("a name of the CFF font is missing")
    return CFF_STRINGS[sid] ?? latin1(own!)
  }
  /** The dictionary of the font or of one of its parts. */
  const checked = (d: Map<number, number[]>) => {
    for (const [key, operands] of d) if (operands.length !== (TOP_OPERANDS[key] ?? operands.length)) throw new Error("bad CFF dictionary")
    for (const key of [0, 1, 2, 3, 4, 1200, 1221, 1222, 1230, 1238]) for (const sid of (d.get(key) ?? []).slice(0, 2)) nameOf(sid)
    return d
  }
  checked(top)

  const charset = [0]
  const charsetAt = top.get(15)?.[0] ?? 0
  if (charsetAt > 2) {
    let o = charsetAt
    const format = u8(o++)
    if (format > 2) throw new Error("unknown CFF character set")
    while (charset.length < glyphs) {
      const first = u16(o)
      const left = format === 0 ? 0 : format === 1 ? u8(o + 2) : u16(o + 2)
      o += format === 0 ? 2 : format === 1 ? 3 : 4
      for (let k = 0; k <= left && charset.length < glyphs; k++) charset.push(first + k)
    }
  } else if (charsetAt === 0) for (let g = 1; g < glyphs; g++) charset.push(g)
  else throw new Error("expert character set")

  // Stays empty for the expert encoding, which has no letters.
  const encoding: Array<string | undefined> = Array.from({ length: 256 })
  const encodingAt = top.get(16)?.[0] ?? 0
  if (encodingAt < 0) throw new Error("the CFF font is cut off")
  if (encodingAt === 0) STANDARD.forEach((n, i) => (encoding[i] = n))
  else if (encodingAt > 1 && !cid) {
    let o = encodingAt
    const format = u8(o++)
    if ((format & 127) > 1) throw new Error("unknown CFF encoding")
    const count = u8(o++)
    let gid = 1
    for (let i = 0; i < count; i++) {
      const first = u8(o++)
      const left = (format & 127) === 0 ? 0 : u8(o++)
      for (let k = 0; k <= left; k++, gid++) if (gid < glyphs) encoding[first + k] = nameOf(charset[gid]!)
    }
    if (format & 128) for (let i = 0, n = u8(o++); i < n; i++, o += 3) encoding[u8(o)] = nameOf(u16(o + 1))
  }

  const matrixOf = (d: Map<number, number[]>) => d.get(1207)?.[0]
  const privateOf = (d: Map<number, number[]>) => {
    const [size = 0, offset = 0] = d.get(18) ?? []
    if (offset + size > bytes.length || size < 0 || offset < 0) throw new Error("the CFF font is cut off")
    const p = dictionary(bytes.subarray(offset, offset + size))
    for (const [key, operands] of p) if (operands.length !== 1 && !PRIVATE_LISTS.includes(key)) throw new Error("bad CFF dictionary")
    const subrs = p.get(19)?.[0]
    return { normal: p.get(20)?.[0] ?? 0, nominal: p.get(21)?.[0] ?? 0, subrs: subrs ? index(offset + subrs) : EMPTY, matrix: matrixOf(d) }
  }
  const parts = cid ? index(top.get(1236)![0]!) : undefined
  const privates = new Map<number, ReturnType<typeof privateOf>>()
  const privateNumber = (n: number) => {
    let found = privates.get(n)
    if (!found) privates.set(n, (found = privateOf(parts ? checked(dictionary(parts.item(n)!)) : top)))
    return found
  }
  // Damage in a part that is not used stops other programs, too.
  for (let n = 0; n < (parts?.length ?? 1); n++) privateNumber(n)
  const select = cid ? top.get(1237)![0]! : 0
  if (cid && u8(select) !== 0) {
    if (u8(select) !== 3 || u16(select + 3) !== 0) throw new Error("bad CFF font selection")
    const count = u16(select + 1)
    visit(count)
    for (let i = 0; i < count; i++) if (u16(select + 3 + i * 3) >= u16(select + 6 + i * 3)) throw new Error("bad CFF font selection")
    if (u16(select + 3 + count * 3) !== glyphs) throw new Error("bad CFF font selection")
  }
  /** In which range of glyphs each one is. They are in order, so a search can halve them. */
  const rangeOf = (gid: number) => {
    let [low, high] = [0, u16(select + 1) - 1]
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (u16(select + 3 + middle * 3) <= gid) low = middle
      else high = middle - 1
    }
    return select + 3 + low * 3
  }
  const privateAt = (gid: number) => {
    if (!cid) return privateNumber(0)
    if (u8(select) === 0) return privateNumber(u8(select + 1 + gid))
    const o = rangeOf(gid)
    if (gid >= u16(o) && gid < u16(o + 3)) return privateNumber(u8(o + 2))
    throw new Error("glyph without a font dictionary")
  }

  const width = (gid: number): number => {
    const p = privateAt(gid)
    const scale = cid && p.matrix !== undefined ? p.matrix * (matrixOf(top) ?? 1) : (matrixOf(top) ?? 0.001)
    const extra = charStringWidth(charStrings.item(gid)!, p.subrs, globals, visit)
    return (extra === undefined ? p.normal : p.nominal + extra) * scale * 1000
  }
  return { cid, glyphs, charset, nameOf, encoding, width }
}

/** PDF/A allows no longer names, so nothing can refer to such a glyph. */
const MAX_GLYPH_NAME = 127

/** The width is among the first few numbers of a glyph, unless subroutines call each other without end. */
const MAX_STEPS = 10_000

/** The width at the start of a Type 2 charstring, before the first operator that clears the stack. */
const charStringWidth = (code: Uint8Array, subrs: Index, globals: Index, visit: Visit): number | undefined => {
  const stack: number[] = []
  let result: number | undefined
  const bias = (list: Index) => (list.length < 1240 ? 107 : list.length < 33900 ? 1131 : 32768)
  /** True when the width is decided. */
  let steps = 0
  const run = (b: Uint8Array, depth: number): boolean => {
    for (let i = 0; i < b.length; ) {
      if (++steps > MAX_STEPS) throw new Error("bad charstring")
      const c = b[i++]!
      if (c === 28) (stack.push(((b[i]! << 24) | (b[i + 1]! << 16)) >> 16), (i += 2))
      else if (c >= 32) {
        if (c <= 246) stack.push(c - 139)
        else if (c <= 250) stack.push((c - 247) * 256 + b[i++]! + 108)
        else if (c <= 254) stack.push(-(c - 251) * 256 - b[i++]! - 108)
        else (stack.push(((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) / 65536), (i += 4))
      } else if (c === 10 || c === 29) {
        const list = c === 10 ? subrs : globals
        const sub = list.item(stack.pop()! + bias(list))
        if (!sub || depth > 10) throw new Error("bad charstring")
        if (run(sub, depth + 1)) return true
      } else if (c === 11) return false
      else {
        const expected = c === 21 ? 2 : c === 22 || c === 4 ? 1 : c === 14 ? (stack.length >= 4 ? 4 : 0) : undefined
        const given = expected !== undefined ? stack.length > expected : c === 1 || c === 3 || c === 18 || c === 23 || c === 19 || c === 20 ? stack.length % 2 === 1 : undefined
        if (given === undefined) throw new Error("bad charstring")
        if (given) result = stack[0]
        return true
      }
    }
    return false
  }
  try {
    run(code, 0)
  } finally {
    visit(steps)
  }
  return result
}

export const readCffSimple = (bytes: Uint8Array, visit: Visit): SimpleProgram => {
  const cff = readCff(bytes, visit)
  if (cff.cid) throw new Error("CID-keyed font used as a simple font")
  const gids = new Map<string, number>()
  cff.charset.forEach((sid, gid) => {
    const name = cff.nameOf(sid)
    if (gids.has(name)) throw new Error("two glyphs with the same name")
    if (name.length <= MAX_GLYPH_NAME) gids.set(name, gid)
  })
  return {
    encoding: cff.encoding,
    widthOf: (name) => {
      const gid = gids.get(name)
      return gid === undefined ? undefined : cff.width(gid)
    },
  }
}

export const readCffCid = (bytes: Uint8Array, visit: Visit): CidProgram => {
  const cff = readCff(bytes, visit)
  // Without CIDs of its own, the CID is the glyph's number.
  const gids = cff.cid ? new Map(cff.charset.map((cid, gid) => [cid, gid])) : undefined
  if (gids && gids.size !== cff.charset.length) throw new Error("two glyphs with the same number")
  return {
    widthOf: (cid) => {
      const gid = gids ? gids.get(cid) : cid < cff.glyphs ? cid : undefined
      return gid === undefined ? undefined : cff.width(gid)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Type 1

const decrypt = (b: Uint8Array, key: number, skip: number): Uint8Array => {
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) {
    out[i] = b[i]! ^ (key >> 8)
    key = ((b[i]! + key) * 52845 + 22719) & 0xffff
  }
  return out.subarray(skip)
}

export const readType1 = (bytes: Uint8Array, visit: Visit): SimpleProgram => {
  // PFB files wrap the parts in segments with a header of six bytes.
  if (bytes[0] === 0x80) {
    const parts: Uint8Array[] = []
    for (let o = 0; bytes[o] === 0x80 && bytes[o + 1] !== 3; ) {
      const length = bytes[o + 2]! | (bytes[o + 3]! << 8) | (bytes[o + 4]! << 16) | (bytes[o + 5]! << 24)
      if (length < 0) throw new Error("bad font segment")
      parts.push(bytes.subarray(o + 6, o + 6 + length))
      o += 6 + length
    }
    bytes = concat(parts)
  }
  const source = latin1(bytes)
  const font = runType1(
    bytes,
    (start) => {
      while (/\s/.test(source[start] ?? "")) start++
      const cipher = bytes.subarray(start)
      return decrypt(/^[0-9A-Fa-f\s]{8}/.test(source.slice(start, start + 8)) ? hexBytes(cipher) : cipher, 55665, 4)
    },
    visit,
  )
  const code = (data: Uint8Array) => (font.skip < 0 ? data : decrypt(data, 4330, font.skip))
  const subrs = new Map([...font.subroutines].map(([n, data]) => [n, code(data)]))
  const widths = new Map<string, number>()
  return {
    encoding: font.encoding,
    widthOf: (name) => {
      const c = font.glyphs.get(name)
      if (!c || name.length > MAX_GLYPH_NAME) return undefined
      if (!widths.has(name)) widths.set(name, type1Width(code(c), subrs, visit) * font.scale * 1000)
      return widths.get(name)
    },
  }
}

/** The second operand of hsbw, or the third of sbw. */
const type1Width = (code: Uint8Array, subrs: ReadonlyMap<number, Uint8Array>, visit: Visit): number => {
  const stack: number[] = []
  let steps = 0
  const run = (b: Uint8Array, depth: number): number | undefined => {
    for (let i = 0; i < b.length; ) {
      if (++steps > MAX_STEPS) throw new Error("bad charstring")
      const c = b[i++]!
      if (c >= 32) {
        if (c <= 246) stack.push(c - 139)
        else if (c <= 250) stack.push((c - 247) * 256 + b[i++]! + 108)
        else if (c <= 254) stack.push(-(c - 251) * 256 - b[i++]! - 108)
        else (stack.push((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!), (i += 4))
      } else if (c === 13) return stack[1]!
      else if (c === 10) {
        const sub = subrs.get(stack.pop()!)
        if (!sub || depth > 10) throw new Error("bad charstring")
        const w = run(sub, depth + 1)
        if (w !== undefined) return w
      } else if (c === 11) return undefined
      else if (c === 12) {
        const escape = b[i++]!
        if (escape === 7) return stack[2]!
        if (escape !== 12) throw new Error("bad charstring")
        const divisor = stack.pop()!
        stack.push(stack.pop()! / divisor)
      } else throw new Error("bad charstring")
    }
    return undefined
  }
  let width: number | undefined
  try {
    width = run(code, 0)
  } finally {
    visit(steps)
  }
  if (width === undefined) throw new Error("glyph without a width")
  return width
}

// ---------------------------------------------------------------------------------------------
// CMaps of composite fonts

export interface CMap {
  /** Character codes of a string, as CIDs. Undefined for a code the CMap does not map. */
  readonly cids: (s: Uint8Array) => ReadonlyArray<number | undefined>
  readonly wmode: number
}

export const IDENTITY: CMap = {
  cids: (s) => Array.from({ length: Math.ceil(s.length / 2) }, (_, i) => (s[i * 2]! << 8) | (s[i * 2 + 1] ?? 0)),
  wmode: 0,
}

export const readCMap = (bytes: Uint8Array, visit: Visit): CMap => {
  const source = latin1(bytes)
  if (/\busecmap\b/.test(source)) throw new Error("CMap that builds on another one")
  const spaces: Array<{ size: number; low: number; high: number }> = []
  const ranges: Array<{ size: number; low: number; high: number; cid: number }> = []
  const budget = new Budget(bytes.length)
  const p = new Parser(bytes, budget)
  let operands: Value[] = []
  const code = (v: Value | undefined) => {
    const b = (v as { bytes?: Uint8Array } | undefined)?.bytes
    if (!b) throw new Error("bad CMap")
    return { size: b.length, value: b.reduce((n, c) => n * 256 + c, 0) }
  }
  for (p.skipWs(); p.pos < bytes.length; p.skipWs()) {
    const v = p.value()
    if (typeof v !== "string") {
      operands.push(v)
      continue
    }
    if (v === "endcodespacerange") for (let i = 0; i + 1 < operands.length; i += 2) spaces.push({ size: code(operands[i]).size, low: code(operands[i]).value, high: code(operands[i + 1]).value })
    else if (v === "endcidrange") for (let i = 0; i + 2 < operands.length; i += 3) ranges.push({ size: code(operands[i]).size, low: code(operands[i]).value, high: code(operands[i + 1]).value, cid: operands[i + 2] as number })
    else if (v === "endcidchar") for (let i = 0; i + 1 < operands.length; i += 2) ranges.push({ size: code(operands[i]).size, low: code(operands[i]).value, high: code(operands[i]).value, cid: operands[i + 1] as number })
    operands = []
  }
  if (spaces.length > 1000 || ranges.length > 65536) throw new Error("CMap with too many ranges")
  if (!spaces.length) throw new Error("CMap without a code space")
  if (ranges.some((r) => r.cid + r.high - r.low > 65535)) throw new Error("CMap with CIDs over 65535")
  /** By length and value. Where two ranges give a code different characters, programs do not agree, and it counts as unknown. */
  const known = new Map<number, number | undefined>()
  const find = (size: number, value: number) => {
    const key = value * 8 + size
    if (known.has(key)) return known.get(key)
    let cid: number | undefined
    let clear = true
    for (const x of ranges)
      if (x.size === size && value >= x.low && value <= x.high) {
        const own = x.cid + value - x.low
        clear &&= cid === undefined || cid === own
        cid = own
      }
    visit(ranges.length / 8) // much faster than reading a byte
    if (!clear) cid = undefined
    if (known.size < 65536) known.set(key, cid)
    return cid
  }
  return {
    wmode: Number(/\/WMode\s+(\d)/.exec(source)?.[1] ?? 0),
    cids: (s) => {
      const out: Array<number | undefined> = []
      for (let i = 0; i < s.length; ) {
        let value = 0
        let size = 0
        do value = value * 256 + s[i + size++]!
        while (i + size < s.length && size < 4 && !spaces.some((x) => x.size === size && value >= x.low && value <= x.high))
        i += size
        visit((size * spaces.length) / 8)
        out.push(find(size, value))
      }
      return out
    },
  }
}
