// The rules of PDF/A-3 for one font (ISO 19005-3, 6.2.11), given the strings a document shows with it.
import { MAC_ROMAN, STANDARD, unicodeOf, WIN_ANSI } from "./encodings.ts"
import { latin1, nameOf, type PdfDict, type PdfDocument, pdfName, PdfString, type Value } from "./document.ts"
import { checkTrueType, type CMap, IDENTITY, postNames, readCffCid, readCffSimple, readCMap, readTrueType, readType1, type SimpleProgram, type TrueType } from "./font-programs.ts"
import type { Verdict } from "./content.ts"
import type { PdfProblemCode } from "./types.ts"
import { table } from "./table.ts"

export interface FontUse {
  readonly font: PdfDict
  readonly page: number | undefined
  /** Shown visibly, one character for each byte. Text that is only there to be searched needs no glyphs. */
  readonly shown: Set<string>
  /** Shown invisibly. */
  readonly hidden: Set<string>
}

type Report = (code: PdfProblemCode, message: string) => Verdict

export const checkFont = async (doc: PdfDocument, { font, shown, hidden }: FontUse, report: Report): Promise<Verdict> => {
  font.set("Type", pdfName("Font")) // may be missing, and is always this
  const subtype = doc.name(font.get("Subtype"))
  const base = doc.name(font.get("BaseFont"))
  if (subtype === "Type3") return "checked" // its glyphs are content; conform.ts reads them
  const label = base?.replace(/^[A-Z]{6}\+/, "") ?? "without a name"
  if (!base) return report("font", "A font has no name.")

  if (subtype === "Type0") return checkComposite(doc, font, label, { shown, hidden }, report)
  if (subtype !== "Type1" && subtype !== "MMType1" && subtype !== "TrueType") return report("font", `The font ${label} has an unknown type.`)

  const first = doc.integer(font.get("FirstChar"))
  const last = doc.integer(font.get("LastChar"))
  const widths = doc.array(font.get("Widths"))
  const descriptor = doc.dict(font.get("FontDescriptor"))
  const file = fontFile(doc, descriptor)
  // PDF/A lets invisible text do without the font, but its other rules still hold, and without it most cannot be checked.
  if (!file) return report("font-not-embedded", `The font ${label} is not embedded.`)
  if (first === undefined || last === undefined || widths?.length !== last - first + 1) return report("font", `The font ${label} has no complete list of widths.`)

  if (file.several) return report("font", `The font ${label} has several font files.`)
  if (!isDifferences(doc, font.get("Encoding"))) return report("font", `The encoding of the font ${label} could not be read.`)

  const visit = (count: number) => doc.work.visit(count)
  let glyph: (code: number) => { readonly name?: string | undefined; readonly width: number | undefined }
  try {
    const bytes = await doc.decode(file.stream)
    const kind = kindOf(bytes, file.key, doc.name(file.stream.dict.get("Subtype")))
    if (!kind) return report("font", `The font file of ${label} has an unknown type.`)
    if (subtype === "TrueType") {
      if (kind !== "TrueType") return report("font", `The font file of ${label} is not TrueType.`)
      const found = trueTypeGlyphs(doc, font, descriptor, bytes, label, report)
      if (typeof found === "string") return found
      glyph = found
    } else {
      if (kind === "TrueType") return report("font", `The font file of ${label} is not Type 1.`)
      const program: SimpleProgram = kind === "Type1" ? readType1(bytes, visit) : readCffSimple(kind === "OpenType" ? openTypeCff(bytes) : bytes, visit)
      const names = encodingOf(doc, font, program.encoding)
      glyph = (code) => ({ name: names[code], width: names[code] === undefined ? undefined : program.widthOf(names[code]) })
    }
  } catch {
    return report("font", `The font file of ${label} could not be read.`)
  }

  const missing = descriptor?.has("MissingWidth") ? (doc.number(descriptor.get("MissingWidth")) ?? NaN) : 0
  const codes = codesOf(shown)
  try {
    // Also where nobody sees it, the text must not stand for the glyph of missing characters.
    for (const code of codesOf(hidden)) if (glyph(code).width === undefined || glyph(code).name === ".notdef") return report("font", `The font ${label} has no glyph for a character of the invisible text (code ${code}).`)
    for (const code of codes) {
      const { name, width } = glyph(code)
      if (width === undefined || name === ".notdef") return report("font", `The font ${label} has no glyph for a character that is shown (code ${code}).`)
      const stated = code >= first && code <= last ? (doc.number(widths[code - first]) ?? NaN) : missing
      if (!(Math.abs(stated - width) <= 1)) return report("font", `The widths of the font ${label} differ from its font file.`)
    }
    return "checked"
  } catch {
    return report("font", `The font file of ${label} could not be read.`)
  }
}

