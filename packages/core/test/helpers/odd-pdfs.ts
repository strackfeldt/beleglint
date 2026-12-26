// PDFs that are small but ask for much memory or time: known ones, and random ones from the same parts.
import { deflateSync } from "node:zlib"
import { seeded } from "./invoices.ts"

type Part = string | Uint8Array
const bytesOf = (part: Part) => (typeof part === "string" ? Buffer.from(part, "latin1") : part)

/** Objects 1, 2, 3 … and an end that may depend on where they are. */
const file = (objects: ReadonlyArray<ReadonlyArray<Part>>, end: string | ((offsets: ReadonlyArray<number>) => string) = "") => {
  const chunks: Uint8Array[] = []
  let at = 0
  const push = (part: Part) => {
    const bytes = bytesOf(part)
    chunks.push(bytes)
    at += bytes.length
  }
  push("%PDF-1.7\n")
  const offsets = objects.map((parts, i) => {
    const offset = at
    ;[`${i + 1} 0 obj\n`, ...parts, "\nendobj\n"].forEach(push)
    return offset
  })
  push(typeof end === "string" ? end : end([...offsets, at]))
  return Buffer.concat(chunks)
}
const stream = (entries: string, data: Part, length = String(bytesOf(data).length)): Part[] => [`<< ${entries} /Length ${length} >>\nstream\n`, data, "\nendstream"]
const packed = (entries: string, data: Part) => stream(`/Filter /FlateDecode ${entries}`, deflateSync(bytesOf(data)))
const CATALOG = ["<< /Type /Catalog >>"]
const MB = 1024 * 1024

/** Object streams that unpack to almost 200 MB of nothing, which allows more work. */
const BLANK = 99 * MB
const blankStream = () => packed("/Type /ObjStm /N 0 /First 0", Buffer.alloc(BLANK, " "))

/** An object stream whose members all start at the same place. */
const members = (count: number, body: Part, padded = false) => {
  const table = Array.from({ length: count }, (_, i) => `${i + 10} 0 `).join("")
  const data = Buffer.concat([Buffer.from(table), bytesOf(body)])
  const blanks = Buffer.alloc(padded ? BLANK - data.length : 0, " ")
  return file([CATALOG, packed(`/Type /ObjStm /N ${count} /First ${table.length}`, Buffer.concat([data, blanks])), ...(padded ? [blankStream()] : [])])
}
/** Texts that stay in memory, as files refer to them, and an object of many more texts that is read again and again. */
const keptTexts = (files: number, passing: number) => {
  let [head, body] = ["", ""]
  const add = (n: number, value: string) => {
    head += `${n} ${body.length} `
    body += `${value} `
  }
  for (let i = 0; i < files; i++) {
    add(1000 + 2 * i, `<< /EF ${1001 + 2 * i} 0 R >>`)
    add(1001 + 2 * i, `[${"(a)".repeat(4200)}]`)
  }
  const at = body.length
  for (let i = 0; i < 100; i++) head += `${5000 + i} ${at} `
  body += `[${`(${"a".repeat(65)})`.repeat(passing)}]`
  return file([CATALOG, packed(`/Type /ObjStm /N ${2 * files + 100} /First ${head.length}`, head + body), blankStream()])
}
const xrefStream = (entries: string, data: Part) => file([CATALOG, packed(`/Type /XRef /Root 1 0 R ${entries}`, data)], (o) => `startxref\n${o[1]}\n%%EOF\n`)
const table = (rows: string, offset: number) => `xref\n${rows}trailer\n<< /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`
const filespec = (name: string, content: string) => [`<< /Type /Filespec /F ${name} /EF << /F ${content} >> >>`]

/** Numbers that V8 looks for in the same place of a Map with this many places: its hash of a small number is no secret. */
const colliding = (count: number, places: number) => {
  const out: number[] = []
  for (let n = 1; out.length < count && n < 99_999_999; n++) {
    let h = (~n + (n << 15)) | 0
    h ^= h >>> 12
    h = (h + (h << 2)) | 0
    h ^= h >>> 4
    h = Math.imul(h, 2057)
    h ^= h >>> 16
    if (((h & 0x3fffffff) & (places - 1)) === 0) out.push(n)
  }
  return out
}

/** Raw deflate data that unpacks to itself, so filters can repeat without end. The idea is from Russ Cox, "Zip Files All The Way Down". */
const quine = Buffer.from("001400ebff001400ebff001400ebff001400ebff001400ebff000000ffff000000ffff001400ebff001400ebff000000ffff000000ffff001400ebff428821c400001400ebff428821c400001400ebff428821c400001400ebff428821c400001400ebff000000ffff000000ffff428821c400010000ffff000000ffff000000ffff428821c400010000ffff", "hex")

