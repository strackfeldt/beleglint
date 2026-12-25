// Small PDFs that each break one rule of PDF/A-3, or come close to it. For every one of them holds:
// either beleglint sees a problem, or veraPDF accepts the result (test/pdf-verapdf.test.ts).
import { REGULAR } from "../../src/pdf/noto-sans.ts"

/** A PDF with one page and any objects; object 4 is the content of the page. `page` adds entries to the page. */
export const pdfOf = (content: string, resources = "", more: ReadonlyArray<string> = [], catalog = "", page = "") => {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << ${resources} >> ${page} >>`,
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

const profile = (kind: string, version: number, parts: number) => stream(`/N ${parts}`, `\0\0\0\x84\0\0\0\0${String.fromCharCode(version)}\0\0\0${kind}${kind.startsWith("scnr") ? "XYZ " : "XYZ "}${"\0".repeat(12)}acsp${"\0".repeat(92)}`)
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

export const CASES: Readonly<Record<string, Uint8Array>> = {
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

  // The document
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
  "layers without a name": pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>"], "/OCProperties << /OCGs [5 0 R] /D << /Order [] /AS [] >> /Configs [<< /Name () >>] >>"),
  "names of the structure": pdfOf("", "", ["<< /Type /StructElem /S /\xff /P 6 0 R >>", "<< /Type /StructTreeRoot /K 5 0 R /RoleMap << /\xff /P /A /\xfe >> >>"], "/StructTreeRoot 6 0 R"),
  "scripts": pdfOf("", "", [], "/Names << /JavaScript << /Names [(a) << /S /JavaScript /JS (a) >>] >> /AlternatePresentations << >> >> /AA << >> /Requirements [] /NeedsRendering false /Extensions << >> /Version /2.0"),
  "presentation": pdfOf("", "", [], "", "/PresSteps << >> /AA << /O << /S /JavaScript /JS (a) >> >>"),
  "action of an outline": pdfOf("", "", ["<< /First 6 0 R >>", "<< /Title (a) /Parent 5 0 R /A << /S /Launch /F (a.exe) >> >>"], "/Outlines 5 0 R"),
  "action of a link": annotation("/Subtype /Link /Rect [0 0 10 10] /A << /S /JavaScript /JS (a) >> /PA << /S /Launch >>"),
  "action of a field": pdfOf("", "", ["<< /Type /Annot /Subtype /Widget /FT /Tx /T (A) /Rect [0 0 10 10] /F 4 /A << /S /URI /URI (a) >> /AA << >> /AP << /N 6 0 R >> >>", form("")], "/AcroForm << /Fields [5 0 R] >>", "/Annots [5 0 R]"),
  "attached file without details": pdfOf("", "", ["<< /EF << /F 6 0 R >> /F (a.txt) >>", stream("", "x")], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "attached file with a wrong type": pdfOf("", "", ["<< /Type /Filespec /EF << /F 6 0 R >> /F (a.txt) >>", stream("/Subtype /foo", "x")], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "attached file of a note": annotation("/Subtype /FileAttachment /Rect [0 0 10 10] /F 4 /AP << /N 6 0 R >> /FS << /Type /Filespec /F (a.txt) /EF << /F 7 0 R >> >>", [stream("", "x")]),
  "attached file that is missing": pdfOf("", "", ["<< /Type /Filespec /F (a.txt) /EF << /F 99 0 R >> >>"], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >>"),
  "file outside the PDF": annotation("/Subtype /Link /Rect [0 0 10 10] /F 4 /A << /S /GoToR /F << /Type /Filespec /F (a.pdf) /UF (a.pdf) >> /D [0 /Fit] >>"),
}
