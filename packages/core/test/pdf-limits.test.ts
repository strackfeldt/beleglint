// PDFs that are small but describe very much. Each is read in a process of its own, whose memory is measured.
import { execFile } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { deflateRawSync, deflateSync } from "node:zlib"
import { afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { extractInvoiceFromPdf, listAttachments } from "../src/pdf/extract.ts"
import { readCMap, readType1 } from "../src/pdf/font-programs.ts"
import { type1 } from "./helpers/fonts.ts"
import { Budget, MAX_WORK, PdfLimitError } from "../src/pdf/limits.ts"
import { makePdf } from "./helpers/pdf.ts"

const MB = 1024 * 1024
const dir = mkdtempSync(join(tmpdir(), "beleglint-limits-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

type Part = string | Uint8Array
const pdf = (objects: ReadonlyArray<ReadonlyArray<Part>>, end: string | ((offsets: number[]) => string) = "trailer\n<< /Root 1 0 R >>\n%%EOF\n") => {
  const chunks: Uint8Array[] = []
  let at = 0
  const push = (part: Part) => {
    const bytes = typeof part === "string" ? Buffer.from(part, "latin1") : part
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
const stream = (entries: string, data: Uint8Array): Part[] => [`<< ${entries} /Length ${data.length} >>\nstream\n`, data, "\nendstream"]
const attached = (entries: string, data: Uint8Array, copies = 1) => {
  const files = Array.from({ length: copies }, (_, i) => [[`<< /Type /Filespec /F (${i}.xml) /EF << /F ${2 * i + 3} 0 R >> >>`], stream(entries, data)])
  return pdf([["<< /Type /Catalog >>"], ...files.flat()])
}
const xrefStream = (entries: string, data: Uint8Array) => pdf([["<< /Type /Catalog >>"], stream(`/Type /XRef /Root 1 0 R /Filter /FlateDecode ${entries}`, data)], (o) => `startxref\n${o[1]}\n%%EOF\n`)
const objectStream = (entries: string, data: Uint8Array) => pdf([["<< /Type /Catalog >>"], stream(`/Type /ObjStm /Filter /FlateDecode ${entries}`, data)])

const zeros = (mb: number) => deflateSync(Buffer.alloc(mb * MB))
const invoice = (body: string) => Buffer.from(`<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">${body}</rsm:CrossIndustryInvoice>`)

/** LZW data that stands for about 8 MB in each round. */
const lzw = (rounds: number) => {
  const out: number[] = []
  let [bits, held] = [0, 0]
  const put = (code: number, width: number) => {
    bits = (bits << width) | code
    for (held += width; held >= 8; held -= 8) out.push((bits >> (held - 8)) & 255)
    bits &= (1 << held) - 1
  }
  for (let r = 0; r < rounds; r++) {
    let width = 9
    put(0, width)
    for (let next = 258; next < 4094; next++) {
      put(next, width)
      if (next + 2 >= 1 << width && width < 12) width++
    }
    put(256, width)
  }
  return Uint8Array.from(out)
}
const page = (content: Uint8Array | string, resources = "", more: ReadonlyArray<ReadonlyArray<Part>> = [], catalog = "", contents = "4 0 R") =>
  pdf([[`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`], ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"], [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contents} /Resources << ${resources} >> >>`], stream("/Filter /FlateDecode", deflateSync(content)), ...more])
/** Objects from number 5 on; each of them names the next one `times` times. */
const tower = (height: number, object: (next: string) => string, end: string) => Array.from({ length: height }, (_, i) => [i === height - 1 ? end : object(`${i + 6} 0 R `)])

const read = async (bytes: Uint8Array, name: string, embed = false, timeout = 25_000) => {
  const file = join(dir, `${name.replace(/\W/g, "-")}.pdf`)
  writeFileSync(file, bytes)
  const code = `import { readFileSync } from "node:fs"
const file = readFileSync(process.argv[1])
${embed
  ? `import { embedInvoice } from ${JSON.stringify(new URL("../src/pdf.ts", import.meta.url).href)}
const xml = readFileSync(${JSON.stringify(fileURLToPath(new URL("fixtures/xrechnung.cii.xml", import.meta.url)))})
const error = await embedInvoice(file, xml, { allowNonConformant: true }).then((r) => "written: " + r.problems.map((p) => p.message).join(" "), (e) => e.name + " " + e.reason + ": " + e.message)`
  : `import { validate } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)}
const error = await validate(file).then(() => "none", (e) => e.name + ": " + e.message)`}
console.log(JSON.stringify({ error, mb: process.resourceUsage().maxRSS / 1024 }))`
  const { stdout } = await promisify(execFile)(process.execPath, ["--conditions=source", "--max-old-space-size=600", "--input-type=module", "-e", code, file], { timeout })
  return JSON.parse(stdout) as { error: string; mb: number }
}

describe("a small PDF cannot use up the memory", () => {
  const PART = "one of its parts unpacks to more than 100 MB"
  const TOTAL = "it unpacks to more than 200 MB"
  const OBJECTS = "it has too many objects"
  const WORK = "reading it takes too much work"
  it.concurrent.each<readonly [string, () => Uint8Array, string]>([
    ["a large part", () => attached("/Filter /FlateDecode", zeros(1000)), PART],
    ["a large part as raw deflate", () => attached("/Filter /FlateDecode", deflateRawSync(Buffer.alloc(300 * MB))), PART],
    ["a large part that is cut off", () => attached("/Filter /FlateDecode", zeros(300).subarray(0, -1000)), PART],
    ["parts that are large together", () => attached("/Filter /FlateDecode", zeros(60), 20), TOTAL],
    ["chained filters", () => attached("/Filter [/FlateDecode /FlateDecode]", deflateSync(zeros(300))), PART],
    ["filters whose steps are large together", () => attached("/Filter [/FlateDecode /ASCII85Decode]", deflateSync(Buffer.alloc(14 * MB, "z")), 3), TOTAL],
    ["ASCII85", () => attached("/Filter [/FlateDecode /ASCII85Decode]", deflateSync(Buffer.alloc(90 * MB, "z"))), PART],
    ["an object stream", () => objectStream("/N 1 /First 4", zeros(300)), PART],
    ["an object stream with many objects", () => objectStream("/N 1 /First 4", deflateSync(Buffer.from(`5 0 [${"<<>>".repeat(20_000_000)}]`))), OBJECTS],
    ["an object stream that repeats one object", () => objectStream("/N 100000 /First 1000000", deflateSync(Buffer.from(Array.from({ length: 100_000 }, (_, i) => `${i + 10} 0 `).join("").padEnd(1_000_000) + `[${"0 ".repeat(100_000)}]`))), WORK],
    ["an object stream with many short texts", () => objectStream("/N 1 /First 4", deflateSync(Buffer.from(`5 0 [${"()".repeat(5_900_000)}]`))), OBJECTS],
    ["an object stream with many short hexadecimal texts", () => objectStream("/N 1 /First 4", deflateSync(Buffer.from(`5 0 [${"<>".repeat(5_900_000)}]`))), OBJECTS],
    ["an object stream with nested lists", () => objectStream("/N 1 /First 4", deflateSync(Buffer.from(`5 0 [${"[[[[[[[0]]]]]]]".repeat(700_000)}]`))), OBJECTS],
    ["an object stream with a long text", () => objectStream("/N 1 /First 4", deflateSync(Buffer.from(`5 0 [${`(${"a".repeat(1_000_000)})`.repeat(50)}]`))), "none"],
    ["a cross-reference stream", () => xrefStream("/W [1 2 1] /Size 9", zeros(300)), PART],
    ["a cross-reference stream with many entries", () => xrefStream("/W [1 2 1] /Size 900000000", zeros(90)), OBJECTS],
    ["a cross-reference stream with empty entries", () => xrefStream("/W [0 0 0] /Size 900000000", zeros(1)), OBJECTS],
    ["a cross-reference table", () => pdf([["<< /Type /Catalog >>"]], (o) => `xref\n0 900000000000\ntrailer\n<< /Root 1 0 R >>\nstartxref\n${o[1]}\n%%EOF\n`), OBJECTS],
    ["a predictor with long rows", () => attached("/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 4000000000 >>", zeros(1)), "none"],
    ["a predictor without columns", () => attached("/Filter /FlateDecode /DecodeParms << /Predictor 2 /Columns 0 >>", zeros(1)), "none"],
    ["an invoice of many elements", () => attached("/Filter /FlateDecode", deflateSync(invoice("<a>1</a>".repeat(10_000_000)))), "it has more than 1,500,000 tags and attributes"],
  ])("%s", { timeout: 90_000 }, async (name, make, expected) => {
    const { error, mb } = await read(make(), name)
    if (expected === "none") expect(error).toMatch(/^beleglint\/InputError: .*(no embedded files|no invoice XML)/)
    else expect(error).toMatch(/^beleglint\/InputError: .*too large/)
    if (expected !== "none") expect(error).toContain(expected)
    expect(mb).toBeLessThan(600)
  })

  it("says so if a file has too many filters, instead of leaving it out", async () => {
    let data: Uint8Array = readFileSync(new URL("fixtures/xrechnung.cii.xml", import.meta.url))
    for (let i = 0; i < 16; i++) data = deflateSync(data)
    const filters = (count: number) => `/Filter [${"/FlateDecode ".repeat(count)}]`
    expect((await listAttachments(attached(filters(16), data))).length).toBe(1)
    await expect(listAttachments(attached(filters(17), deflateSync(data)))).rejects.toThrow("too large: one of its parts has more than 16 filters")
  })

  it("tells the type of a file by the end of its name, however long that is", async () => {
    const xml = readFileSync(new URL("fixtures/xrechnung.cii.xml", import.meta.url))
    const utf16 = (name: string) => `\\376\\377${[...name].map((c) => `\\000${c}`).join("")}`
    for (const length of [1000, 1997, 1998, 100_000])
      for (const encode of [(name: string) => name, utf16]) {
        const named = async (end: string) => (await extractInvoiceFromPdf(await makePdf([{ name: encode("n".repeat(length) + end), bytes: xml }]))).ok
        expect([await named(".xml"), await named(".xml.txt")]).toEqual([true, false])
      }
  })

  it("reads objects that are nested without end", async () => {
    expect((await read(pdf([["[".repeat(1_000_000)]]), "nested")).error).toContain("no embedded files")
  })
})

describe("when a limit is reached", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("stops feeding a decompressor that hands over its output late, and reads no other part", async () => {
    // Like the one of Chromium: all that one write unpacks to arrives at once.
    let [fed, opened] = [0, 0]
    vi.stubGlobal("DecompressionStream", class extends TransformStream<Uint8Array, Uint8Array> {
      constructor() {
        super({
          transform(data, out) {
            fed += data.length
            out.enqueue(new Uint8Array(data.length * 1000))
          },
        })
        opened++
      }
    }) // prettier-ignore
    await expect(listAttachments(attached("/Filter /FlateDecode", new Uint8Array(MB), 3))).rejects.toThrow("too large")
    expect(fed).toBeLessThan(200_000)
    expect(opened).toBe(1)
  })
})

describe("text filters", () => {
  it("count what they unpack to, not how it is written", async () => {
    // Two files of 75 MB of digits and spaces and 25 MB of content: 200 MB, which is just allowed.
    const hex = attached("/Filter [/FlateDecode /ASCIIHexDecode]", deflateSync(Buffer.alloc(75 * MB, "41 ")), 2)
    expect((await listAttachments(hex)).map((f) => f.bytes.length)).toEqual([25 * MB, 25 * MB])
    const ascii85 = attached("/Filter /ASCII85Decode", Buffer.from("<~z 87cURD]i,\"Ebo80 z~ >"))
    expect(Buffer.from((await listAttachments(ascii85))[0]!.bytes).toString("latin1")).toBe("\0\0\0\0Hello World!\0\0\0\0")
  })
})

describe("a cut-off invoice", () => {
  const xml = readFileSync(new URL("fixtures/xrechnung.cii.xml", import.meta.url))
  const cut = (bytes: number, more = "") => attached("/Filter /FlateDecode", deflateSync(Buffer.concat([xml, Buffer.from(more)])).subarray(0, -bytes))

  it("is read if only the checksum is missing", async () => {
    for (const more of ["", "\n<!-- end --><?end?>\n", "<!-- total < 100 --><!-- <a> -->"]) {
      const result = await extractInvoiceFromPdf(cut(2, more))
      expect(result.ok && result.value.bytes.length).toBe(xml.length + more.length)
    }
  })

  it("is an error if XML is missing", async () => {
    // Closed only in a comment.
    const open = Buffer.from(xml.toString().replace(/<\/(rsm:CrossIndustryInvoice)>\s*$/, "<!-- </$1> -->"))
    expect((await extractInvoiceFromPdf(attached("/Filter /FlateDecode", deflateSync(open).subarray(0, -2)))).ok).toBe(false)
    for (const more of ["<!-- a", "<!--".repeat(50_000), "<a", "<?a >"]) expect((await extractInvoiceFromPdf(cut(2, more))).ok).toBe(false)
    for (const bytes of [10, 1000]) {
      expect((await listAttachments(cut(bytes)))[0]!.incomplete).toBe(true)
      expect(await extractInvoiceFromPdf(cut(bytes))).toEqual({ ok: false, error: "the invoice in the PDF is cut off or damaged (0.xml)" })
    }
  })
})

describe("adding an invoice to a small PDF cannot use up the memory", () => {
  const SIZE = "PdfInputError size: The PDF is too large: "
  const loop = "/A /B /B /A /DefaultRGB /DeviceRGB /DefaultGray /C /C [/Indexed /C 1 <00>]"
  const HELVETICA = "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>"
  const texts = (count: number) => `BT /F 1 Tf ${Array.from({ length: count }, (_, i) => `(${i})Tj`).join("")}`
  it.concurrent.each<readonly [string, () => Uint8Array, string]>([
    ["a large page", () => page(Buffer.alloc(300 * MB)), SIZE],
    ["a page that repeats its content", () => page(Buffer.alloc(30 * MB, "q Q "), "", [], "", `[${"4 0 R ".repeat(1000)}]`), SIZE],
    ["a page of numbers", () => page(Buffer.alloc(90 * MB, "0 ")), SIZE],
    ["a page of different texts", () => page(texts(1_000_000), HELVETICA), "written: The font Helvetica is not embedded."],
    ["a page of too many different texts", () => page(texts(2_000_000), HELVETICA), SIZE],
    ["LZW", () => page("", "", [stream("/Filter /LZWDecode", lzw(40))]), SIZE],
    ["colours that repeat each other", () => page("/S cs", "/ColorSpace << /S [/Separation /Spot /DeviceGray 5 0 R] >>", tower(10, (next) => `[${next.repeat(30)}]`, "[0]")), "written: "],
    ["colours that are defined by themselves", () => page("/A cs 1 0 0 rg 0 g /C cs 1 0 0 rg", `/ColorSpace << ${loop} >>`), "written: A colour space is defined by itself."],
    ["actions that repeat each other", () => page("", "", tower(48, (next) => `<< /S /URI /URI (x) /Next [${next.repeat(3)}] >>`, "<< /S /JavaScript >>"), "/OpenAction 5 0 R"), "written: "],
    ["lists of files that repeat each other", () => page("", "", tower(28, (next) => `<< /Kids [${next.repeat(3)}] >>`, "<< /Names [] >>"), "/Names << /EmbeddedFiles 5 0 R >>"), "written: "],
    ["metadata of many elements", () => page("", "", [stream("/Type /Metadata /Subtype /XML /Filter /FlateDecode", deflateSync(invoice("<a>1</a>".repeat(10_000_000))))], "/Metadata 5 0 R"), "written: "],
  ])("%s", { timeout: 90_000 }, async (name, make, expected) => {
    const { error, mb } = await read(make(), `embed ${name}`, true)
    expect(error).toContain(expected)
    expect(mb).toBeLessThan(700)
  })

  it("counts objects and unpacked parts together, whichever comes first", () => {
    const objects = (budget: Budget) => Array.from({ length: 4 }, () => budget.keep(() => budget.object(50 * MB)))
    const parts = (budget: Budget) => [1, 2].forEach(() => budget.unpack(90 * MB, 90 * MB))
    for (const steps of [[objects, parts], [parts, objects]]) {
      const budget = new Budget(100 * MB)
      expect(() => steps.forEach((step) => step(budget))).toThrow("too many objects")
    }
    // Reading again keeps no objects.
    const work = new Budget(0, MAX_WORK, 0)
    for (let i = 0; i < 10; i++) work.unpack(90 * MB, 90 * MB)
  })

  it("stops at fonts that never end", () => {
    // Type 1 as in a PFB file, with a part of negative length.
    const work = new Budget(0, MAX_WORK, 0)
    const visit = (count: number) => work.visit(count)
    expect(() => readType1(Uint8Array.of(0x80, 1, 0xfa, 0xff, 0xff, 0xff), visit)).toThrow("bad font segment")
    // Subroutines that call the next one twenty times: ten levels are 20^10 steps.
    const call = (n: number) => String.fromCharCode(139 + n, 10)
    const subrs = Array.from({ length: 10 }, (_, i) => `dup ${i} 40 RD ${call(i + 1).repeat(20)} NP\n`).join("")
    const file = (more = "") => {
      const replace = (s: string) => `${s.slice(0, s.indexOf("/Subrs"))}/lenIV -1 def /Subrs 11 array\n${subrs}dup 10 1 RD \x0b NP\nND 2 index /CharStrings 1 dict dup begin\n/a 2 RD ${call(0)} ND ${more}${s.slice(s.indexOf("end\nend"))}`
      return Buffer.from(type1({ inner: replace }), "latin1")
    }
    const font = readType1(file(), visit)
    expect(() => readType1(file("/".repeat(2_000_000)), visit)).toThrow("too long")
    expect(() => readType1(file("0 1 65535 { 65535 array pop } for "), visit)).toThrow("too long")
    expect(() => readType1(file("/a { a } def a "), visit)).toThrow("too deep")
    expect(() => readType1(file("{".repeat(1_000_000)), visit)).toThrow("too deep")
    expect(() => font.widthOf("a")).toThrow("bad charstring")
    // Many fonts may share this one.
    expect(() => {
      for (let i = 0; i < 100_000; i++)
        try {
          font.widthOf("a")
        } catch (e) {
          if (e instanceof PdfLimitError) throw e
        }
    }).toThrow("too much work")
  })

  it("stops at character maps that are searched very often", () => {
    const work = new Budget(0, MAX_WORK, 0)
    const hex = (n: number) => `<${n.toString(16).padStart(8, "0")}>`
    const map = readCMap(Buffer.from(`1 begincodespacerange <00000000> <ffffffff> endcodespacerange begincidrange ${Array.from({ length: 65_000 }, (_, i) => `${hex(i)} ${hex(i)} 1 `).join("")} endcidrange`), (count) => work.visit(count))
    const codes = new Uint8Array(new Uint32Array(1_000_000).map((_, i) => 0xff + (i << 8)).buffer)
    expect(map.cids(Uint8Array.of(0, 0, 0, 5, 0, 1, 0, 0))).toEqual([1, undefined])
    expect(() => map.cids(codes)).toThrow("too much work")
  })
})

// They take seconds alone, but busy machines need many times as long.
describe("large but real", { timeout: 120_000 }, () => {
  /** What a word processor writes for each paragraph of an accessible PDF. */
  const tagged = async (count: number, end: (offsets: number[]) => string) => {
    const xml = readFileSync(new URL("fixtures/xrechnung.cii.xml", import.meta.url))
    const element = (i: number) => [`<< /Type /StructElem /S /P /P ${i} 0 R /Pg 3 0 R /K [<< /Type /MCR /MCID ${i} /Pg 3 0 R >>] /ID (node${i}) /A << /O /Layout /Placement /Block >> >>`]
    const files = [["<< /Type /Filespec /F (xrechnung.xml) /EF << /F 3 0 R >> >>"], stream("/Type /EmbeddedFile", xml)]
    return extractInvoiceFromPdf(pdf([["<< /Type /Catalog /Pages 4 0 R /AF [2 0 R] /Names << /EmbeddedFiles << /Names [(xrechnung.xml) 2 0 R] >> >> >>"], ...files, ...Array.from({ length: count }, (_, i) => element(i))], end))
  }
  const table = (offsets: number[]) => `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(0, -1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Root 1 0 R >>\nstartxref\n${offsets.at(-1)}\n%%EOF\n`

  const damaged = "171000 0 obj\n<< /Bad 1 2 >>\nendobj\n"
  // Other tests may take the processor meanwhile.
  it.each<readonly [string, number, (offsets: number[]) => string]>([
    ["a table", 341_000, table],
    ["a table with a wrong place", 170_000, (o) => table(o.map((at, i) => (i === 9 ? at + 1 : at)))],
    ["a damaged object", 170_000, (o) => `${damaged}${table(o).replace("trailer", `171000 1\n${String(o.at(-1)).padStart(10, "0")} 00000 n \ntrailer`).replace(/startxref\n(\d+)/, (_, at: string) => `startxref\n${Number(at) + damaged.length}`)}`],
    ["no table", 170_000, () => "trailer\n<< /Root 1 0 R >>\n%%EOF\n"],
  ])("reads PDFs with hundreds of thousands of objects and %s", { timeout: 90_000 }, async (_, count, end) => {
    expect((await tagged(count, end)).ok).toBe(true)
  })

  it("reads an earlier version of what an update has damaged", async () => {
    const xml = (n: number) => invoice(`<a>${n}</a>`)
    const spec = (stream: number) => `<< /Type /Filespec /F (factur-x.xml) /EF << /F ${stream} 0 R >> >>`
    const catalog = ["<< /Type /Catalog /AF [2 0 R] >>"]
    const container = (entries: string, text: string) => stream(`/Type /ObjStm /N 1 /First 4 ${entries}`, Buffer.from(text))
    const inner = Buffer.from("2 0 obj\n<< /Type /Filespec /F (other.xml) /EF << /F 3 0 R >> >>\nendobj\n")
    /** The file with a table, and more objects with a table of their own. */
    const updated = (objects: Part[][], updates: ReadonlyArray<readonly [number, string]>, packed: ReadonlyArray<readonly [number, number]> = []) => {
      let text = Buffer.from(pdf(objects, table)).toString("latin1")
      const start = /startxref\n(\d+)/.exec(text)![1]!
      const places = new Map(updates.map(([n, value]) => {
        const at = text.length
        text += `${n} 0 obj\n${value}\nendobj\n`
        return [n, [1, at, 0]]
      })) // prettier-ignore
      for (const [n, inside] of packed) places.set(n, [2, inside, 0])
      const at = text.length
      places.set(90, [1, at, 0])
      const rows = Buffer.concat([...places.values()].map(([type, a, b]) => Buffer.from([type!, a! >> 16, (a! >> 8) & 255, a! & 255, b!])))
      const own = `90 0 obj\n<< /Type /XRef /Size 91 /Root 1 0 R /Prev ${start} /W [1 3 1] /Index [${[...places.keys()].map((n) => `${n} 1`).join(" ")}] /Length ${rows.length} >>\nstream\n${rows.toString("latin1")}\nendstream\nendobj\n`
      return Buffer.from(`${text}${own}startxref\n${at}\n%%EOF\n`, "latin1")
    }
    const read = async (file: Uint8Array) => (await listAttachments(file)).map((a) => [a.name, Buffer.from(a.bytes).toString()])
    const first = [["factur-x.xml", xml(1).toString()]]
    const objects = [catalog, [spec(3)], stream("", xml(1))]
    const bad = `${spec(3).slice(0, -2)} /Desc (x) /Bad 1 2 >>`
    expect(await read(updated(objects, [[2, bad]]))).toEqual(first)
    // Twice, next to another update, and what the attachment refers to.
    expect(await read(updated(objects, [[2, bad], [5, "null"], [2, bad]]))).toEqual(first) // prettier-ignore
    expect(await read(updated(objects, [[3, "<< /Bad 1 2 >>\nstream\n\nendstream"]]))).toEqual(first)
    expect(await read(updated([catalog, [spec(3).replace("<< /F 3 0 R >>", "4 0 R")], stream("", xml(1)), ["<< /F 3 0 R >>"]], [[4, "<< /F 3 0 R /Bad 1 2 >>"]]))).toEqual(first)
    expect(await read(updated([catalog, [spec(3).replace("(factur-x.xml)", "4 0 R")], stream("", xml(1)), ["(factur-x.xml)"]], [[4, "<< /Bad 1 2 >>"]]))).toEqual(first)
    // Another name for the same file does not replace the first one.
    const copy = spec(3).replace("(factur-x.xml)", "(copy.dat)").replace("<< /F 3 0 R >>", "5 0 R")
    expect(await read(updated([...objects, [copy], ["<< /F 3 0 R >>"]], [[2, spec(3)], [4, copy], [5, "<< /Bad 1 2 >>"]]))).toEqual([...first, ["copy.dat", first[0]![1]]]) // prettier-ignore
    // How a file is packed. It must not count as a file that is no invoice.
    const packed = deflateSync(xml(1))
    for (const [entry, own] of [["/Filter 4 0 R", "/FlateDecode"], ["/Filter [4 0 R]", "/FlateDecode"], ["/Filter 4 0 R", "[/FlateDecode]"]] as const)
      expect(await read(updated([catalog, [spec(3)], stream(entry, packed), [own]], [[4, "<< /Bad 1 2 >>"]]))).toEqual(first)
    const predicted = deflateSync(Buffer.concat([Buffer.from([0]), xml(1)]))
    const parms = `<< /Predictor 15 /Columns ${xml(1).length} >>`
    expect(await read(updated([catalog, [spec(3)], stream("/Filter /FlateDecode /DecodeParms 4 0 R", predicted), [parms]], [[4, "<< /Bad 1 2 >>"]]))).toEqual(first)
    // Its length, if the file itself contains the word at which it would end otherwise.
    const word = invoice("<a>endstream</a>")
    expect(await read(updated([catalog, [spec(3)], ["<< /Length 4 0 R >>\nstream\n", word, "\nendstream"], [String(word.length)]], [[4, "<< /Bad 1 2 >>"]]))).toEqual([["factur-x.xml", word.toString()]])
    // An object with the same number in an attached PDF is not an earlier version.
    expect(await read(updated([...objects, stream("", inner)], [[2, bad]]))).toEqual(first)
    // In an object stream: the object, or the whole stream.
    expect(await read(updated([catalog, ["null"], stream("", xml(1)), container("", `2 0 ${spec(3)}`)], [[2, bad]]))).toEqual([])
    expect(await read(updated([catalog, ["null"], stream("", xml(1)), container("", `2 0 ${spec(3)}`)], [[4, "<< /Bad 1 2 >>\nstream\n\nendstream"]], [[2, 4]]))).toEqual(first)
    // An update that is not damaged counts, and so does one that removes the file.
    expect(await read(updated(objects, [[2, spec(5)], [5, `<< /Length ${xml(2).length} >>\nstream\n${xml(2).toString()}\nendstream`]]))).toEqual([["factur-x.xml", xml(2).toString()]]) // prettier-ignore
    expect(await read(updated(objects, [[2, "null"]]))).toEqual([])
  })

  it("reads a file whose length is an object of its own, also with a sign", async () => {
    const xml = invoice("<a>endstream</a>")
    for (const length of [`${xml.length}`, `+${xml.length}`])
      for (const end of [table, () => "trailer\n<< /Root 1 0 R >>\n"]) {
        const file = pdf([["<< /Type /Catalog /AF [2 0 R] >>"], ["<< /Type /Filespec /F (factur-x.xml) /EF << /F 3 0 R >> >>"], ["<< /Length 4 0 R >>\nstream\n", xml, "\nendstream"], [length]], end)
        expect((await listAttachments(file)).map((a) => Buffer.from(a.bytes))).toEqual([xml])
      }
  })

  it("reads an invoice next to 90 MB of other attachments", async () => {
    const xml = readFileSync(new URL("fixtures/xrechnung.cii.xml", import.meta.url))
    const noise = new Uint8Array(45 * MB)
    for (let i = 0; i < noise.length; i += 65536) crypto.getRandomValues(noise.subarray(i, i + 65536))
    const large = await makePdf([{ name: "plan-1.pdf", bytes: noise }, { name: "xrechnung.xml", bytes: xml }, { name: "plan-2.pdf", bytes: noise }], { compress: true }) // prettier-ignore
    const files = await listAttachments(large)
    expect(files.map((f) => f.bytes.length)).toEqual([noise.length, xml.length, noise.length])
  })

  it("validates an invoice of 10,000 lines with many details", async () => {
    const source = readFileSync(new URL("fixtures/xrechnung.cii.xml", import.meta.url), "utf8")
    const details = "<ram:ApplicableProductCharacteristic><ram:Description>Farbe</ram:Description><ram:Value>blau</ram:Value></ram:ApplicableProductCharacteristic>".repeat(36)
    const line = /<ram:IncludedSupplyChainTradeLineItem>.*?<\/ram:IncludedSupplyChainTradeLineItem>/s.exec(source)![0].replace("</ram:SpecifiedTradeProduct>", `${details}$&`)
    expect(line.split(/[<=]/).length).toBeGreaterThan(250)
    const xml = source.replace("<ram:IncludedSupplyChainTradeLineItem>", () => line.repeat(9_999) + "<ram:IncludedSupplyChainTradeLineItem>")
    const { error, mb } = await read(await makePdf([{ name: "xrechnung.xml", bytes: Buffer.from(xml) }], { compress: true }), "many lines", false, 100_000) // other tests may need the processors
    expect(error).toBe("none")
    expect(mb).toBeLessThan(1200)
  })
})
