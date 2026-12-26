// A TrueType font to write text with: measures text and embeds the glyphs that were used.
import { concat, dict, pdfName, type PdfDocument, type PdfRef, text } from "./document.ts"
import type { PdfValue } from "./extract.ts"
import { checkTrueType, readTrueType, type TrueType } from "./font-programs.ts"

export class Typeface {
  private readonly bytes: Uint8Array
  private readonly font: TrueType
  private readonly glyph: (code: number) => number
  private readonly name: string
  /** The glyphs of the subset in order of use; 0 is .notdef. */
  private readonly glyphs = [0]
  /**
   * Their numbers by character. Characters that look the same share a glyph in the font, such as µ and
   * μ, but each gets a number of its own here: copied text is what was written, not what looks like it.
   */
  private readonly numbers = new Map<number, number>()

  constructor(bytes: Uint8Array, name: string) {
    // A copy, because slice() of a Node Buffer is not one and the subset is written into slices.
    this.bytes = new Uint8Array(bytes)
    this.name = name
    this.font = readTrueType(this.bytes)
    checkTrueType(this.font)
    const cmap = [[3, 10], [0, 4], [0, 6], [3, 1], [0, 3]].map(([p, e]) => this.font.cmaps.find((c) => c.platform === p && c.encoding === e)).find((c) => c) // prettier-ignore
    if (!cmap) throw new Error("no Unicode character map")
    const known = new Map<number, number>()
    this.glyph = (code) => {
      let g = known.get(code)
      if (g === undefined) {
        g = cmap.glyph(code)
        if (g >= this.font.glyphs) g = 0
        known.set(code, g)
      }
      return g
    }
  }

  has(code: number): boolean {
    return this.glyph(code) !== 0
  }

  /** Width in points. */
  width(s: string, size: number): number {
    let units = 0
    for (const c of s) units += this.font.advance(this.glyph(c.codePointAt(0)!))
    return (units * size) / this.font.unitsPerEm
  }

  /** The text as a hexadecimal string for the content stream. */
  encode(s: string): string {
    let out = ""
    for (const c of s) {
      const code = c.codePointAt(0)!
      let number = this.numbers.get(code)
      if (number === undefined) this.numbers.set(code, (number = this.glyphs.push(this.glyph(code)) - 1))
      out += number.toString(16).padStart(4, "0")
    }
    return `<${out}>`
  }

