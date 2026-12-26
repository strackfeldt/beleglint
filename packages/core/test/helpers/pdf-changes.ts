// Changes a PDF at random, as a broken or unusual program might have written it: values behind references, of a wrong
// type, missing or added, other names, fonts, colours, annotations, actions and operators. For every result holds that
// beleglint sees a problem, or veraPDF accepts the labelled file (test/pdf-verapdf.test.ts).
import { inflateSync } from "node:zlib"
import { isDict, latin1, openPdf, Parser, type PdfDict, type PdfDocument, pdfName, PdfName, PdfRef, PdfString, type Value } from "../../src/pdf/document.ts"
import { Budget } from "../../src/pdf/limits.ts"

const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const valueOf = (s: string) => new Parser(bytesOf(s), new Budget(0)).value()

/** Values that are allowed somewhere, or nowhere. `REF` stands for some object of the document. */
const VALUES = (
  "null|0|1|2|3|4|8|16|-1|0.5|255|1000|2147483648|1e5|0.00000000000000000000000000000000000000001|true|false|()|(x)|(D:20260101)|<ff>|[]|[0]|[0 1]|[0 0 10 10]|[null]|<<>>|REF|[REF]|[REF REF]|<< /Type REF >>|" +
  "/Foo|/#ff|/A#20B|/Page|/Pages|/Catalog|/Font|/Type0|/Type1|/Type3|/TrueType|/MMType1|/CIDFontType0|/CIDFontType2|/Image|/Form|/XObject|/Link|/Widget|/Movie|/Sound|/3D|/Popup|/Text|/FileAttachment|/Btn|/Tx|/Sig|/Ch|" +
  "/JavaScript|/Launch|/URI|/Named|/GoTo|/GoToR|/Hide|/NextPage|/Print|/Metadata|/XML|/Filespec|/EmbeddedFile|/ObjStm|/XRef|/PS|/OCG|/OCMD|/FontDescriptor|/ExtGState|/Pattern|/Mask|/SMask|/Luminosity|/Alpha|" +
  "/DeviceRGB|/DeviceCMYK|/DeviceGray|/CalRGB|/ICCBased|/Indexed|/Separation|/DeviceN|/Lab|[/DeviceCMYK]|[/Indexed /DeviceCMYK 0 <00000000>]|[/Separation /A /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>]|[/ICCBased REF]|[/CalGray << /WhitePoint [1 1 1] >>]|" +
  "/WinAnsiEncoding|/MacRomanEncoding|/StandardEncoding|/MacExpertEncoding|/Identity-H|/Identity-V|/GB-EUC-H|/UniGB-UCS2-H|/Identity|<< /Differences [65 /.notdef] >>|<< /Differences [65 /B /foo 300 /A] >>|<< /BaseEncoding /WinAnsiEncoding /Differences [32 /g1] >>|/Helvetica|/AAAAAA+Foo|" +
  "/FlateDecode|/LZWDecode|/ASCIIHexDecode|/RunLengthDecode|/DCTDecode|/JPXDecode|/Crypt|/JBIG2Decode|[/ASCIIHexDecode /FlateDecode]|/Normal|/Multiply|/Compatible|/Foo#20Bar|[/Foo /Normal]|/Default|/Perceptual|/Saturation|/GTS_PDFA1|/GTS_PDFX|/Alternative|/Data|" +
  "<< /S /JavaScript /JS (a) >>|<< /S /URI /URI (https://example.com) >>|<< /S /Launch /F (a) >>|<< /S /GoToR /F << /Type REF /F (a.pdf) >> /D [0 /Fit] >>|<< /S /GoToR /F << /F (a.pdf) /UF (a.pdf) >> /D [0 /Fit] >>|<< /S /Named /N /NextPage /Next << /S /SetState >> >>|<< /S /Rendition >>|" +
  "<< /Type /Filespec /F (a.txt) /EF << /F REF >> >>|<< /F (a.txt) /EF << /F REF >> /AFRelationship /Foo >>|<< /N REF >>|<< /N << /A REF /Off REF >> >>|<< /N REF /D REF >>|<< /S /Transparency /CS /DeviceCMYK >>|<< /S /Transparency /CS REF /I true >>|<< /S /Luminosity /G REF >>"
).split("|")