const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const codesOf = (strings: FontUse["shown"]) => {
  const codes = new Set<number>()
  for (const s of strings) for (let i = 0; i < s.length; i++) codes.add(s.charCodeAt(i))
  return codes
}

export const validName = (name: string) => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(name, (c) => c.charCodeAt(0)))
    return true
  } catch {
    return false
  }
}

const fontFile = (doc: PdfDocument, descriptor: PdfDict | undefined) => {
  const files = (["FontFile", "FontFile2", "FontFile3"] as const).flatMap((key) => {
    const stream = doc.stream(descriptor?.get(key))
    return stream ? [{ key, stream }] : []
  })
  return files[0] && { ...files[0], several: files.length > 1 }
}

/** What the file is, if that is also what the document says it is. */
const kindOf = (bytes: Uint8Array, key: string, subtype: string | undefined): "Type1" | "TrueType" | "CFF" | "OpenType" | undefined => {
  const head = latin1(bytes.subarray(0, 4))
  if (subtype !== undefined && !["Type1C", "CIDFontType0C", "OpenType"].includes(subtype)) return undefined
  const trueType = head === "\0\x01\0\0" || head === "true" || head === "ttcf"
  if (key === "FontFile") return head.startsWith("%!") || head.startsWith("\x80") ? "Type1" : undefined
  if (key === "FontFile2") return trueType || head === "OTTO" ? "TrueType" : undefined
  if (subtype === "OpenType") return head === "OTTO" ? "OpenType" : trueType ? "TrueType" : undefined
  return (subtype === "Type1C" || subtype === "CIDFontType0C") && bytes[0] === 1 ? "CFF" : undefined
}

const openTypeCff = (bytes: Uint8Array) => {
  const table = readTables(bytes).get("CFF ")
  if (!table) throw new Error("no CFF table")
  return bytes.subarray(table.offset, table.offset + table.length)
}
const readTables = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return new Map(
    Array.from({ length: view.getUint16(4) }, (_, i) => {
      const o = 12 + i * 16
      return [latin1(bytes.subarray(o, o + 4)), { offset: view.getUint32(o + 8), length: view.getUint32(o + 12) }]
    }),
  )
}

const NAMED: Readonly<Record<string, ReadonlyArray<string | undefined>>> = table({ WinAnsiEncoding: WIN_ANSI, MacRomanEncoding: MAC_ROMAN, StandardEncoding: STANDARD })

/** Glyph names by code: the font's own encoding or a named one, with the differences the document adds. */
const encodingOf = (doc: PdfDocument, font: PdfDict, own: ReadonlyArray<string | undefined>): ReadonlyArray<string | undefined> => {
  const encoding = doc.get(font.get("Encoding"))
  const named = nameOf(encoding)
  if (named) return NAMED[named] ?? own
  if (!(encoding instanceof Map)) return own
  const names = [...(NAMED[doc.name(encoding.get("BaseEncoding")) ?? ""] ?? own)]
  let code = 0
  for (const v of doc.array(encoding.get("Differences")) ?? []) {
    const x = doc.get(v)
    if (typeof x === "number") code = x
    else names[code++] = nameOf(x)
  }
  return names
}

/** Whether a list of differences has only codes and names, so that every program reads the same from it. */
export const isDifferences = (doc: PdfDocument, encoding: Value | undefined): boolean => {
  const differences = doc.dict(encoding)?.get("Differences")
  return differences === undefined || (doc.array(differences)?.every((v) => (doc.integer(v) ?? -1) >= 0 || doc.name(v) !== undefined) ?? false)
}