/** Streams that do not say where they end, each with an entry in the table. */
const endless = (count: number, end: string) => {
  let text = "%PDF-1.7\n"
  let rows = ""
  for (let i = 1; i <= count; i++) {
    rows += `${String(text.length).padStart(10, "0")} 00000 n \n`
    text += `${i} 0 obj<</Type /A>>stream\n${"a".repeat(40)}\n`
  }
  text += `${end}\n`
  return Buffer.from(`${text}${table(`1 ${count}\n${rows}`, text.length)}`, "latin1")
}

const invoiceOf = (xml: string) => file([CATALOG, filespec("(factur-x.xml)", "3 0 R"), packed("/Type /EmbeddedFile", xml)])

/** A page that shows something in a font that is not embedded. Object 6 is the metadata. */
const withPage = (content: string, trailer = "", ...more: ReadonlyArray<ReadonlyArray<Part>>) =>
  file(
    [
      ["<< /Type /Catalog /Pages 2 0 R /Metadata 6 0 R >>"],
      ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
      ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 99 99] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>"],
      packed("", `BT /F 9 Tf ${content} ET`),
      ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
      ...more,
    ],
    `trailer\n<< /Root 1 0 R ${trailer} >>`,
  )

export const known: Readonly<Record<string, () => Uint8Array>> = {
  "a long name, many times": () => members(5000, `/${"a".repeat(MB)}`),
  "a very long name, many times": () => members(500, `/${"a".repeat(10 * MB)}`),
  "a long keyword, many times": () => members(5000, "a".repeat(MB)),
  "a name as long as allowed, many times": () => members(200_000, `/${"a".repeat(99_000)}`),
  "a long number": () => members(1, `${"1".repeat(300_000)}x`),
  "a number as long as allowed, many times": () => members(100_000, `${"1".repeat(99_000)}x`),
  "many short texts": () => members(1, `[${"()".repeat(5_900_000)}]`),
  "short texts, many times": () => members(20_000, `[${"()".repeat(100_000)}]`),
  "many nested lists": () => members(1, `[${"[[[[[[[0]]]]]]]".repeat(700_000)}]`),
  "dictionaries with long names": () => members(1, `<<${Array.from({ length: 6000 }, (_, i) => `/${String(i).padStart(16_400, "a")} 0`).join("")}>>`),
  "dictionaries with names as long as allowed": () => members(1, `<<${Array.from({ length: 25_000 }, (_, i) => `/${String(i).padStart(4000, "a")} 0`).join("")}>>`),
  "dictionaries with numbers as names": () => members(1, `<<${Array.from({ length: 200_000 }, (_, i) => `/${1 + i * 65_536} 0`).join("")}>>`),
  "numbers of objects that a Map puts in one place": () => {
    const numbers = colliding(16_384, 4096)
    const head = numbers.map((n) => `${n} 0 `).join("")
    return file([CATALOG, packed(`/Type /ObjStm /N ${numbers.length} /First ${head.length}`, `${head}0`)])
  },
  "names of codes, many times": () => members(200_000, `[${"/#61#61".repeat(100_000)}]`, true),
  "long names of codes, many times": () => members(1000, `[${`/${"#61".repeat(1300)} `.repeat(20_000)}]`),
  "numbers, many times": () => members(200_000, `[${"1 1 1 ".repeat(50_000)}]`, true),
  "dictionaries with numbers as names, many times": () => members(200_000, `<<${Array.from({ length: 65_536 }, (_, i) => `/${1 + i * 65_536} 0`).join("")}>>`, true),
  "lists that are nested too deeply, many times": () => members(200_000, "[".repeat(600), true),
  "many texts at the same time": () => keptTexts(110, 160_000),
  "digits instead of objects": () => file([CATALOG, ["1".repeat(MB)]]),
  "numbers and spaces instead of objects": () => file([CATALOG, [`1${" ".repeat(1000)}`.repeat(1000)], ["1 ".repeat(MB)]]),
  "widths that cancel each other out": () => xrefStream("/Size 9 /W [1000000000000 -1000000000000 0]", "a".repeat(100)),
  "widths that are not whole": () => xrefStream("/Size 1000000000000 /W [0.5 0.5 0]", "a".repeat(100)),
  "a very wide entry": () => xrefStream("/Size 9 /W [1 100000000 1]", "a".repeat(100)),
  "extreme entries": () => xrefStream("/Index [-5 1000000000000 1e300 5] /Size 9 /W [1 2 1]", "a".repeat(100_000)),
  "blanks, many times": () => members(20_000, `${" ".repeat(10 * MB)}1`),
  "a comment, many times": () => members(20_000, `%${"a".repeat(10 * MB)}\n1`),
  "a text, many times": () => members(20_000, `(${"a".repeat(10 * MB)})`),
  "hexadecimal digits, many times": () => members(20_000, `<${" ".repeat(10 * MB)}`),
  "comments that never end": () => file([CATALOG, ["1 0 obj%".repeat(MB / 8)]]),
  "texts that never end": () => file([CATALOG, ["1 0 obj(".repeat(MB / 8)]]),
  "one object with many entries": () => file([CATALOG, [`%${"a".repeat(MB)}`]], (o) => table(`0 200000\n${`${String(o[1]).padStart(10, "0")} 00000 n \n`.repeat(200_000)}`, o[2]!)),
  "streams that never end": () => endless(20_000, ""),
  "streams with line breaks at the end": () => endless(5000, `${"\n".repeat(MB)}endstream`),
  "a shared list of filters": () => {
    const streams = Array.from({ length: 3000 }, (_, i) => [filespec("(a.xml)", `${2 * i + 5} 0 R`), stream("/Filter 10000 0 R", "a")])
    const list = `[${"/A".repeat(4_000_000)}]`
    return file([CATALOG, packed("/Type /ObjStm /N 1 /First 8", `10000 0 ${list}`), ["null"], ...streams.flat()])
  },
  "filters that leave the data as it is": () => file([CATALOG, filespec("(a.xml)", "3 0 R"), stream(`/Filter [${"/FlateDecode ".repeat(900_000)}]`, quine)]),
  "files that share one long name": () => file([CATALOG, packed("/Type /ObjStm /N 1 /First 7", `9999 0 (${"a".repeat(MB)})`), ...Array.from({ length: 3000 }, (_, i) => [filespec("9999 0 R", `${2 * i + 4} 0 R`), stream("", "a")]).flat()]),
  "large objects, one after the other": () => members(100, `[${"<<>>".repeat(900_000)}]`),
  "very many files": () => file([CATALOG, ...Array.from({ length: 20_000 }, (_, i) => [filespec(`(${"a".repeat(200)}${i})`, `${2 * i + 3} 0 R`), stream("", "a")]).flat()]),
  "very many streams that are cut off": () => file([CATALOG, ...Array.from({ length: 15_000 }, () => stream("/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode", deflateSync(Buffer.from("5 0 null")).subarray(0, -6)))]),
  "very many objects": () => file([CATALOG, ["1 0 obj ".repeat(5 * MB)]]),
  "many tables that name one stream": () => {
    const empty = Buffer.alloc(5 * 200_000 + 11) // blocks that are stored and empty
    for (let i = 2; i + 5 <= empty.length - 9; i += 5) empty.set([0, 0, 0, 0xff, 0xff], i)
    empty.set([0x78, 0x9c])
    empty.set([1, 0, 0, 0xff, 0xff, 0, 0, 0, 1], empty.length - 9) // the last block and the checksum
    return file([CATALOG, stream("/Type /XRef /W [1 1 1] /Size 1 /Root 1 0 R /Filter /FlateDecode", empty)], (o) => {
      let text = ""
      let prev = ""
      for (let i = 0; i < 5000; i++) {
        const at = o[2]! + text.length
        text += `xref\ntrailer\n<< /XRefStm ${o[1]} ${prev} >>\n`
        prev = `/Prev ${at}`
        if (i === 4999) text += `startxref\n${at}\n%%EOF\n`
      }
      return text
    })
  },
  "one file with very many names": () => file([CATALOG, stream("", "a"), ...Array.from({ length: 20_000 }, (_, i) => filespec(`(${i})`, "2 0 R"))]),
  "one file that is described very often": () => file([CATALOG, stream("", "a"), packed("/Type /ObjStm /N 1 /First 7", `999999 0 (${"a".repeat(MB)})`), ...Array.from({ length: 200_000 }, () => filespec("999999 0 R", "2 0 R"))]),
  "a tree of files whose nodes contain each other": () => file([["<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles 2 0 R >> >>"], ...Array.from({ length: 1500 }, (_, i) => [`<< /AF 2 0 R /Names 2 0 R /Kids [${Array.from({ length: 1500 }, (_, k) => `${((i + k) % 1500) + 2} 0 R`).join(" ")}] >>`])], "trailer\n<< /Root 1 0 R >>"),
  "very many pages with one list of files": () => file([["<< /Type /Catalog /Pages 2 0 R >>"], ["<< /Kids 3 0 R >>"], [`[${Array.from({ length: 100_000 }, (_, i) => `${i + 5} 0 R`).join(" ")}]`], [`[${"9 0 R ".repeat(100_000)}]`], ...Array.from({ length: 100_000 }, () => ["<< /AF 4 0 R >>"])], "trailer\n<< /Root 1 0 R >>"),
  "very many files in one list": () => file([["<< /Type /Catalog /Pages 1 0 R /AF 2 0 R >>"], [`[${"<< /F (factur-x.xml) /EF << >> >>".repeat(300_000)}]`]], "trailer\n<< /Root 1 0 R >>"),
  "files with two large contents that end differently": () => file([[`<< /Type /Catalog /Pages 1 0 R /AF [${Array.from({ length: 900 }, (_, i) => `<< /F (${i}.xml) /EF << /F 2 0 R /UF 3 0 R >> >>`).join(" ")}] >>`], packed("", `${" ".repeat(90 * MB)}a`), packed("", `${" ".repeat(90 * MB)}b`)], "trailer\n<< /Root 1 0 R >>"),
  "trailers with a text that never ends": () => file([CATALOG, filespec("(a.xml)", "3 0 R"), stream("", "a")], "trailer(".repeat(MB)),
  "trailers that are none": () => file([CATALOG, filespec("(a.xml)", "3 0 R"), stream("", "a")], "trailer".repeat(5 * MB)),
  "a title of zeros": () => withPage("", "/Info 6 0 R", ["<< /Title 9 0 R >>"], packed("/Type /ObjStm /N 1 /First 4", `9 0 (${"\0".repeat(3 * MB)}a)`)),
  "metadata of packets that never end": () => withPage("", "", packed("/Type /Metadata /Subtype /XML", `<a>${"<?xpacket ".repeat(190_000)}</a>`)),
  "lists that contain each other": () => file([["<< /Type /Catalog /Pages 1 0 R /A 4 0 R >>"], filespec("(a.xml)", "3 0 R"), stream("", "a"), ...Array.from({ length: 1000 }, (_, i) => [`[${Array.from({ length: 1000 }, (_, k) => `${((i + k) % 1000) + 4} 0 R`).join(" ")}]`])], "trailer\n<< /Root 1 0 R >>"),
  "an invoice that begins late": () => invoiceOf("<!-- -->".repeat(10 * MB)),
  "an invoice with a DOCTYPE that never ends": () => invoiceOf(`<!DOCTYPE a [${"<!---->'".repeat(10 * MB)}`),
  "an invoice with very many attributes": () => invoiceOf(`<a ${"b='' ".repeat(15 * MB)}`),
  "an invoice with a very long tag": () => invoiceOf(`<${"a".repeat(90 * MB)}`),
  "an invoice of blanks": () => invoiceOf(`<a${" ".repeat(90 * MB)}`),
}

