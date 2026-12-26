// Small PDFs that each break one rule of PDF/A-3, or come close to it. For every one of them holds:
// either beleglint sees a problem, or veraPDF accepts the result (test/pdf-verapdf.test.ts).
import { deflateSync, inflateSync } from "node:zlib"
import { REGULAR } from "../../src/pdf/noto-sans.ts"
import { cff, type1 } from "./fonts.ts"

/** A PDF with one page and any objects; object 4 is the content of the page. `page` adds entries to the page. */
export const pdfOf = (content: string, resources = "", more: ReadonlyArray<string> = [], catalog = "", page = "", contents = "4 0 R") => {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contents} /Resources << ${resources} >> ${page} >>`,
    stream("", content),
    ...more,
  ]
  // One byte for each character, so that a content can have any bytes.
  return Uint8Array.from(`%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n%%EOF\n`, (c) => c.charCodeAt(0))
}
const stream = (entries: string, data: string) => `<< ${entries} /Length ${data.length} >>\nstream\n${data}\nendstream`

const N = (length: number) => "N".repeat(length)
const draw = "0 0 10 10 re f"
const text = "BT /F 12 Tf 10 10 Td (A) Tj ET"

const image = (entries: string, data = "x", colour = "/ColorSpace /DeviceGray /BitsPerComponent 8") => stream(`/Type /XObject /Subtype /Image /Width 1 /Height 1 ${colour} ${entries}`, data)
const withImage = (entries: string, data?: string, colour?: string, more: ReadonlyArray<string> = []) => pdfOf("/I Do", "/XObject << /I 5 0 R >>", [image(entries, data, colour), ...more])
const form = (entries: string, content = draw) => stream(`/Type /XObject /Subtype /Form /BBox [0 0 10 10] /Resources << >> ${entries}`, content)
const withForm = (entries: string, content?: string, more: ReadonlyArray<string> = []) => pdfOf("/X Do", "/XObject << /X 5 0 R >>", [form(entries, content), ...more])
const annotation = (entries: string, more: ReadonlyArray<string> = []) => pdfOf("", "", [`<< /Type /Annot ${entries} >>`, form(""), ...more], "", "/Annots [5 0 R]")
const state = (entries: string, more: ReadonlyArray<string> = [], content = `/G gs ${draw}`) => pdfOf(content, `/ExtGState << /G << ${entries} >> >>`, more)
const colour = (space: string, more: ReadonlyArray<string> = [], content = `/C cs 0 scn ${draw}`) => pdfOf(content, `/ColorSpace << /C ${space} >>`, more)

/** The smallest profile that says how to convert colours: a header and one table. */
export const iccOf = (kind: string, version = 4) => `\0\0\0\x98\0\0\0\0${String.fromCharCode(version)}\0\0\0${kind}XYZ ${"\0".repeat(12)}acsp${"\0".repeat(88)}\0\0\0\x01A2B0\0\0\0\x90\0\0\0\x08mft2\0\0\0\0`
const profile = (kind: string, version: number, parts: number) => stream(`/N ${parts}`, iccOf(kind, version))
const FUNCTION = "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] /N 1 >>"
const OTHER = "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [0 1 0] /N 1 >>"

const FILE = Buffer.from(REGULAR, "base64").toString("hex")
const NOTO = stream("/Filter [/ASCIIHexDecode /FlateDecode]", `${FILE}>`)
/** Noto Sans as a font with one byte for each character. Its letter A is 639 wide. */
const simple = (entries: string, descriptor = "", content = text) =>
  pdfOf(content, "/Font << /F 5 0 R >>", [
    `<< /Subtype /TrueType ${entries} /FontDescriptor 6 0 R >>`,
    `<< /Type /FontDescriptor /FontName /AAAAAA+Noto /Flags 32 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 1000 /Descent 0 /CapHeight 700 /StemV 80 /FontFile2 7 0 R ${descriptor} >>`,
    NOTO,
  ])
const WIDTHS = "/FirstChar 65 /LastChar 65 /Widths [639]"
const ENCODING = "/Encoding /WinAnsiEncoding"
const type3 = (entries: string, content = text, glyph = "500 0 d0 0 0 10 10 re f") =>
  pdfOf(content, "/Font << /F 5 0 R >>", [
    `<< /Subtype /Type3 /FontBBox [0 0 10 10] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /a 6 0 R /.notdef 6 0 R >> /Resources << >> /FirstChar 65 /LastChar 65 /Widths [500] ${entries} >>`,
    stream("", glyph),
  ])

const composite = ({ font = "/Type /Font", cid = "/Type /Font", map = "/CIDToGIDMap /Identity", widths = "/DW 632", encoding = "/Identity-H", ordering = "Identity", mode = 0, first = 0, text = "0024", mode3 = "", descriptor = "", described = "/Type /FontDescriptor" } = {}) =>
  pdfOf(`BT ${mode3} /F 12 Tf 10 10 Td <${text}> Tj ET`, "/Font << /F 5 0 R >>", [
    `<< ${font} /Subtype /Type0 /BaseFont /AAAAAA+Noto /Encoding ${encoding} /DescendantFonts [<< ${cid} /Subtype /CIDFontType2 /BaseFont /AAAAAA+Noto /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ${widths} ${map} /FontDescriptor 6 0 R >>] >>`,
    `<< ${described} /FontName /AAAAAA+Noto /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 1000 /Descent 0 /CapHeight 700 /StemV 80 /FontFile2 7 0 R ${descriptor} >>`,
    NOTO,
    stream(`/Type /CMap /CMapName /Own /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 0 >> /WMode ${mode}`, `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 0 >> def /CMapName /Own def /CMapType 1 def /WMode 0 def 1 begincodespacerange <0000> <ffff> endcodespacerange 1 begincidrange <0000> <ffff> ${first} endcidrange endcmap CMapName currentdict /CMap defineresource pop end end`),
  ])

/** One of the small fonts. */
const small = (file: string) =>
  pdfOf(text, "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /AAAAAA+Small /FirstChar 65 /LastChar 65 /Widths [500] /Encoding /WinAnsiEncoding /FontDescriptor 5 0 R >> >>", [
    `<< /Type /FontDescriptor /FontName /AAAAAA+Small /Flags 32 /FontBBox [0 0 500 700] /ItalicAngle 0 /Ascent 700 /Descent 0 /CapHeight 700 /StemV 80 /${file.startsWith("%!") ? "FontFile" : "FontFile3"} 6 0 R >>`,
    stream(file.startsWith("%!") ? `/Length1 ${file.indexOf("eexec") + 6} /Length2 ${file.length - file.indexOf("eexec") - 6 - 77} /Length3 77` : "/Subtype /Type1C", file),
  ])
const noto = inflateSync(Buffer.from(REGULAR, "base64"))
/** Noto Sans with other bytes in one of its tables, or in the entry of the table. The text has two bytes for each character. */
const damaged = (table: string, change: (view: DataView, table: number, entry: number) => void) => {
  const bytes = Uint8Array.from(noto)
  const view = new DataView(bytes.buffer)
  const entry = Buffer.from(bytes).indexOf(table)
  change(view, view.getUint32(entry + 8), entry)
  const file = Buffer.from(deflateSync(bytes)).toString("latin1")
  return changed(composite(), NOTO, stream("/Filter /FlateDecode", file))
}

/** Text that is only there to be searched, as below a scan. */
const invisible = (font: string, shown = "(A)") => pdfOf(`BT /F 12 Tf 3 Tr 10 10 Td ${shown} Tj ET`, `/Font << /F << /Type /Font ${font} >> >>`)

/** The same file with something else in the place of a text. Only before the objects are looked up, as there is no table of them. */
const changed = (pdf: Uint8Array, from: string, to: string) => {
  const s = Buffer.from(pdf).toString("latin1")
  if (!s.includes(from)) throw new Error(`${from} is not in the PDF`)
  return new Uint8Array(Buffer.from(s.replace(from, () => to), "latin1"))
}
/** A page whose content stands below this many nodes of the list of pages. */
export const nestedPages = (depth: number, content: string, resources = "") =>
  changed(
    pdfOf(content, resources, Array.from({ length: depth }, (_, i) => `<< /Type /Pages /Count 1 /Kids [${i === depth - 1 ? 3 : i + 6} 0 R] >>`)),
    "/Kids [3 0 R]", "/Kids [5 0 R]") // prettier-ignore
/** A value behind this many references. */
const chain = (from: number, length: number, value: string) => [...Array.from({ length }, (_, i) => `${from + i + 1} 0 R`), value]
/** Compressed content whose last part, in CMYK, is missing. */
const CUT_OFF = deflateSync(`${Array.from({ length: 500 }, (_, i) => `${i} ${(i * 7919) % 997} 10 10 re f`).join("\n")}\n0 1 1 0 k ${draw}`).toString("latin1").slice(0, 2000)
const HELVETICA = "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>"
/** Two pages lists that both have the page, with other sizes. */
const sharedPage = (second: string) =>
  changed(pdfOf(draw, "", ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>", `<< /Type /Pages /Kids [3 0 R] /Count 1 ${second} >>`]), "/Kids [3 0 R] /Count 1", "/Kids [5 0 R 6 0 R] /Count 2")

/** References to objects that the file does not have, where new ones could get their number. */
const MISSING = Array.from({ length: 40 }, (_, i) => `${i + 5} 0 R`).join(" ")

/** Two pages that use the same drawing in a drawing, which finds /C on the page. */
const twoPages = (first: string, second: string) => {
  const inner = ["/B Do", "/C Do"].map((content) => stream("/Type /XObject /Subtype /Form /BBox [0 0 10 10]", content))
  const page = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /XObject << /A 5 0 R /B 6 0 R ${second} >> >> >>`
  return changed(pdfOf("/A Do", `/XObject << /A 5 0 R /B 6 0 R ${first} >>`, [...inner, form(""), form("", "5 5 5 5 re f"), form(""), page]), "/Kids [3 0 R] /Count 1", "/Kids [3 0 R 10 0 R] /Count 2")
}