/** Entries that mean something to PDF/A. */
const KEYS = (
  "Type Subtype S Subtype2 PS Ref OPI Alternates Interpolate Intent RI OP op OPM TR TR2 HT HTP HTO BM SMask Mask Group CS ColorSpace BitsPerComponent ImageMask Filter DecodeParms F FFilter FDecodeParms AA A PA Next OpenAction AcroForm XFA NeedAppearances NeedsRendering Perms Requirements Names " +
  "Metadata OCProperties OC AS Configs Order Annots AP N D R AF EF FS UF AFRelationship OutputIntents DestOutputProfile DestOutputProfileRef Font XObject ExtGState Pattern Shading Properties Resources Encoding BaseEncoding Differences BaseFont FontName FontDescriptor DescendantFonts CIDToGIDMap CIDSystemInfo " +
  "CIDSet CharSet FontFile FontFile2 FontFile3 FirstChar LastChar Widths W DW MissingWidth Flags ToUnicode WMode UseCMap CharProcs FontMatrix FontBBox MediaBox CropBox Rotate Contents Kids Parent Count Thumb PresSteps Trans UserUnit Tabs Lang MarkInfo StructTreeRoot RoleMap Outlines First Dest Rect FT V Kids TI Colorants Process WhitePoint PieceInfo"
).split(" ")

/** Pieces of page content, most of them against a rule. */
const OPERATORS = (
  "q|Q|BT ET|3 Tr|0 Tr|7 Tr|2 Tr|0 1 1 0 k|1 0 0 rg|0.5 g|0 0 0 1 K|/DeviceCMYK cs|/DeviceRGB CS|/Pattern cs|/Foo cs|/Foo gs|/Foo Do|/Foo sh|/Foo ri|/Perceptual ri|/F 12 Tf|/F1 9 Tf|BT /F 12 Tf (A) Tj ET|BT /F 12 Tf 3 Tr (A) Tj ET|BT /F 12 Tf 3 Tr <00> Tj ET|BT /F 12 Tf <0024> Tj ET|(A) Tj|() Tj|[(A) -100 (B)] TJ|(A) '|1 2 (A) \"|" +
  "/P BMC EMC|/P << /MCID 0 >> BDC EMC|/OC /Foo BDC EMC|/Span << /ActualText (x) >> BDC EMC|/#ff BMC EMC|MP|/A MP|BX foo EX|foo|1 0 0 1 0 0 cm|1 0 0 cm|2147483648 0 m|0 0 10 10 re f|0 0 10 10 re W n|0 0 m 10 10 l S|BI /W 1 /H 1 /BPC 8 /CS /G ID x EI|BI /W 1 /H 1 /BPC 8 /CS /CMYK ID xxxx EI|BI /W 8 /H 1 /IM true ID x EI|BI /W 1 /H 1 /CS /G /BPC 8 /F /LZW ID x EI|<4> Tj|]|>>|% x|1 i|50 Tz|[1 2] 0 d|/G gs|/X Do|/I Do|/C cs 0 scn|/P scn"
).split("|")

type Random = (n: number) => number
/** The same numbers for the same seed. */
export const randomOf = (seed: number): Random => {
  let s = Math.imul(seed, 7919) + 1
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0
    return (s >>> 8) % n
  }
}

interface Slot {
  readonly name: string
  readonly value: Value
  readonly set: (v: Value | undefined) => void
}