const trueTypeGlyphs = (doc: PdfDocument, font: PdfDict, descriptor: PdfDict | undefined, bytes: Uint8Array, label: string, report: Report) => {
  const file = readTrueType(bytes)
  checkTrueType(file)
  const flags = doc.integer(descriptor?.get("Flags"))
  if (flags === undefined) return report("font", `The font ${label} does not say whether it is symbolic.`)
  const symbolic = (flags & 4) !== 0
  const encoding = doc.get(font.get("Encoding"))
  const named = nameOf(encoding) ?? (encoding instanceof Map ? doc.name(encoding.get("BaseEncoding")) : undefined)
  const cmap = (platform: number, id: number) => file.cmaps.find((c) => c.platform === platform && c.encoding === id)
  const symbol = cmap(3, 0)
  const width = (gid: number) => ({ width: gid > 0 && gid < file.glyphs ? (file.advance(gid) * 1000) / file.unitsPerEm : undefined })

  if (symbolic) {
    if (encoding !== undefined) return report("font", `The font ${label} is marked as symbolic but has an encoding.`)
    if (!symbol && file.cmaps.length !== 1) return report("font", `The symbolic font ${label} does not say which of its character maps to use.`)
    const map = symbol ?? file.cmaps[0]!
    return (code: number) => width(map.glyph(code) || (symbol ? [0xf000, 0xf100, 0xf200].map((o) => map.glyph(o + code)).find((g) => g) : 0) || 0)
  }
  if (named !== "WinAnsiEncoding" && named !== "MacRomanEncoding") return report("font", `The font ${label} has no standard encoding.`)
  if (file.cmaps.length <= (symbol ? 1 : 0)) return report("font", `The font file of ${label} has no character map.`)
  const unicode = cmap(3, 1)
  const differences = encoding instanceof Map && encoding.has("Differences")
  const names = encodingOf(doc, font, [])
  if (differences && (!unicode || names.some((n) => n !== undefined && n !== ".notdef" && unicodeOf(n) === undefined)))
    return report("font", `The font ${label} has an encoding with names outside the Adobe Glyph List.`)
  const mac = cmap(1, 0)
  let post: ReadonlyMap<string, number> | undefined
  return (code: number) => {
    const name = names[code] ?? STANDARD[code]
    if (name === undefined || name === ".notdef") return { name, width: undefined }
    const char = unicodeOf(name)
    const gid = (unicode && char !== undefined && unicode.glyph(char)) || (!unicode && mac && mac.glyph(MAC_ROMAN.indexOf(name))) || (post ??= postNames(file, bytes)).get(name) || 0
    return { name, ...width(gid) }
  }
}