  /** Add the font with the glyphs used so far. */
  async embed(doc: PdfDocument): Promise<PdfRef> {
    const { font } = this
    const file = this.subset()
    const scale = 1000 / font.unitsPerEm
    const metric = (table: string, offset: number) => Math.round(font.view.getInt16(font.tables.get(table)!.offset + offset) * scale)
    // The same tag for the same glyphs, as PDF wants six letters.
    let hash = 7
    for (const g of this.glyphs) hash = (Math.imul(hash, 31) + g) >>> 0
    const tag = Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + (Math.floor(hash / 26 ** i) % 26))).join("")
    const name = pdfName(`${tag}+${this.name}`)
    const os2 = font.tables.get("OS/2")
    const capHeight = os2 && os2.length >= 90 && font.view.getUint16(os2.offset) >= 2 ? metric("OS/2", 88) : metric("hhea", 4)
    const descriptor = doc.add(
      dict({
        Type: pdfName("FontDescriptor"),
        FontName: name,
        Flags: 4,
        FontBBox: [36, 38, 40, 42].map((o) => metric("head", o)),
        ItalicAngle: 0,
        Ascent: metric("hhea", 4),
        Descent: metric("hhea", 6),
        CapHeight: capHeight,
        StemV: 80,
        FontFile2: await doc.addCompressed(dict({ Length1: file.length }), file),
      }),
    )
    const widths = this.glyphs.map((g) => Math.round(font.advance(g) * scale * 100) / 100)
    const descendant = doc.add(
      dict({
        Type: pdfName("Font"),
        Subtype: pdfName("CIDFontType2"),
        BaseFont: name,
        CIDSystemInfo: dict({ Registry: text("Adobe") as unknown as PdfValue, Ordering: text("Identity") as unknown as PdfValue, Supplement: 0 }),
        FontDescriptor: descriptor,
        CIDToGIDMap: pdfName("Identity"),
        W: [0, widths],
      }),
    )
    return doc.add(
      dict({ Type: pdfName("Font"), Subtype: pdfName("Type0"), BaseFont: name, Encoding: pdfName("Identity-H"), DescendantFonts: [descendant], ToUnicode: await doc.addCompressed(new Map(), this.toUnicode()) }),
    )
  }

  private toUnicode(): Uint8Array {
    const hex = (n: number) => n.toString(16).padStart(4, "0")
    const utf16 = (code: number) => Array.from({ length: code > 0xffff ? 2 : 1 }, (_, i) => hex(String.fromCodePoint(code).charCodeAt(i))).join("")
    const entries = [...this.numbers].map(([code, number]) => `<${hex(number)}> <${utf16(code)}>`)
    const blocks: string[] = []
    for (let i = 0; i < entries.length; i += 100) blocks.push(`${Math.min(100, entries.length - i)} beginbfchar\n${entries.slice(i, i + 100).join("\n")}\nendbfchar`)
    return new TextEncoder().encode(
      `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`,
    )
  }

  private subset(): Uint8Array {
    const { font, bytes } = this
    const list = this.glyphs
    const at = (table: string) => font.tables.get(table)!.offset
    const long = font.view.getInt16(at("head") + 50) === 1
    const place = (g: number) => at("glyf") + (long ? font.view.getUint32(at("loca") + g * 4) : font.view.getUint16(at("loca") + g * 2) * 2)
    const glyphs: Uint8Array[] = []
    const parts = new Map<number, number>()
    for (const g of list) {
      // The parts of composed glyphs join the list while it is read.
      const glyph = bytes.slice(place(g), place(g + 1))
      glyphs.push(glyph)
      const view = new DataView(glyph.buffer)
      if (glyph.length === 0 || view.getInt16(0) >= 0) continue
      for (let o = 10, more = true; more; ) {
        const flags = view.getUint16(o)
        const part = view.getUint16(o + 2)
        if (part >= font.glyphs) throw new Error("a glyph has a part that is missing")
        if (!parts.has(part)) parts.set(part, list.push(part) - 1)
        view.setUint16(o + 2, parts.get(part)!)
        o += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0)
        more = (flags & 32) !== 0
      }
    }
    const count = list.length
    const copy = (table: string) => bytes.slice(at(table), at(table) + font.tables.get(table)!.length)
    const words = (length: number, write: (v: DataView) => void) => {
      const b = new Uint8Array(length)
      write(new DataView(b.buffer))
      return b
    }
    const padded = glyphs.map((g) => concat([g, new Uint8Array((4 - (g.length % 4)) % 4)]))
    const loca = words((count + 1) * 4, (v) => padded.reduce((o, g, i) => (v.setUint32((i + 1) * 4, o + g.length), o + g.length), 0))
    const hmtx = words(count * 4, (v) => {
      const metrics = font.view.getUint16(at("hhea") + 34)
      list.forEach((g, i) => {
        v.setUint16(i * 4, font.advance(g))
        v.setInt16(i * 4 + 2, font.view.getInt16(at("hmtx") + (g < metrics ? g * 4 + 2 : metrics * 4 + (g - metrics) * 2)))
      })
    })
    const change = (table: string, offset: number, value: number) => {
      const b = copy(table)
      new DataView(b.buffer).setUint16(offset, value)
      return b
    }
    const head = change("head", 50, 1)
    new DataView(head.buffer).setUint32(8, 0)
    const tables: Array<[string, Uint8Array]> = [
      ["glyf", concat(padded)],
      ["head", head],
      ["hhea", change("hhea", 34, count)],
      ["hmtx", hmtx],
      ["loca", loca],
      ["maxp", change("maxp", 4, count)],
    ]
    // Instructions belong to glyphs with hints.
    for (const name of ["cvt ", "fpgm", "prep"]) if (font.tables.has(name)) tables.push([name, copy(name)])
    tables.sort(([a], [b]) => (a < b ? -1 : 1))
    return sfnt(tables)
  }
}

const sfnt = (tables: ReadonlyArray<readonly [string, Uint8Array]>): Uint8Array => {
  const header = new Uint8Array(12 + tables.length * 16)
  const view = new DataView(header.buffer)
  const power = 2 ** Math.floor(Math.log2(tables.length))
  view.setUint32(0, 0x10000)
  ;[tables.length, power * 16, Math.log2(power), (tables.length - power) * 16].forEach((n, i) => view.setUint16(4 + i * 2, n))
  const sum = (b: Uint8Array) => {
    let total = 0
    for (let i = 0; i < b.length; i += 4) total = (total + ((b[i]! << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0
    return total
  }
  const chunks: Uint8Array[] = [header]
  let at = header.length
  tables.forEach(([name, data], i) => {
    const o = 12 + i * 16
    for (let k = 0; k < 4; k++) header[o + k] = name.charCodeAt(k)
    view.setUint32(o + 4, sum(data))
    view.setUint32(o + 8, at)
    view.setUint32(o + 12, data.length)
    const padding = new Uint8Array((4 - (data.length % 4)) % 4)
    chunks.push(data, padding)
    at += data.length + padding.length
  })
  const out = concat(chunks)
  const head = tables.findIndex(([name]) => name === "head")
  new DataView(out.buffer).setUint32(view.getUint32(12 + head * 16 + 8) + 8, (0xb1b0afba - sum(out)) >>> 0)
  return out
}