const slotsOf = (v: Value, path: string, slots: Slot[]) => {
  if (Array.isArray(v)) {
    // Enough of a long list.
    for (const [i, x] of v.slice(0, 40).entries()) {
      slots.push({ name: `${path}[${i}]`, value: x, set: (to) => (to === undefined ? v.splice(i, 1) : (v[i] = to as never)) })
      slotsOf(x, `${path}[${i}]`, slots)
    }
  } else if (isDict(v))
    for (const [key, x] of v) {
      slots.push({ name: `${path}/${key}`, value: x, set: (to) => (to === undefined ? v.delete(key) : v.set(key, to as never)) })
      slotsOf(x, `${path}/${key}`, slots)
    }
}

const copy = (v: Value): Value => (Array.isArray(v) ? (v.map(copy) as Value) : isDict(v) ? (new Map([...v].map(([k, x]) => [k, copy(x)])) as PdfDict) : v)

const short = (v: Value | undefined): string => {
  if (v instanceof PdfRef) return `${v.num} R`
  if (v instanceof PdfName) return `/${v.name.slice(0, 40)}`
  if (v instanceof PdfString) return `(${latin1(v.bytes.subarray(0, 20))})`
  if (Array.isArray(v)) return `[${v.slice(0, 5).map(short).join(" ")}]`
  return isDict(v) ? `<<${[...v].slice(0, 5).map(([k, x]) => `${k} ${short(x)}`).join(" ")}>>` : String(v)
}

/** Undefined if this PDF cannot be opened. `what` says what was changed. */
export const changePdf = async (source: Uint8Array, random: Random): Promise<{ readonly pdf: Uint8Array; readonly what: string } | undefined> => {
  const opened = await openPdf(source)
  if (!opened || opened.encrypted || opened.unreadable !== undefined) return undefined
  const { doc } = opened
  const what: string[] = []
  const pick = <T>(list: ReadonlyArray<T>): T => list[random(list.length)]!
  if (!random(6)) await changeFont(doc, random, pick, what)
  else for (let i = 0; i <= random(3); i++) change(doc, random, pick, what)
  const pdf = doc.write()
  if (!random(12)) {
    // One byte of the file itself.
    const at = random(pdf.length)
    what.push(`byte ${at}`)
    pdf[at] = random(256)
  }
  return { pdf, what: what.join("; ") }
}

/** A few bytes of a font file, most of them where it says what is where. */
const changeFont = async (doc: PdfDocument, random: Random, pick: <T>(list: ReadonlyArray<T>) => T, what: string[]) => {
  const files = [...doc.objects].flatMap(([n, { value }]) => (isDict(value) ? ["FontFile", "FontFile2", "FontFile3"].flatMap((key) => doc.stream(value.get(key)) ?? []).map((file) => [n, file] as const) : []))
  if (!files.length) return
  const [n, file] = pick(files)
  const decoded = await doc.decode(file).catch(() => undefined)
  if (!decoded) return
  const data = Uint8Array.from(decoded)
  const view = new DataView(data.buffer)
  const head = latin1(data.subarray(0, 4))
  const places: Array<readonly [string, number, number]> = [["", 0, data.length], ["start", 0, Math.min(1500, data.length)]] // prettier-ignore
  if (head === "\0\x01\0\0" || head === "OTTO") {
    const tables = view.getUint16(4)
    places.splice(0, 2, ["tables", 0, 12 + tables * 16])
    for (let i = 0, o = 12; i < tables; i++, o += 16) places.push([latin1(data.subarray(o, o + 4)), view.getUint32(o + 8), Math.min(300, view.getUint32(o + 12))])
  }
  for (let i = 0; i <= random(2); i++) {
    const [name, start, length] = pick(places)
    const at = start + random(Math.max(1, length))
    if (at >= data.length) continue
    data[at] = pick([0, 1, 2, 128, 255, random(256)])
    what.push(`font of ${n}: ${name}+${at - start} = ${data[at]}`)
  }
  file.dict.delete("Filter")
  file.dict.delete("DecodeParms")
  for (const o of doc.objects.values()) if (o.value === file.dict && o.stream) o.stream.data = data
}