const checkComposite = async (doc: PdfDocument, font: PdfDict, label: string, { shown, hidden }: Pick<FontUse, "shown" | "hidden">, report: Report): Promise<Verdict> => {
  const descendants = doc.array(font.get("DescendantFonts"))
  if (descendants?.length !== 1) return report("font", `The font ${label} is incomplete.`)
  const descendant = doc.dict(descendants[0])
  const kind = doc.name(descendant?.get("Subtype"))
  descendant?.set("Type", pdfName("Font"))
  if (!descendant || (kind !== "CIDFontType0" && kind !== "CIDFontType2")) return report("font", `The font ${label} is incomplete.`)
  if (!doc.name(descendant.get("BaseFont"))) return report("font", `The font ${label} is incomplete.`)
  const file = fontFile(doc, doc.dict(descendant.get("FontDescriptor")))
  if (!file) return report("font-not-embedded", `The font ${label} is not embedded.`)

  if (file.several) return report("font", `The font ${label} has several font files.`)

  const visit = (count: number) => doc.work.visit(count)
  let map: CMap
  const encoding = doc.name(font.get("Encoding"))
  const cmapStream = doc.stream(font.get("Encoding"))
  try {
    if (encoding === "Identity-H" || encoding === "Identity-V") map = IDENTITY
    else if (cmapStream) {
      const bytes = await doc.decode(cmapStream)
      map = readCMap(bytes, visit)
      const info = (d: PdfDict | undefined) => {
        const s = (key: string) => {
          const v = doc.get(d?.get(key))
          return v instanceof PdfString ? latin1(v.bytes) : undefined
        }
        return { registry: s("Registry"), ordering: s("Ordering"), supplement: doc.number(d?.get("Supplement")) }
      }
      const ours = info(doc.dict(descendant.get("CIDSystemInfo")))
      const theirs = info(doc.dict(cmapStream.dict.get("CIDSystemInfo")))
      if (ours.registry === undefined || ours.registry !== theirs.registry || ours.ordering !== theirs.ordering || !((ours.supplement ?? NaN) <= (theirs.supplement ?? NaN)))
        return report("font", `The font ${label} and its character map belong to different character collections.`)
      if (map.wmode !== (cmapStream.dict.has("WMode") ? doc.number(cmapStream.dict.get("WMode")) : 0) || cmapStream.dict.has("UseCMap")) return report("font", `The character map of the font ${label} contradicts itself.`)
    } else return report("font", `The font ${label} uses the character map ${encoding ?? "without a name"}, which beleglint cannot check.`)
  } catch {
    return report("font", `The character map of the font ${label} could not be read.`)
  }

  let widthOf: (cid: number) => number | undefined
  try {
    const bytes = await doc.decode(file.stream)
    const type = kindOf(bytes, file.key, doc.name(file.stream.dict.get("Subtype")))
    if (!type || type === "Type1" || (kind === "CIDFontType2") !== (type === "TrueType")) return report("font", `The font file of ${label} has the wrong type.`)
    if (type === "TrueType") {
      const program: TrueType = readTrueType(bytes)
      checkTrueType(program)
      const toGid = descendant.get("CIDToGIDMap")
      const stream = doc.stream(toGid)
      const gids = stream && (await doc.decode(stream))
      if (!gids && doc.name(toGid) !== "Identity") return report("font", `The font ${label} does not map its characters to glyphs.`)
      widthOf = (cid) => {
        const gid = gids ? ((gids[cid * 2] ?? 0) << 8) | (gids[cid * 2 + 1] ?? 0) : cid
        return gid > 0 && gid < program.glyphs ? (program.advance(gid) * 1000) / program.unitsPerEm : undefined
      }
    } else {
      const program = readCffCid(type === "OpenType" ? openTypeCff(bytes) : bytes, visit)
      const known = new Map<number, number | undefined>()
      widthOf = (cid) => {
        if (!known.has(cid)) known.set(cid, program.widthOf(cid))
        return known.get(cid)
      }
    }

    for (const s of hidden)
      for (const cid of map.cids(bytesOf(s))) if (!cid || widthOf(cid) === undefined) return report("font", `The font ${label} has no glyph for a character of the invisible text (${cid === undefined ? "unknown code" : `CID ${cid}`}).`)
    const stated = cidWidths(doc, descendant)
    for (const s of shown)
      for (const cid of map.cids(bytesOf(s))) {
        const width = cid ? widthOf(cid) : undefined
        if (width === undefined) return report("font", `The font ${label} has no glyph for a character that is shown (${cid === undefined ? "unknown code" : `CID ${cid}`}).`)
        if (!(Math.abs(stated(cid!) - width) <= 1)) return report("font", `The widths of the font ${label} differ from its font file.`)
      }
    return "checked"
  } catch {
    return report("font", `The font file of ${label} could not be read.`)
  }
}

const cidWidths = (doc: PdfDocument, font: PdfDict) => {
  const widths = new Map<number, number>()
  // With two widths for a character, some programs take the first and some the last. No width fits then.
  const set = (cid: number, width: number) => widths.set(cid, (widths.get(cid) ?? width) === width ? width : NaN)
  const w = (doc.array(font.get("W")) ?? []).map((v) => doc.get(v))
  let steps = 0
  for (let i = 0; i < w.length; ) {
    const first = w[i]
    if (typeof first !== "number" || !Number.isInteger(first) || first < 0) throw new Error("bad widths")
    const next = w[i + 1] as Value
    if (Array.isArray(next)) {
      next.forEach((v, k) => set(first + k, doc.number(v) ?? NaN))
      i += 2
    } else {
      const width = w[i + 2]
      if (typeof next !== "number" || !Number.isInteger(next) || next < first || typeof width !== "number") throw new Error("bad widths")
      for (let c = first; c <= Math.min(next, 65535); c++) {
        if (++steps > 1_000_000) throw new Error("too many widths")
        set(c, width)
      }
      i += 3
    }
  }
  const fallback = font.has("DW") ? (doc.number(font.get("DW")) ?? NaN) : 1000
  return (cid: number) => widths.get(cid) ?? fallback
}