export const CASES: Readonly<Record<string, Uint8Array>> = {
  "drawing in a drawing, the same on two pages": twoPages("/C 7 0 R", "/C 7 0 R"),
  "drawing in a drawing, stored twice for two pages": twoPages("/C 7 0 R", "/C 9 0 R"),
  "drawing in a drawing, different on two pages": twoPages("/C 7 0 R", "/C 8 0 R"),
  "drawing in a drawing, missing on the second page": twoPages("/C 7 0 R", ""),
  // The second page draws /B itself, with a copy of /C, and neither copy says where /D is.
  "drawing in a drawing, whose copy needs a drawing itself": (() => {
    const bare = (content: string) => stream("/Type /XObject /Subtype /Form /BBox [0 0 10 10]", content)
    const names = (c: number) => `/XObject << /A 5 0 R /B 6 0 R /C ${c} 0 R /D 9 0 R >>`
    const page = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 11 0 R /Resources << ${names(8)} >> >>`
    return changed(pdfOf("/A Do", names(7), [bare("/B Do"), bare("/C Do"), bare("/D Do"), bare("/D Do"), form(""), page, stream("", "/B Do")]), "/Kids [3 0 R] /Count 1", "/Kids [3 0 R 10 0 R] /Count 2")
  })(),
  // Operands of page content
  "inline image with 3 bits": pdfOf("BI /W 1 /H 1 /BPC 3 /CS /G ID x EI"),
  "tag of 128 bytes": pdfOf(`/${N(128)} BMC EMC`),
  "tag of 127 bytes": pdfOf(`/${N(127)} BMC EMC`),
  "text of 32768 bytes": pdfOf(`/Span << /ActualText (${N(32768)}) >> BDC EMC`),
  "text of 32767 bytes": pdfOf(`/Span << /ActualText (${N(32767)}) >> BDC EMC`),
  "text of 32768 bytes in hexadecimal": pdfOf(`/Span << /ActualText <${"41".repeat(32768)}> >> BDC EMC`),
  "long text in a list in a dictionary": pdfOf(`/Span << /A [<< /B (${N(32768)}) >>] >> BDC EMC`),
  "long name as a key": pdfOf(`/Span << /${N(128)} 1 >> BDC EMC`),
  "long name in a list in a dictionary": pdfOf(`/Span << /A [/${N(128)}] >> BDC EMC`),
  "long name of a point": pdfOf(`/${N(128)} MP`),
  "long name in the content of a form": withForm("", `/${N(128)} BMC EMC`),
  "glyph with other resources than its font": changed(changed(type3("/Encoding << /Differences [65 /a] >>", text, "500 0 d0 /C cs 0 0 10 10 re f"), "/Resources << >> /FirstChar", "/Resources << /ColorSpace << /C /DeviceGray >> >> /FirstChar"), ">>\nstream\n500 0", "/Resources << /ColorSpace << /C [<< >>] >> >> >>\nstream\n500 0"),
  "long name in a glyph": type3("/Encoding << /Differences [65 /a] >>", text, `500 0 d0 /${N(128)} BMC EMC`),
  "tag that is not UTF-8": pdfOf("/\xff BMC EMC"),
  "large number": pdfOf("2147483648 0 0 1 0 0 cm"),
  "large number in a dictionary": pdfOf("/Span << /MCID 2147483648 >> BDC EMC"),
  "large number in a list": pdfOf("[2147483648] 0 d"),
  "tiny number in a list": pdfOf(`[0.${"0".repeat(38)}1] 0 d`),
  "damaged hexadecimal text": pdfOf("/Span << /ActualText <4> >> BDC EMC"),
  "28 graphics states": pdfOf("q ".repeat(28) + "Q ".repeat(28)),
  "29 graphics states": pdfOf("q ".repeat(29) + "Q ".repeat(29)),
  "29 graphics states across a form": pdfOf(`${"q ".repeat(20)}/X Do ${"Q ".repeat(20)}`, "/XObject << /X 5 0 R >>", [form("", "q ".repeat(20) + "Q ".repeat(20))]),
  "unknown operator between BX and EX": pdfOf("BX foo EX"),
  "stray delimiter": pdfOf(`] ${draw}`),
  "stray brace": pdfOf(`} ${draw}`),
  "stray brace in a list": pdfOf("[}] 0 d"),
  "word in a list": pdfOf("[foo] 0 d"),
  "reference in page content": pdfOf("/Span << /A 1 0 R >> BDC EMC"),
  "reference as an operand": pdfOf("1 0 R BMC EMC"),
  "damaged number": pdfOf("1-2 w"),
  "unknown rendering intent": pdfOf("/Foo ri"),

  // Images in page content
  "inline image": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G ID x EI"),
  "inline image after a stray value": pdfOf("1 BI /W 1 /H 1 /BPC 8 /CS /G ID x EI"),
  "inline image before a stray value": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G ID x EI 1"),
  "inline image without bits": pdfOf("BI /W 1 /H 1 /CS /G ID x EI"),
  "inline image without a size": pdfOf("BI /BPC 8 /CS /G ID x EI"),
  "inline image without a colour space": pdfOf("BI /W 1 /H 1 /BPC 8 ID x EI"),
  "inline mask with 8 bits": pdfOf("BI /W 8 /H 1 /IM true /BPC 8 ID xxxxxxxx EI"),
  "inline mask": pdfOf("BI /W 8 /H 1 /IM true /BPC 1 ID x EI"),
  "inline mask with interpolation": pdfOf("BI /W 8 /H 1 /IM true /I true ID x EI"),
  "inline image with LZW": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /F /LZW ID x EI"),
  "inline image with LZW in a list": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /F [/AHx /LZW] ID 00> EI"),
  "inline image with an unknown intent": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /Intent /Foo ID x EI"),
  "inline image with a long name": pdfOf(`BI /W 1 /H 1 /BPC 8 /CS /G /${N(128)} 1 ID x EI`),
  "inline image with a long text": pdfOf(`BI /W 1 /H 1 /BPC 8 /CS [/I /RGB 0 (${N(32768)})] ID x EI`),
  "inline image with a large number": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /D [0 2147483648] ID x EI"),
  "inline image with alternates": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /Alternates [] ID x EI"),
  "inline image with OPI": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /OPI << >> ID x EI"),
  "inline image with an undefined colour space": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /Foo ID x EI"),
  "inline image with a palette in CMYK": pdfOf("BI /W 1 /H 1 /BPC 8 /CS [/I /CMYK 0 <00000000>] ID x EI"),
  "end of an inline image without one": pdfOf("EI"),

  // Images
  "image with 3 bits": withImage("", "x", "/ColorSpace /DeviceGray /BitsPerComponent 3"),
  "image with 5 bits in a pattern": pdfOf(`/Pattern cs /P scn ${draw}`, "/Pattern << /P 5 0 R >>", [stream("/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 1 1] /XStep 1 /YStep 1 /Resources << /XObject << /I 6 0 R >> >>", "/I Do"), image("", "x", "/ColorSpace /DeviceGray /BitsPerComponent 5")]),
  "mask with 8 bits": withImage("/Mask 6 0 R", "x", undefined, [image("", "x", "/ImageMask true /BitsPerComponent 8")]),
  "mask with 8 bits that does not say it is one": withImage("/Mask 6 0 R", "x", undefined, [image("", "x")]),
  "soft mask with interpolation": withImage("/SMask 6 0 R", "x", undefined, [image("/Interpolate true")]),
  "soft mask with 3 bits": withImage("/SMask 6 0 R", "x", undefined, [image("", "x", "/ColorSpace /DeviceGray /BitsPerComponent 3")]),
  "image without a colour space": withImage("", "x", "/BitsPerComponent 8"),
  "image with an unknown intent": withImage("/Intent /Foo"),
  "image with a part in another file": withImage("/F (a.bin)"),
  "image with an unknown compression": withImage("/Filter /Foo"),
  "image of a page with 3 bits": pdfOf("", "", [stream("/Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 3", "x")], "", "/Thumb 5 0 R"),

  // Forms and graphics states
  "PostScript form": withForm("/Subtype2 /PS"),
  "form with PostScript": withForm("/PS 6 0 R", draw, [stream("", "x")]),
  "PostScript object": pdfOf("/X Do", "/XObject << /X 5 0 R >>", [stream("/Type /XObject /Subtype /PS", "x")]),
  "form from another file": withForm("/Ref << /F (a.pdf) /Page 0 >>"),
  "forms in forms without resources": pdfOf("/A Do", "/Font << /F 9 0 R >> /XObject << /A 5 0 R /B 6 0 R /C 7 0 R /D 8 0 R >>", [
    ...["/B Do", "/C Do", "/D Do", draw].map((content) => stream("/Type /XObject /Subtype /Form /BBox [0 0 10 10]", content)),
    "<< >>",
  ]),
  "forms that use many others, some without resources": (() => {
    const all = `/XObject << ${Array.from({ length: 12 }, (_, i) => `/X${i} ${i + 5} 0 R`).join(" ")} >>`
    const uses = (i: number) => `${draw} ${[i + 1, i + 2].filter((n) => n < 12).map((n) => `/X${n} Do`).join(" ")}`
    return pdfOf("/X0 Do", all, Array.from({ length: 12 }, (_, i) => stream(`/Type /XObject /Subtype /Form /BBox [0 0 10 10] ${i % 2 ? `/Resources << ${all} >>` : ""}`, uses(i))))
  })(),
  "form without resources": pdfOf("/X Do", "/Font << /F 6 0 R >> /XObject << /X 5 0 R >>", [stream("/Type /XObject /Subtype /Form /BBox [0 0 10 10]", "/G gs"), "<< >>"]),
  "transfer function": state("/TR 5 0 R", [FUNCTION]),
  "transfer function 2": state("/TR2 5 0 R", [FUNCTION]),
  "blend mode": state("/BM /Foo"),
  "blend modes": state("/BM [/Foo /Normal]"),
  "halftone": state("/HT << /HalftoneType 3 /HalftoneName (A) >>"),
  "intent of a state": state("/RI /Foo"),
  "soft mask of a state": state("/SMask << /S /Luminosity /G 5 0 R >>", [form("/Group << /S /Transparency /CS /DeviceCMYK >>")]),

  // Colours
  "colour space named like a short name": pdfOf(`/RGB cs 0 scn ${draw}`, "/ColorSpace << /RGB [/Separation /\xff /DeviceRGB 5 0 R] >>", [FUNCTION]),
  "inline image with a colour space named like a short name": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G ID x EI", "/ColorSpace << /G /DeviceCMYK >>"),
  "damaged profile": colour("[/ICCBased 5 0 R]", [stream("/N 3", "x")]),
  "profile": colour("[/ICCBased 5 0 R]", [profile("mntrRGB ", 4, 3)]),
  "profile with another number of parts": colour("[/ICCBased 5 0 R]", [profile("mntrRGB ", 4, 1)]),
  "profile of version 5": colour("[/ICCBased 5 0 R]", [profile("mntrRGB ", 5, 3)]),
  "profile of a link": colour("[/ICCBased 5 0 R]", [profile("linkRGB ", 4, 3)]),
  "profile of a scanner": colour("[/ICCBased 5 0 R]", [profile("scnrLab ", 4, 3)]),
  "CMYK profile that is overprinted": pdfOf(`/G gs /C cs 0 0 0 0 scn ${draw}`, "/ColorSpace << /C [/ICCBased 5 0 R] >> /ExtGState << /G << /OP true /op true /OPM 1 >> >>", [profile("prtrCMYK", 2, 4)]),
  "default colour space with a damaged profile": pdfOf(`0 0 0 rg ${draw}`, "/ColorSpace << /DefaultRGB [/ICCBased 5 0 R] >>", [stream("/N 3", "x")]),
  "own output intent": pdfOf(`0 0 0 rg ${draw}`, "", [profile("mntrRGB ", 5, 3)], "/OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (x) /DestOutputProfile 5 0 R >>]"),
  "two output intents": pdfOf(`0 0 0 rg ${draw}`, "", [profile("mntrRGB ", 4, 3), profile("mntrRGB ", 2, 3)], "/OutputIntents [<< /S /GTS_PDFA1 /DestOutputProfile 5 0 R >> << /S /GTS_PDFX /DestOutputProfile 6 0 R /DestOutputProfileRef << >> >>]"),
  "shading pattern in CMYK": pdfOf(`/Pattern cs /P scn ${draw}`, "/Pattern << /P << /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceCMYK /Coords [0 0 1 1] /Function 5 0 R >> >> >>", [FUNCTION]),
  "shading pattern with a state": pdfOf(`/Pattern cs /P scn ${draw}`, "/Pattern << /P << /PatternType 2 /ExtGState << /BM /Foo >> /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 1 1] /Function 5 0 R >> >> >>", [FUNCTION]),
  "described colorants": colour("[/DeviceN [/A] /DeviceRGB 5 0 R << /Colorants << /A [/Separation /A /DeviceCMYK 5 0 R] >> >>]", [FUNCTION]),
  "spot colour that is not UTF-8": colour("[/Separation /\xff /DeviceRGB 5 0 R]", [FUNCTION]),
  "spot colour in two ways": pdfOf(`/C cs 0 scn /D cs 0 scn ${draw}`, "/ColorSpace << /C [/Separation /A /DeviceRGB 5 0 R] /D [/Separation /A /DeviceRGB 6 0 R] >>", [FUNCTION, OTHER]),
  "colour of 33 parts": colour(`[/DeviceN [${Array.from({ length: 33 }, (_, i) => `/C${i}`).join(" ")}] /DeviceRGB 5 0 R]`, [FUNCTION], draw.replace("0", "/C cs 0")),
  "colorant without a description": colour("[/DeviceN [/A] /DeviceRGB 5 0 R]", [FUNCTION]),
  "long name of a spot colour": colour(`[/Separation /${N(128)} /DeviceRGB 5 0 R]`, [FUNCTION]),
  "CMYK shading": pdfOf("/S sh", "/Shading << /S << /ShadingType 2 /ColorSpace /DeviceCMYK /Coords [0 0 1 1] /Function 5 0 R >> >>", [FUNCTION.replace("[0 0 0]", "[0 0 0 0]").replace("[1 0 0]", "[1 0 0 0]")]),

  // Fonts
  "font": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`),
  "font without a type": simple(`/BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`),
  "font with another type": simple(`/Type /Foo /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`),
  "font without a name": simple(`/Type /Font ${WIDTHS} ${ENCODING}`),
  "font without widths": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${ENCODING}`),
  "font without widths that is named like a standard font": simple(`/Type /Font /BaseFont /Helvetica ${ENCODING}`),
  "font with a wrong width": simple(`/Type /Font /BaseFont /AAAAAA+Noto /FirstChar 65 /LastChar 65 /Widths [600] ${ENCODING}`),
  "font without an encoding": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS}`),
  "font with another encoding": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} /Encoding /MacExpertEncoding`),
  "font with unknown names": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [65 /foo] >>`),
  "symbolic font with an encoding": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`, "/Flags 4"),
  "font with a wrong list of characters": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`, "/CharSet (/B) /CIDSet 5 0 R"),
  "font without a glyph": simple(`/Type /Font /BaseFont /AAAAAA+Noto /FirstChar 129 /LastChar 129 /Widths [600] ${ENCODING}`, "", text.replace("A", "\x81")),
  "invisible text without a glyph": simple(`/Type /Font /BaseFont /AAAAAA+Noto /FirstChar 129 /LastChar 129 /Widths [600] ${ENCODING}`, "", text.replace("A", "\x81").replace("Td", "Td 3 Tr")),
  "font that is chosen but not used": simple(`${ENCODING}`, "", "BT /F 12 Tf ET"),
  "drawn font": type3("/Type /Font /Encoding << /Differences [65 /a] >>"),
  "drawn font without a type": type3("/Encoding << /Differences [65 /a] >>"),
  "drawn font without a glyph": type3("/Type /Font /Encoding << /Differences [65 /b] >>"),
  "drawn font with .notdef": type3("/Type /Font /Encoding << /Differences [65 /.notdef] >>"),
  "invisible drawn font with .notdef": type3("/Type /Font /Encoding << /Differences [65 /.notdef] >>", text.replace("Td", "Td 3 Tr")),
  "drawn font with a wrong width": type3("/Type /Font /Encoding << /Differences [65 /a] >>", text, "600 0 d0 0 0 10 10 re f"),


  // Fonts with several bytes for each character
  "composite font": composite(),
  "composite font without types": composite({ font: "", cid: "" }),
  "composite font without a map of glyphs": composite({ map: "" }),
  "composite font with a wrong width": composite({ widths: "/DW 100" }),
  "composite font without widths": composite({ widths: "" }),
  "composite font with another character map": composite({ encoding: "/UniGB-UCS2-H" }),
  "composite font with its own character map": composite({ encoding: "8 0 R" }),
  "composite font with a character map of another collection": composite({ encoding: "8 0 R", ordering: "Japan1" }),
  "composite font with a character map in the other direction": composite({ encoding: "8 0 R", mode: 1 }),
  "composite font with a character map with large numbers": composite({ encoding: "8 0 R", first: 65000 }),
  "composite font with CID 0": composite({ text: "0000" }),
  "invisible text in a font that is not embedded": invisible("/Subtype /Type1 /BaseFont /Helvetica"),
  "invisible text in a font that is not embedded, without a glyph": invisible("/Subtype /Type1 /BaseFont /Helvetica", "<00>"),
  "invisible text in a font that is not embedded, with .notdef": invisible("/Subtype /Type1 /BaseFont /Helvetica /Encoding << /Differences [65 /.notdef] >>"),
  "invisible text in a TrueType font that is not embedded": invisible("/Subtype /TrueType /BaseFont /A /FirstChar 65 /LastChar 65 /Widths [650] /Encoding /StandardEncoding /FontDescriptor << /Type /FontDescriptor /FontName /A /Flags 32 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent 0 /CapHeight 700 /StemV 80 >>"),
  "invisible text in a composite font that is not embedded": invisible("/Subtype /Type0 /BaseFont /A /Encoding /GB-EUC-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /A /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>]", "<0041>"),
  "invisible composite font with CID 0": composite({ text: "0000", mode3: "3 Tr" }),
  "composite font with an incomplete list of glyphs": composite({ descriptor: "/CIDSet 8 0 R" }),
  "composite font without a type of its description": composite({ descriptor: "/CIDSet 8 0 R", described: "" }),
  "font of an unknown type": pdfOf(text, "/Font << /F << /Type /Font /Subtype /Foo /BaseFont /A >> >>"),
  "font of an annotation": annotation("/Subtype /Text /Rect [0 0 10 10] /F 4 /AP << /N 7 0 R >>", [form("", text).replace("/Resources << >>", "/Resources << /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>")]),
  "font of a state": state("/Font [<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> 12]", [], "BT /G gs (A) Tj ET"),
  "standard encoding without a base": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} /Encoding << /Differences [65 /A] >>`),

  // Annotations and form fields
  "note": annotation("/Subtype /Text /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >>"),
  "note without a look": annotation("/Subtype /Text /Rect [0 0 10 10] /F 4"),
  "note without a place": annotation("/Subtype /Text /F 4"),
  "note without a size": annotation("/Subtype /Text /Rect [5 5 5 5] /F 4"),
  "note with a damaged place": annotation("/Subtype /Text /Rect [0 0 (a) (b)] /F 4"),
  "note with another look": annotation("/Subtype /Text /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R /D 6 0 R /Foo 6 0 R >>"),
  "note with states": annotation("/Subtype /Text /Rect [0 0 10 10] /F 4 /AP << /N << /A 6 0 R >> >>"),
  "note with an empty look": annotation("/Subtype /Text /Rect [0 0 10 10] /F 4 /AP << >>"),
  "hidden note": annotation("/Subtype /Text /Rect [0 0 10 10] /F 6 /AP << /N 6 0 R >>"),
  "video": annotation("/Subtype /Movie /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >>"),
  "annotation without a type": annotation("/Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >>"),
  "button": annotation("/Subtype /Widget /FT /Btn /Rect [0 0 10 10] /F 4 /AS /A /AP << /N << /A 6 0 R >> >>"),
  "button with one look": annotation("/Subtype /Widget /FT /Btn /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >>"),
  "button without states": annotation("/Subtype /Widget /FT /Btn /Rect [0 0 10 10] /F 4 /AP << /N << >> >>"),
  "button with a state that is missing": annotation("/Subtype /Widget /FT /Btn /Rect [0 0 10 10] /F 4 /AP << /N << /A 6 0 R /B 99 0 R >> >>"),
  "button with a state that is a number": annotation("/Subtype /Widget /FT /Btn /Rect [0 0 10 10] /F 4 /AP << /N << /A 6 0 R /B 1 >> >>"),
  "field with actions": pdfOf("", "", ["<< /FT /Tx /T (A) /AA << /K << /S /JavaScript /JS (a) >> >> >>"], "/AcroForm << /Fields [5 0 R] >>"),
  "unfinished signature": pdfOf("", "", ["<< /FT /Sig /T (A) /V << /Type /Sig /Filter /Adobe.PPKLite /Contents <00> >> >>"], "/AcroForm << /Fields [5 0 R] >>"),
  "empty signature": pdfOf("", "", ["<< /FT /Sig /T (A) >>"], "/AcroForm << /Fields [5 0 R] >>"),

  // Parts that are hard to reach
  "page below 150 nodes": nestedPages(150, draw),
  "page below 150 nodes with a font that is not embedded": nestedPages(150, text, HELVETICA),
  "page in two places": sharedPage(""),
  "page in two places that looks different there": sharedPage("/Rotate 90"),
  "list of pages in itself": changed(pdfOf(draw), "/Kids [3 0 R]", "/Kids [3 0 R 2 0 R]"),
  "list of pages with a number": changed(pdfOf(draw), "/Kids [3 0 R]", "/Kids [3 0 R 5]"),
  "list of pages without a list": changed(pdfOf(draw, "", ["<< /Type /Pages /Count 0 >>"]), "/Kids [3 0 R]", "/Kids [3 0 R 5 0 R]"),
  "content that is a number": changed(pdfOf(draw), "/Contents 4 0 R", "/Contents [4 0 R 5]"),
  "content behind many references": changed(pdfOf("", "", chain(5, 40, stream("", "0 1 1 0 k 0 0 10 10 re f"))), "/Contents 4 0 R", "/Contents 5 0 R"),
  "annotation behind many references": pdfOf("", "", chain(5, 40, "<< /Type /Annot /Subtype /Movie /Rect [0 0 10 10] /F 4 >>"), "", "/Annots [5 0 R]"),
  "annotations that are no list": pdfOf("", "", ["<< /Type /Annot /Subtype /Movie /Rect [0 0 10 10] /F 4 >>"], "", "/Annots 5 0 R"),
  "annotation that is a number": pdfOf("", "", [], "", "/Annots [5]"),
  "button whose type stands far above": pdfOf("", "", ["<< /Type /Annot /Subtype /Widget /Parent 7 0 R /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >> >>", form(""), ...Array.from({ length: 30 }, (_, i) => `<< /Parent ${i + 8} 0 R >>`), "<< /FT /Btn /T (A) >>"], "", "/Annots [5 0 R]"),
  "field that is a part of itself": pdfOf("", "", ["<< /Type /Annot /Subtype /Widget /FT /Tx /T (A) /Parent 7 0 R /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >> >>", form(""), "<< /Parent 5 0 R >>"], "", "/Annots [5 0 R]"),
  "list of pages with a wrong number": changed(pdfOf(draw), "/Count 1", "/Count 5"),
  "list of pages whose number is a word": changed(pdfOf(draw), "/Count 1", "/Count /A"),
  "page that is its own list": changed(pdfOf(draw), "/Pages 2 0 R", "/Pages 3 0 R"),
  "catalog without a type": changed(pdfOf(draw), "/Type /Catalog", ""),
  "layers without settings": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>"], "/OCProperties << /OCGs [5 0 R] >>"),
  "layer that is missing": pdfOf("", "", [], "/OCProperties << /OCGs [5 0 R] /D << /Name (A) /Order [5 0 R] >> >>"),
  "layer whose name is a list": pdfOf("", "", ["<< /Type /OCG /Name [] >>"], "/OCProperties << /OCGs [5 0 R] /D << /Name (A) /Order [5 0 R] >> >>"),
  "CMYK profile that is overprinted in an unknown way": pdfOf(`/G gs /C cs 0 0 0 0 scn ${draw}`, "/ColorSpace << /C [/ICCBased 5 0 R] >> /ExtGState << /G << /OP true /op true /OPM 10 >> >>", [profile("prtrCMYK", 2, 4)]),
  "rectangle with a list in it": pdfOf("0 0 10 [null] re f"),
  "rectangle with three numbers": pdfOf("0 0 10 re f"),
  "drawn font with a glyph that is a number": changed(type3("/Encoding << /Differences [65 /a] >>"), "/.notdef 6 0 R", "/.notdef 5"),
  "pattern that is a number": pdfOf(`/Pattern cs /P scn ${draw}`, "/Pattern << /P 5 >>"),
  "shading pattern without a shading": pdfOf(`/Pattern cs /P scn ${draw}`, "/Pattern << /P << /PatternType 2 >> >>"),
  "graphics state that is a number": pdfOf(`/G gs ${draw}`, "/ExtGState << /G 5 >>"),
  "soft mask without a drawing": state("/SMask << /S /Luminosity >>"),
  "spot colour that differs far below": pdfOf(`/C cs 0 scn /D cs 0 scn ${draw}`, "/ColorSpace << /C [/Separation /A /DeviceRGB 5 0 R] /D [/Separation /A /DeviceRGB 17 0 R] >>", [...Array.from({ length: 11 }, (_, i) => `[${i + 6} 0 R]`), FUNCTION, ...Array.from({ length: 11 }, (_, i) => `[${i + 18} 0 R]`), OTHER]),
  "inline image with several spot colours": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /C ID \x01 EI EI 0 0 10 10 re f", "/ColorSpace << /C [/DeviceN [/A /B /C /D] /DeviceRGB 5 0 R << /Colorants << /A [/Separation /A /DeviceRGB 5 0 R] /B [/Separation /B /DeviceRGB 5 0 R] /C [/Separation /C /DeviceRGB 5 0 R] /D [/Separation /D /DeviceRGB 5 0 R] >> >>] >>", [FUNCTION]),
  "inline image whose end is not clear": pdfOf("BI /W 1 /H 1 /BPC 8 /CS /G /F /RL ID \x00x\x80 EI /\xc3\xa4 BMC 0 1 1 0 k 0 0 10 10 re f EMC BI /W 1 /H 1 /BPC 8 /CS /G /F /RL ID \x00x\x80 EI"),
  "font with two files": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`, "/FontFile3 4 0 R"),
  "font with a damaged file and an empty text": pdfOf("BT /F 12 Tf () Tj ET", "/Font << /F 5 0 R >>", ["<< /Type /Font /Subtype /Type1 /BaseFont /AAAAAA+A /FirstChar 65 /LastChar 65 /Widths [500] /FontDescriptor 6 0 R >>", "<< /Type /FontDescriptor /FontName /AAAAAA+A /Flags 32 /FontBBox [0 0 1 1] /ItalicAngle 0 /Ascent 1 /Descent 0 /CapHeight 1 /StemV 1 /FontFile 7 0 R >>", stream("", "x")]),
  "composite font with two parts": changed(composite(), ">>] >>", ">> << /Type /Font >>] >>"),
  "composite font with a damaged list of widths": composite({ widths: "/W [36 36 (a)]" }),

  "content that is cut off": changed(pdfOf("%"), stream("", "%"), stream("/Filter /FlateDecode", CUT_OFF)),
  "content that is cut off within a row": changed(pdfOf("%"), stream("", "%"), stream("/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 20 >>", deflateSync(Buffer.from(`\0${draw.padEnd(20)}\x000 1 1 0 k`)).toString("latin1"))),
  "compressed content with a line end after it": changed(pdfOf("%"), stream("", "%"), stream("/Filter /FlateDecode", `${deflateSync(draw).toString("latin1")}\r\n`)),
  "font with other characters among its digits": changed(simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`), FILE.slice(0, 200), `${FILE.slice(0, 200)}[]`),

  // What is copied from the input, or changed in it
  "long identity of the file": changed(pdfOf(draw), "/Root 1 0 R", `/Root 1 0 R /ID [(${N(32768)}) (a)]`),
  "identity of the file": changed(pdfOf(draw), "/Root 1 0 R", "/Root 1 0 R /ID [<00112233445566778899aabbccddeeff> (a)]"),
  "description in the trailer": changed(pdfOf(draw), "/Root 1 0 R", "/Root 1 0 R /Info << /Title (A) >>"),
  "long description": changed(pdfOf(draw), "/Root 1 0 R", `/Root 1 0 R /Info << /Title (${N(32768)}) >>`),
  "layers that share their settings": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>", "<< /Order [5 0 R] >>"], "/OCProperties << /OCGs [5 0 R] /D 6 0 R /Configs [6 0 R] >>"),
  "layers with the same settings twice": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>", "<< /Name (A) >>"], "/OCProperties << /OCGs [5 0 R] /D << /Name (B) >> /Configs [6 0 R 6 0 R] >>"),
  "layer that is no object": pdfOf("", "", [], "/OCProperties << /OCGs [<< /Type /OCG /Name (Plan) >>] /D << /Name (B) /Order [] >> >>"),
  "name that becomes too long as UTF-8": pdfOf("", "", [`<< /Type /StructElem /S /${"\xff".repeat(100)} /P 6 0 R >>`, "<< /Type /StructTreeRoot /K 5 0 R >>"], "/StructTreeRoot 6 0 R"),
  "name of a file that becomes too long": pdfOf("", "", [`<< /Type /Filespec /F (${"\xe4".repeat(20_000)}) /EF << /F 6 0 R >> >>`, stream("", "x")], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "attached files with one key": pdfOf("", "", ["<< /Type /Filespec /F (a.txt) /EF << /F 7 0 R >> >>", "<< /Type /Filespec /F (b.txt) /EF << /F 7 0 R >> >>", stream("", "x")], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R (a) 6 0 R] >> >>"),
  "drawings named like parts of files and signatures": pdfOf("/EF Do /ByteRange Do /AF Do", "/XObject << /EF 5 0 R /ByteRange 5 0 R /AF 5 0 R >>", [form("")]),
  "output intent that names a profile elsewhere": pdfOf(`0 0 0 rg ${draw}`, "", [profile("mntrRGB ", 4, 3)], "/OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (x) /DestOutputProfile 5 0 R /DestOutputProfileRef << >> >>]"),

  // The document
  "name in a list that is not UTF-8": pdfOf("", "", [], "/PieceInfo << /A << /LastModified (D:2026) /Private [/\xff] >> >>"),
  "long name in a list": pdfOf("", "", [], `/PieceInfo << /A << /LastModified (D:2026) /Private [/${N(128)}] >> >>`),
  "long text in a list": pdfOf("", "", [], `/PieceInfo << /A << /LastModified (D:2026) /Private [(${N(32768)})] >> >>`),
  "long name of its own": pdfOf("", "", [`/${N(128)}`], "/PieceInfo << /A << /LastModified (D:2026) /Private 5 0 R >> >>"),
  "metadata without a type": withForm("/Metadata 6 0 R", draw, [stream("", "x")]),
  "metadata of an image": withImage("/Metadata 6 0 R", "x", undefined, [stream("/Subtype /XML", "<x/>")]),
  "form named Metadata": pdfOf("/Metadata Do", "/XObject << /Metadata 5 0 R >>", [form("")]),
  "form named Metadata, without a type": pdfOf("/Metadata Do", "/XObject << /Metadata 5 0 R >>", [stream("/Subtype /Form /BBox [0 0 10 10] /Resources << >>", draw)]),
  "drawings named like parts of a font": pdfOf("/CIDSet Do", "/XObject << /FontFile 5 0 R /CIDSet 5 0 R >>", [form("")]),
  "page of 2 points": pdfOf("", "", [], "", "/CropBox [0 0 2 2]"),
  "page with a damaged box": pdfOf("", "", [], "", "/CropBox 5"),
  "hidden action": pdfOf("", "", [], "/OpenAction << /S /Hide /T (A) >>"),
  "following action": pdfOf("", "", [], "/OpenAction << /S /URI /URI (https://example.com) /Next [<< /S /Named /N /Print >>] >>"),
  // Values of a wrong type, which programs read in different ways
  "composite font with widths from a character that is no whole number": composite({ widths: "/DW 632 /W [36.5 [632]]" }),
  "font with a list of differences that has something else": simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [64 /A 7 0 R] >>`),
  "font whose first character is no whole number": simple(`/Type /Font /BaseFont /AAAAAA+Noto /FirstChar 65.5 /LastChar 65.5 /Widths [639] ${ENCODING}`, "", text.replace("Td", "Td 3 Tr")),
  "drawn font with a list of differences that has something else": type3("/Type /Font /Encoding << /Differences [[] 65 /a] >>"),
  "invisible drawn font without a glyph": type3("/Type /Font /Encoding << /Differences [65 /b] >>", text.replace("Td", "Td 3 Tr")),
  "image whose soft mask is a name": withImage("/SMask /Foo"),
  "image whose mask is a dictionary": withImage("/Mask << >>"),
  "image with a list of colours as its mask": withImage("/Mask [0 0]"),
  "state whose soft mask is a list": state("/SMask []"),
  "state without a soft mask": state("/SMask /None"),
  "state whose font is a name": state("/Font /F"),
  "page whose transparency is a number": pdfOf(draw, "", [], "", "/Group 1"),
  "drawing whose transparency is a number": withForm("/Group 1"),
  "page whose small picture is a name": pdfOf(draw, "", [], "", "/Thumb /Foo"),
  "annotation whose appearance is a list": annotation("/Subtype /Link /Rect [0 0 10 10] /F 4 /AP []"),
  "annotation whose settings are no whole number": annotation("/Subtype /Link /Rect [0 0 10 10] /F 4.5"),
  "annotation whose action is a text": annotation("/Subtype /Link /Rect [0 0 10 10] /F 4 /A (javascript)"),
  "action that is followed by a name": pdfOf(draw, "", [], "/OpenAction << /S /GoTo /D [3 0 R /Fit] /Next /Foo >>"),
  "document that opens at a page": pdfOf(draw, "", [], "/OpenAction [3 0 R /Fit]"),
  "layers whose order is a number": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>"], "/OCProperties << /OCGs [5 0 R] /D << /Name (A) /Order 1 >> >>"),
  "layers whose list is a number": pdfOf("", "", [], "/OCProperties << /OCGs 1 /D << /Name (A) >> >>"),
  "layers with settings that are a number": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>"], "/OCProperties << /OCGs [5 0 R] /D << /Name (A) >> /Configs [1] >>"),
  "form whose fields are a number": pdfOf("", "", [], "/AcroForm << /Fields 1 >>"),
  "form with a field that is a number": pdfOf("", "", [], "/AcroForm << /Fields [1] >>"),
  "structure whose namespace is no object of its own": pdfOf(draw, "", ["<< /Type /StructTreeRoot /K 6 0 R /Namespaces [] >>", "<< /Type /StructElem /S /Document /P 5 0 R /NS << /Type /Namespace /NS (http://iso.org/pdf2/ssn) >> >>"], "/StructTreeRoot 5 0 R /MarkInfo << /Marked true >>"),
  "attached file that describes itself": pdfOf(draw, "", ["<< /Type /Filespec /F (a.txt) /EF << /F 6 0 R >> >>", stream("/Type << /Type /Filespec /F (b.txt) /EF << /F 6 0 R >> >>", "x")], "/AF [5 0 R]"),
  "font whose flags are a text": changed(simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`), "/Flags 32", "/Flags (32)"),
  "font without flags": changed(simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`), "/Flags 32", ""),
  "image that is a mask or not": withImage("/ImageMask 1"),
  "structure that contains itself": pdfOf(draw, "", ["<< /Type /StructTreeRoot /K 6 0 R >>", "<< /Type /StructElem /S /Document /P 5 0 R /K [7 0 R] >>", "<< /Type /StructElem /S /P /P 6 0 R /K 6 0 R >>"], "/StructTreeRoot 5 0 R"),
  "structure with the same element twice": pdfOf(draw, "", ["<< /Type /StructTreeRoot /K 6 0 R >>", "<< /Type /StructElem /S /Document /P 5 0 R /K [7 0 R 7 0 R] >>", "<< /Type /StructElem /S /P /P 6 0 R >>"], "/StructTreeRoot 5 0 R"),
  "structure whose types stand for each other": pdfOf(draw, "", ["<< /Type /StructTreeRoot /K 6 0 R /RoleMap << /A /B /B /A >> >>", "<< /Type /StructElem /S /A /P 5 0 R >>"], "/StructTreeRoot 5 0 R"),
  "bookmarks that lead back": pdfOf(draw, "", ["<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>", "<< /Title (A) /Parent 5 0 R /Next 6 0 R /Dest [3 0 R /Fit] >>"], "/Outlines 5 0 R"),
  "form with a field that is below itself": pdfOf(draw, "", ["<< /T (a) /FT /Tx /Kids [5 0 R] >>"], "/AcroForm << /Fields [5 0 R] >>"),
  "spot colour whose definitions are stored in different parts": pdfOf(`/A cs 0 scn ${draw} /B cs 0 scn ${draw}`, `/ColorSpace << /A [/Separation /X /DeviceRGB ${FUNCTION}] /B [/Separation /X /DeviceRGB ${FUNCTION.replace("[0 1]", "5 0 R")}] >>`, ["[0 1]"]),
  "composite font with two widths for a character": composite({ widths: "/W [30 40 632 36 [600]]" }),
  "composite font with two widths for a character, the right one last": composite({ widths: "/W [30 40 600 36 [632]]" }),
  "composite font with the same width twice": composite({ widths: "/W [30 40 632 36 [632]]" }),
  "composite font with widths from the last to the first": composite({ widths: "/DW 632 /W [40 30 600]" }),
  "character map with two characters for a code": changed(composite({ encoding: "8 0 R" }), "endcidrange", "endcidrange 1 begincidchar <0024> 37 endcidchar"),
  "character map with the same character twice": changed(composite({ encoding: "8 0 R" }), "endcidrange", "endcidrange 1 begincidchar <0024> 36 endcidchar"),
  "small Type 1 font": small(type1()),
  "Type 1 font with a comment that is damaged": small(type1({ header: (s) => s.replace("8 dict", "See the license\n8 dict") })),
  "Type 1 font with an array that stays open": small(type1({ header: (s) => s.replace("currentdict", "false {[} if currentdict") })),
  "Type 1 font without a matrix": small(type1({ header: (s) => s.replace("/FontMatrix", "/FontMatriy") })),
  "Type 1 font with something between its glyphs": small(type1({ inner: (s) => s.replace("ND\n/A", "ND >\n/A") })),
  "Type 1 font with a wrong length of a glyph": small(type1({ inner: (s) => s.replace("/.notdef 9", "/.notdef 7") })),
  "Type 1 font without an end": small(type1({ inner: (s) => s.replace("closefile", "") })),
  "small CFF font": small(cff()),
  "CFF font with parts that overlap": small(cff({ strings: ["Small", "B"], glyphs: ([a, , c]) => [a!, c! + 1, c!] })),
  "CFF font with a name that is missing": small(cff({ top: "\xf8\x1c\x00" })),
  "CFF font with a name of its own": small(cff({ top: "\xf8\x1b\x00" })),
  "CFF font with an entry without a value": small(cff({ top: "\x01" })),
  "CFF font with an entry without a value for its glyphs": small(cff({ inner: "\x0a" })),
  "CFF font with a number that is none": small(cff({ inner: "\x1e\xee\xff\x0a" })),
  "CFF font with a byte without a meaning": small(cff({ inner: "\x1b\x0a" })),
  "CFF font with an entry twice": small(cff({ top: "\x8b\x01\x8b\x01" })),
  "CFF font with a value without an entry": small(cff({ inner: "\x8b" })),
  "CFF font with an unknown list of characters": small(cff({ charset: "\xff\0\x22\0\0" })),
  "CFF font with an unknown encoding": small(cff({ top: "\x8a\x10" })),
  "TrueType font with a table outside the file": damaged("OS/2", (v, _, entry) => v.setUint32(entry + 8, 0x7fffffff)),
  "TrueType font with a table twice": damaged("OS/2", (v, _, entry) => v.setUint32(entry, 0x676c7966)),
  "TrueType font with a damaged character map": damaged("cmap", (v, table) => v.setUint16(table + v.getUint32(table + 8) + 2, 0xffff)),
  "TrueType font without widths": damaged("hhea", (v, table) => v.setUint16(table + 34, 0)),
  "TrueType font without a size": damaged("head", (v, table) => v.setUint16(table + 18, 0)),
  "layers without a name": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>"], "/OCProperties << /OCGs [5 0 R] /D << /Order [] /AS [] >> /Configs [<< /Name () >>] >>"),
  "names of the structure": pdfOf("", "", ["<< /Type /StructElem /S /\xff /P 6 0 R >>", "<< /Type /StructTreeRoot /K 5 0 R /RoleMap << /\xff /P /A /\xfe >> >>"], "/StructTreeRoot 6 0 R"),
  "scripts": pdfOf("", "", [], "/Names << /JavaScript << /Names [(a) << /S /JavaScript /JS (a) >>] >> /AlternatePresentations << >> >> /AA << >> /Requirements [] /NeedsRendering false /Extensions << >> /Version /2.0"),
  "presentation": pdfOf("", "", [], "", "/PresSteps << >> /AA << /O << /S /JavaScript /JS (a) >> >>"),
  "action of an outline": pdfOf("", "", ["<< /First 6 0 R >>", "<< /Title (a) /Parent 5 0 R /A << /S /Launch /F (a.exe) >> >>"], "/Outlines 5 0 R"),
  "action of a link": annotation("/Subtype /Link /Rect [0 0 10 10] /A << /S /JavaScript /JS (a) >> /PA << /S /Launch >>"),
  "action of a field": pdfOf("", "", ["<< /Type /Annot /Subtype /Widget /FT /Tx /T (A) /Rect [0 0 10 10] /F 4 /A << /S /URI /URI (a) >> /AA << >> /AP << /N 6 0 R >> >>", form("")], "/AcroForm << /Fields [5 0 R] >>", "/Annots [5 0 R]"),
  "attached file without details": pdfOf("", "", ["<< /EF << /F 6 0 R >> /F (a.txt) >>", stream("", "x")], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "font that is an attached file, too": changed(simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`), "/Type /Catalog", "/Type /Catalog /Names << /EmbeddedFiles << /Names [(a) << /Type /Filespec /F (a.txt) /EF << /F 7 0 R >> >>] >> >>"),
  "font file of an unknown type": changed(simple(`/Type /Font /BaseFont /AAAAAA+Noto ${WIDTHS} ${ENCODING}`), "/Filter [/ASCIIHexDecode", "/Subtype /Foo /Filter [/ASCIIHexDecode"),
  "attached file with a wrong type": pdfOf("", "", ["<< /Type /Filespec /EF << /F 6 0 R >> /F (a.txt) >>", stream("/Subtype /foo", "x")], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "attached file of a note": annotation("/Subtype /FileAttachment /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >> /FS << /Type /Filespec /F (a.txt) /EF << /F 7 0 R >> >>", [stream("", "x")]),
  "content and annotations that are missing": pdfOf(draw, "/XObject << /X 5 0 R /Y 6 0 R /Z 7 0 R >>", [], "/Outlines 9 0 R", `/Annots [${MISSING}]`, `[4 0 R ${MISSING}]`),
  "attached file that is missing": pdfOf("", "", ["<< /Type /Filespec /F (a.txt) /EF << /F 99 0 R >> >>"], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "file outside the PDF whose type stands elsewhere": annotation("/Subtype /Link /Rect [0 0 10 10] /F 4 /A << /S /GoToR /F << /Type 7 0 R /F (a.pdf) >> /D [0 /Fit] >>", ["/Filespec"]),
  "file outside the PDF": annotation("/Subtype /Link /Rect [0 0 10 10] /F 4 /A << /S /GoToR /F << /Type /Filespec /F (a.pdf) /UF (a.pdf) >> /D [0 /Fit] >>"),
}