const change = (doc: PdfDocument, random: Random, pick: <T>(list: ReadonlyArray<T>) => T, what: string[]) => {
  const numbers = doc.used()
  const n = pick(numbers)
  const object = doc.objects.get(n)!
  const some = (): Value => {
    // Mostly objects that are there; what is missing counts as null.
    const text = pick(VALUES).replace(/REF/g, () => (random(20) ? `${pick(numbers) + 1_000_000} 0 R` : "99999 0 R"))
    const real = (v: Value): Value => {
      if (v instanceof PdfRef) return new PdfRef(v.num > 900_000 ? v.num - 1_000_000 : v.num, 0)
      if (Array.isArray(v)) return v.map((x) => real(x)) as Value
      return isDict(v) ? (new Map([...v].map(([k, x]) => [k, real(x)])) as PdfDict) : v
    }
    return real(valueOf(text))
  }
  const slots: Slot[] = []
  slotsOf(object.value, String(n), slots)
  const kind = random(object.stream ? 12 : 9)
  if (kind >= 9) {
    const dict = object.value as PdfDict
    const data = object.stream!.data
    const filter = doc.name(dict.get("Filter"))
    if (kind === 11 || (filter !== undefined && filter !== "FlateDecode") || data.length > 100_000) {
      // The data as it is stored.
      const at = random(data.length + 1)
      what.push(`${n}: ${kind === 11 ? "data" : "stream"} ${at}`)
      if (random(3)) object.stream!.data = Uint8Array.from(data, (b, i) => (i === at ? random(256) : b))
      else object.stream!.data = data.slice(0, at)
      return
    }
    let content: string
    try {
      content = latin1(filter ? inflateSync(data) : data)
    } catch {
      return
    }
    const tokens = content.split(/(\s+)/)
    // Between two operators, or anywhere.
    const at = random(tokens.length)
    const operator = pick(OPERATORS)
    const how = random(4)
    what.push(`${n}: ${how === 0 ? "without" : how === 1 ? "instead of" : "before"} token ${at}${how ? ` ${operator}` : ""}`)
    if (how === 0) tokens.splice(at, 1)
    else if (how === 1) tokens[at] = ` ${operator} `
    else if (random(2)) tokens.splice(at, 0, ` ${operator} `)
    else tokens[random(2) ? 0 : tokens.length - 1] += ` ${operator} `
    dict.delete("Filter")
    dict.delete("DecodeParms")
    object.stream!.data = bytesOf(tokens.join(""))
    return
  }
  const slot = slots.length ? pick(slots) : undefined
  if (kind === 8 || !slot) {
    // A new entry, in a dictionary of the object.
    const dicts = [object.value, ...slots.map((s) => s.value)].filter(isDict)
    if (!dicts.length) return
    const [key, value] = [pick(KEYS), some()]
    pick(dicts).set(key, value as never)
    what.push(`${n} + /${key} ${short(value)}`)
    return
  }
  const from = short(slot.value)
  if (kind <= 2) {
    // The same value behind one or two references.
    const ref = doc.add(slot.value)
    slot.set(random(2) ? ref : doc.add(ref))
    what.push(`${slot.name} ${from} behind a reference`)
  } else if (kind === 3) {
    slot.set(undefined)
    what.push(`without ${slot.name} ${from}`)
  } else {
    // Something else: from the list, from elsewhere in the document, or a little different.
    const others: Slot[] = []
    if (kind === 6) slotsOf(doc.objects.get(pick(numbers))!.value, "", others)
    let to: Value = others.length ? copy(pick(others).value) : some()
    if (kind === 7 && typeof slot.value === "number") to = slot.value + pick([1, -1, 0.5, 2, 100, -1000])
    if (kind === 7 && slot.value instanceof PdfName) to = pdfName(pick([`${slot.value.name}\xff`, `${slot.value.name} `, slot.value.name.toLowerCase(), slot.value.name.repeat(20)]))
    slot.set(random(4) ? to : doc.add(to))
    what.push(`${slot.name} ${from} → ${short(to)}`)
  }
}