/** A random file. The same seed gives the same one. With `pages`, it also has pages that show something. */
export const oddPdf = (seed: number, pages = false): Uint8Array => {
  const r = seeded(seed)
  const pick = <T>(...options: ReadonlyArray<T>): T => options[Math.floor(r() * options.length)]!
  /** Mostly small, sometimes up to `most`. */
  const size = (most: number) => Math.floor(Math.exp(r() * Math.log(most)))
  /** Repeats a text, up to 5 MB in total. */
  const times = (text: string, count: number) => text.repeat(Math.min(count, Math.ceil((5 * MB) / Math.max(text.length, 1))))
  const number = () => pick("0", "1", "-1", "0.5", String(size(1e6)), "4294967296", "9007199254740993", "1e9", "-9999999999999", "9".repeat(size(5000)), "1".repeat(size(50_000)), ".", "+.5", "--1")
  const word = () => pick("a", "#41", "é", "obj", "endobj", "stream", "endstream", "trailer", "xref", "R").repeat(size(200_000))
  const ref = () => `${pick(1, 2, 3, 4, 5, 10, 11, size(50))} 0 R`
  const key = () => pick("Type", "F", "UF", "EF", "Filter", "DecodeParms", "Length", "N", "First", "W", "Index", "Size", "Prev", "XRefStm", "Predictor", "Columns", "Colors", "AFRelationship")
  const value = (depth = 0): string => {
    const inner = () => (depth > 3 ? "null" : value(depth + 1))
    switch (Math.floor(r() * 13)) {
      case 0:
      case 1: return number()
      case 2: return `/${word()}`
      case 3: return ref()
      case 4: return `[${times(`${pick("()", "<>", "[0]", "[[[[0]]]]", "<<>>", "/a", inner(), inner(), inner())} `, size(depth ? 20 : 3_000_000))}${pick("]", "]", "")}`
      case 5: return r() < 0.2 ? `<<${Array.from({ length: size(5000) }, (_, i) => `/${pick("a", "1", "é").repeat(pick(0, size(20_000)))}${i} 0`).join("")}>>` : `<<${Array.from({ length: size(8) }, () => `/${key()} ${inner()}`).join(" ")}${pick(">>", ">>", ">", "")}`
      case 6: return `(${pick("a", "\\(", "\\101", "((", "\\").repeat(size(300_000))}${pick(")", ")", "")}`
      case 7: return `<${pick("41", "4 ", "zz", "FEFF").repeat(size(300_000))}${pick(">", ">", "")}`
      case 8: return `${pick(" ", "\n", "%\n", "\0", "% a").repeat(size(2_000_000))}${inner()}`
      case 9: return `%${"a".repeat(size(2_000_000))}\n${inner()}`
      case 10: return pick("[", "<<", "<</A", "(").repeat(size(100_000))
      case 11: return word()
      default: return pick("true", "null", "", ">>", "]", ")", "}", "stream\n", "endobj")
    }
  }
  /** What pages show, and what that refers to. */
  const drawing = () => times(pick("BT /F 9 Tf (ab) Tj ET ", "/F 9 Tf <4142> Tj ", "/X Do ", "/Y Do ", "/C cs /P scn ", "/G gs ", "/S sh ", "q ", "Q ", "1 0 0 rg ", "BI /W 1 /H 1 /BPC 8 /CS /C ID x EI ", "/A /B BDC ", `${value()} Tj `), size(100_000))
  const resources = () => `/Resources << /Font << /F ${ref()} >> /XObject << /X ${ref()} /Y ${ref()} >> /ColorSpace << /C ${ref()} >> /Pattern << /P ${ref()} >> /ExtGState << /G ${ref()} >> /Shading << /S ${ref()} >> /Properties << /B ${ref()} >> >>`
  const shown = (): Part[] =>
    pick(
      () => anyStream(`/Type /XObject /Subtype /Form /BBox [0 0 1 1] ${resources()}`, drawing()),
      () => anyStream(`/Type /XObject /Subtype /Image /Width ${number()} /Height ${number()} /BitsPerComponent 8 /ColorSpace ${ref()} /SMask ${ref()}`),
      () => anyStream(`/PatternType 1 ${resources()}`, drawing()),
      () => anyStream(`/N ${pick("1", "3", "4", number())} /Alternate ${ref()} /FunctionType ${pick("0", "4")} /Length1 ${number()}`),
      () => [`<< /Type /Font /Subtype /${pick("Type1", "TrueType", "Type0", "Type3")} /BaseFont /A /FirstChar 0 /LastChar ${number()} /Widths ${pick(ref(), "[500]", value())} /Encoding ${pick("/WinAnsiEncoding", "/Identity-H", ref())} /ToUnicode ${ref()} /FontDescriptor ${ref()} /DescendantFonts [${ref()}] /CharProcs << /a ${ref()} >> /FontMatrix [1 0 0 1 0 0] ${resources()} >>`],
      () => [`<< /Type /FontDescriptor /FontFile${pick("", "2", "3")} ${ref()} /CIDSet ${ref()} /Flags 4 >>`],
      () => [`[${pick("/ICCBased", "/Indexed", "/Separation /A", "/DeviceN [/A /B]", "/Pattern")} ${ref()} ${ref()} ${ref()}]`],
      () => [`<< /Type /ExtGState /SMask << /G ${ref()} /TR ${ref()} >> /Font [${ref()} 1] /HT ${ref()} /BM /Normal >>`],
      () => [`<< /Annots ${ref()} /Kids [${times(`${ref()} `, size(10_000))}] /Parent ${ref()} /Subtype /Link /AP << /N ${ref()} >> /A ${ref()} /Next ${ref()} >>`],
    )()
  const filter = () => pick("/FlateDecode", "/Fl", "/ASCIIHexDecode", "/ASCII85Decode", "/A85", "/LZWDecode", ref())
  const content = (): Uint8Array => bytesOf(pick(() => value(), () => pick("\0", "a", "z", "0 ", "<a>", "~", "\u0001\u0000\u0009\u0000").repeat(size(20 * MB)), () => `<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">${value()}`)())
  const anyStream = (entries: string, text?: Part): Part[] => {
    let data = text === undefined ? content() : bytesOf(text)
    let filters = ""
    for (let i = pick(0, 1, 1, 1, 2, 3); i > 0; i--) {
      data = deflateSync(data)
      filters = `/FlateDecode ${filters}`
    }
    if (r() < 0.2) filters += filter().concat(" ").repeat(size(1000))
    if (r() < 0.1) data = data.subarray(0, size(data.length + 1))
    const parms = r() < 0.2 ? `/DecodeParms << /Predictor ${pick("2", "12", number())} /Columns ${number()} /Colors ${number()} >>` : ""
    return [...stream(`${entries} /Filter [${filters}] ${parms}`, data, pick(String(data.length), String(data.length), number(), ref())).slice(0, r() < 0.1 ? 2 : 3)]
  }
  /** Objects that are read many times, and room for the work that they make. */
  const padded = r() < 0.1
  const objectStream = () => {
    const count = size(30_000)
    const [body, step] = [value(), pick(0, 0, 1, 7)]
    const head = Array.from({ length: count }, (_, i) => `${(i % (padded ? count : 5000)) + 3} ${i * step} `).join("")
    return packed(`/Type /ObjStm /N ${pick(String(count), number())} /First ${pick(String(head.length), String(head.length), number())}`, padded ? (head + body).padEnd(BLANK) : head + body)
  }
  const object = (): Part[] => (pages && r() < 0.7 ? shown() : pick(() => [value()], () => anyStream(""), () => anyStream("/Type /EmbeddedFile"), objectStream, () => filespec(pick("(factur-x.xml)", "(a.xml)", ref(), value()), ref()), () => [`${pick("1 0 obj ", "2 0 obj<<>>stream\n", "3 0 obj(", "4 0 obj%", "endstream ", "obj ", "1 ").repeat(size(100_000))}`])())
  const objects: Part[][] = [pick(CATALOG, [`<< /Type /Catalog /Pages 1 0 R /${pick("A", "AF")} [${ref()} ${ref()} ${ref()}] ${pick("", `/Names << /EmbeddedFiles ${ref()} >>`)} >>`]), ...(padded ? [objectStream(), blankStream()] : Array.from({ length: 1 + size(12) }, object))]
  if (pages) {
    objects[0] = [`<< /Type /Catalog /Pages 2 0 R /AcroForm ${ref()} /Names ${ref()} /Outlines ${ref()} /OCProperties ${ref()} /StructTreeRoot ${ref()} >>`]
    objects.splice(1, 0, [`<< /Type /Pages /Kids [${times("3 0 R ", size(5000))}] /Count 1 >>`], [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] /Contents [${times("4 0 R ", size(5000))}] /Annots [${ref()}] ${resources()} >>`], anyStream("", drawing()))
  }
  if (r() < 0.3) for (let i = size(2000); i > 0; i--) objects.push(filespec(ref(), ref()))
  const widths = `[${pick("1 2 1", "1 2 1", "0 0 0", "1 8 8", `${number()} ${number()} ${number()}`)}]`
  if (r() < 0.4) objects.push(packed(`/Type /XRef /Root 1 0 R /Size ${pick("9", "1000000", number())} /W ${widths} ${pick("", `/Index [${times(`${number()} ${number()} `, size(1000))}]`)} /Prev ${number()}`, Buffer.alloc(size(5 * MB), r() < 0.5 ? 1 : 0)))
  return file(objects, (o) => {
    const rows = o.slice(0, -1).map((at) => `${String(at).padStart(10, "0")} 00000 n \n`)
    const start = pick(o.at(-1), o.at(-2), Math.floor(r() * o.at(-1)!))
    return pick("", `xref\n0 ${pick(String(rows.length + 1), number())}\n0000000000 65535 f \n${times(rows.join(""), size(500))}trailer\n<< /Root 1 0 R /Prev ${pick(String(start), number())} /XRefStm ${pick(String(o.at(-2)), number())} >>\nstartxref\n${start}\n%%EOF\n`, `startxref\n${o.at(-2)}\n`, times(pick("trailer\n<< /Root 1 0 R >>\n", `trailer ${value()} `), size(1000)))
  })
}
