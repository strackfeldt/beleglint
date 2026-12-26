// Which attachment of a PDF is the invoice.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { rootOf } from "../src/encoding.ts"
import { validate } from "../src/index.ts"
import { extractInvoiceFromPdf } from "../src/pdf/extract.ts"
import { makePdf } from "./helpers/pdf.ts"

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8")
const cii = fixture("xrechnung.cii.xml")
const ubl = fixture("en16931.ubl.xml")
const utf8 = (s: string) => new TextEncoder().encode(s)
const utf16 = (s: string, bigEndian = false) => {
  const bytes = Buffer.from(s, "utf16le")
  return new Uint8Array(bigEndian ? bytes.swap16() : bytes)
}
const pdf = (files: Record<string, string | Uint8Array>) => makePdf(Object.entries(files).map(([name, xml]) => ({ name, bytes: typeof xml === "string" ? utf8(xml) : xml })))
const extract = async (files: Record<string, string | Uint8Array>) => {
  const r = await extractInvoiceFromPdf(await pdf(files))
  return r.ok ? r.value.name : r.error
}
const before = (prolog: string) => cii.replace("?>", `?>${prolog}`)

describe("the invoice in a PDF", () => {
  it("is found with any prefix, and before other invoices", async () => {
    for (const prefix of ["cii-doc", "a.b", "_x", "größe", "Invoice"]) {
      const xml = cii.replaceAll("rsm:", `${prefix}:`).replace("xmlns:rsm", `xmlns:${prefix}`)
      const report = await validate(await pdf({ "support.xml": ubl, "factur-x.xml": xml }))
      expect(report.document).toMatchObject({ source: "pdf", attachment: "factur-x.xml", syntax: "cii" })
      expect(report.valid).toBe(true)
    }
    const plain = cii.replaceAll("rsm:", "").replace("xmlns:rsm", "xmlns")
    expect((await validate(await pdf({ "factur-x.xml": plain }))).valid).toBe(true)
  })

  it("is found after anything that may come before the root element", async () => {
    const prologs = [
      `<!-- ${"The <CrossIndustryInvoice> of this sample. ".repeat(200)}-->`,
      `<!-- ${"x".repeat(200_000)} -->`,
      `<?xml-stylesheet href="a.xsl"?>\n<?other <Invoice xmlns="a"> ?>`,
    ]
    for (const prolog of prologs) expect((await validate(await pdf({ "factur-x.xml": before(prolog) }))).valid).toBe(true)
  })

  it("is found in other encodings", async () => {
    const as = (encoding: string) => cii.replace(/encoding="[^"]*"/i, `encoding="${encoding}"`)
    for (const bytes of [utf8(`\ufeff${cii}`), utf16(`\ufeff${as("UTF-16")}`), utf16(`\ufeff${as("UTF-16")}`, true), new Uint8Array(Buffer.from(as("ISO-8859-1"), "latin1"))])
      expect((await validate(await pdf({ "xrechnung.xml": bytes }))).valid).toBe(true)
    // The error is about the encoding, not about a missing invoice.
    await expect(validate(await pdf({ "xrechnung.xml": as("x-unknown") }))).rejects.toThrow("cannot decode XML")
  })

  it("is not replaced by another file if the one with its name is no invoice", async () => {
    const wrong = (what: string) => `factur-x.xml in the PDF is not a CII or UBL invoice: ${what}`
    expect(await extract({ "factur-x.xml": "<order/>", "support.xml": ubl })).toBe(wrong("its root element is <order> without a namespace"))
    expect(await extract({ "factur-x.xml": '<a:Invoice xmlns:a="urn:other"/>', "xrechnung.xml": cii })).toBe(wrong("its root element is <a:Invoice> in the namespace urn:other"))
    expect(await extract({ "factur-x.xml": "no XML", "support.xml": ubl })).toBe(wrong("it is not XML"))
    expect(await extract({ "factur-x.xml": `<${"a".repeat(5000)}/>` })).toHaveLength(wrong("its root element is <> without a namespace").length + 101)
    await expect(validate(await pdf({ "factur-x.xml": "<order/>", "support.xml": ubl }))).rejects.toThrow("its root element is <order>")
  })

  it("is not overlooked if its file is missing or has two names", async () => {
    const files = await pdf({ "aux.xml": "<order/>", "factur-x.xml": "<other/>", "support.xml": ubl })
    const edit = (from: RegExp, to: string) => new Uint8Array(Buffer.from(Buffer.from(files).toString("latin1").replace(from, to), "latin1"))
    const [first, second] = [...Buffer.from(files).toString("latin1").matchAll(/\/EF << \/F (\d+) 0 R/g)].map((m) => m[1]!)
    const at = new RegExp(`/F ${second} 0 R /UF ${second} 0 R`)
    expect(await extractInvoiceFromPdf(edit(at, `/F ${first} 0 R /UF ${first} 0 R`))).toMatchObject({ ok: false, error: expect.stringContaining("factur-x.xml in the PDF is not a CII or UBL invoice: its root element is <order>") as string })
    expect(await extractInvoiceFromPdf(edit(at, "/F 99 0 R /UF 99 0 R"))).toEqual({ ok: false, error: "the invoice in the PDF is cut off or damaged (factur-x.xml)" })
  })

  it("is the one of the document, not of an earlier version", async () => {
    const old = Buffer.from(await pdf({ "factur-x.xml": ubl })).toString("latin1")
    const objects = old.slice(0, old.indexOf("xref\n"))
    const [xml, data] = ["<< /Type /Filespec /F (xrechnung.xml) /EF << /F 21 0 R >> >>", Buffer.from(cii).toString("latin1")]
    const added = [`20 0 obj\n${xml}\nendobj\n`, `21 0 obj\n<< /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\n`]
    const save = (more: string[], root: number, xref: boolean) => {
      if (!xref) return new Uint8Array(Buffer.from(`${objects}${more.join("")}trailer\n<< /Root ${root} 0 R >>\n`, "latin1"))
      // Appended to the old file, whose table stays in use.
      let out = old
      const table = more.map((o) => {
        const row = `${parseInt(o)} 1\n${String(out.length).padStart(10, "0")} 00000 n \n`
        out += o
        return row
      })
      const prev = /startxref\n(\d+)/.exec(old)![1]!
      return new Uint8Array(Buffer.from(`${out}xref\n${table.join("")}trailer\n<< /Size 30 /Root ${root} 0 R /Prev ${prev} >>\nstartxref\n${out.length}\n%%EOF\n`, "latin1"))
    }
    const catalog = (number: number, files: string) => `${number} 0 obj\n<< /Type /Catalog /Pages 2 0 R ${files} >>\nendobj\n`
    const files = "/AF [20 0 R] /Names << /EmbeddedFiles << /Names [(xrechnung.xml) 20 0 R] >> >>"
    for (const xref of [true, false]) {
      for (const root of [1, 22]) {
        const report = await validate(save([...added, catalog(root, files)], root, xref))
        expect(report).toMatchObject({ valid: true, document: { attachment: "xrechnung.xml", syntax: "cii" } })
      }
      // The invoice was removed.
      await expect(validate(save([catalog(1, "")], 1, xref))).rejects.toThrow("the PDF has no embedded files")
    }
  })

  it.each([
    ["", ""],
    ["", " ".repeat(5000)],
    [" ".repeat(86), ""],
    [" ".repeat(300), " ".repeat(5000)],
  ])("is not the one of an earlier version if that has the only literal trailer: %#", async (before, padding) => {
    const old = Buffer.from(await pdf({ "factur-x.xml": ubl })).toString("latin1")
    const catalog = "22 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
    const at = old.length + catalog.length
    const entry = (offset: number) => `01${offset.toString(16).padStart(8, "0")}`
    const data = `${entry(old.length)}${entry(at)}>`
    const xref = `23 0 obj\n<< /Type /XRef /Size 24 /Index [22 2] /W [1 4 0] /Root 22 0 R /Prev ${/startxref\n(\d+)/.exec(old)![1]!} /Filter /ASCIIHexDecode /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\n`
    const file = Buffer.from(`${old}${catalog}${xref}startxref\n${before}${at}\n%%EOF\n${padding}`, "latin1")
    expect(await extractInvoiceFromPdf(new Uint8Array(file))).toEqual({ ok: false, error: "the PDF has no embedded files; it is not a ZUGFeRD / Factur-X invoice" })
  })

  it("is found by the namespace that XML means", async () => {
    const escaped = cii.replace('xmlns:rsm="urn:un:', 'xmlns:rsm="urn&#58;un&#x3A;')
    expect(escaped).not.toBe(cii)
    expect((await validate(await pdf({ "support.xml": ubl, "a.xml": escaped, "factur-x.xml": escaped }))).valid).toBe(true)
    // Not a version of UBL.
    const summary = '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-summary"/>'
    expect(await extract({ "a.xml": summary, "b.xml": cii })).toBe("b.xml")
  })

  it("is not chosen among several without a reserved name", async () => {
    const error = "the PDF contains different invoices (a.xml, b.xml), so it is not clear which one counts"
    expect(await extract({ "note.xml": "<note/>", "a.xml": cii, "b.xml": ubl })).toBe(error)
    await expect(validate(await pdf({ "a.xml": cii, "b.xml": ubl }))).rejects.toMatchObject({ _tag: "beleglint/InputError", message: expect.stringContaining(error) as string })
    // Also two of the same kind, and each name once.
    expect(await extract({ "a.xml": cii, "same.xml": cii, "b.xml": before("<!-- 2 -->") })).toBe(error)
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${i}.xml`, before(`<!-- ${i} -->`)]))
    expect(await extract(many)).toContain("(0.xml, 1.xml, 2.xml, 3.xml, 4.xml, 5.xml, 6.xml, 7.xml, 8.xml, 9.xml and 20 more)")
    // The same content is no question, and neither are files that are not called XML. A reserved name decides.
    expect(await extract({ "a.xml": cii, "b.xml": cii, "c.dat": ubl })).toBe("a.xml")
    expect(await extract({ "a.xml": cii, "b.xml": ubl, "xrechnung.xml": cii })).toBe("xrechnung.xml")
  })

  it("may have another name if no file has a reserved one", async () => {
    expect(await extract({ "note.xml": "<note/>", "order-x.xml": "<order/>", "Rechnung.XML": cii })).toBe("Rechnung.XML")
    expect(await extract({ "note.xml": "<note><Invoice/></note>" })).toBe("no invoice XML among the PDF's attachments (note.xml)")
  })
})

/** A PDF of these objects, whose catalog is the first and whose pages are the second. The invoices cii and ubl are 3 and 4. */
const file = (catalog: string, page: string, ...objects: string[]) => {
  const stream = (xml: string, more = "") => `<< /Type /EmbeddedFile /Length ${Buffer.byteLength(xml)}${more} >>\nstream\n${xml}\nendstream`
  const all = [`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, `<< /Type /Pages /Count 1 /Kids [5 0 R] >>`, stream(cii), stream(ubl), `<< /Type /Page /Parent 2 0 R ${page} >>`, ...objects]
  return utf8(`%PDF-1.7\n${all.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Root 1 0 R >>\n`)
}
const spec = (stream: number, name = "factur-x.xml") => `<< /Type /Filespec /F (${name}) /UF (${name}) /EF << /F ${stream} 0 R >> >>`
const CII = { ok: true, value: { bytes: utf8(cii) } }
const UBL = { ok: true, value: { bytes: utf8(ubl) } }

describe("the files of a PDF", () => {
  const embedded = (files: string) => `/Names << /EmbeddedFiles << /Names [${files}] >> >>`

  it("are those it lists, not others that it only mentions", async () => {
    const lists = [
      [`/Foo 6 0 R ${embedded("(a) 7 0 R")} /AF [7 0 R]`, ""],
      [`/Foo 6 0 R ${embedded("(a) 7 0 R")}`, ""],
      ["/Foo 6 0 R /Names << /EmbeddedFiles << /Kids [8 0 R] >> >>", ""],
      ["/Foo 6 0 R /AF [7 0 R]", ""],
      ["/Foo 6 0 R /AF 9 0 R", ""],
      ["/Foo 6 0 R", "/AF [7 0 R]"],
      [`/Foo 6 0 R ${embedded(`(a) ${spec(4)}`)}`, ""],
      ["/Foo 6 0 R", `/AF [${spec(4)}]`],
    ] as const
    for (const [catalog, page] of lists) {
      const pdf = file(catalog, page, spec(3), spec(4), "<< /Names [(a) 7 0 R] /Kids [8 0 R] >>", "[7 0 R]")
      expect(await extractInvoiceFromPdf(pdf), `${catalog} ${page}`).toMatchObject({ ...UBL, value: { ...UBL.value, attachments: ["factur-x.xml"] } })
    }
  })

  it("are those it mentions if it lists none", async () => {
    expect(await extractInvoiceFromPdf(file("", "/Annots [6 0 R]", "<< /Subtype /FileAttachment /FS 7 0 R >>", spec(3)))).toMatchObject(CII)
    expect(await extractInvoiceFromPdf(file("", "/Annots [6 0 R]", `<< /Subtype /FileAttachment /FS ${spec(3)} >>`))).toMatchObject(CII)
    expect(await extractInvoiceFromPdf(file(embedded(""), "", spec(3)))).toMatchObject({ ok: false, error: expect.stringContaining("no embedded files") as string })
  })

  it("may not leave open which one is the invoice", async () => {
    const error = "the PDF contains different files named factur-x.xml, so it is not clear which one is the invoice"
    const two = file(`${embedded("(a) 6 0 R")} /AF [7 0 R]`, "", spec(3), spec(4))
    expect(await extractInvoiceFromPdf(two)).toEqual({ ok: false, error })
    await expect(validate(two)).rejects.toMatchObject({ _tag: "beleglint/InputError", message: expect.stringContaining(error) as string })
    const twice = (f: number, uf: number, name = "factur-x.xml") => file("/AF [6 0 R]", "", `<< /F (${name}) /EF << /F ${f} 0 R /UF ${uf} 0 R >> >>`, `<< /Length ${Buffer.byteLength(cii)} >>\nstream\n${cii}\nendstream`)
    expect(await extractInvoiceFromPdf(twice(3, 4))).toEqual({ ok: false, error })
    expect(await extractInvoiceFromPdf(twice(3, 4, "a.xml"))).toMatchObject({ ok: false, error: expect.stringContaining("different files named a.xml") as string })
    // Neither another root element nor a mention of encryption changes that.
    const other = [`<< /F (a.xml) /EF << /F 7 0 R /UF 3 0 R >> >>`, "<< /Length 8 >>\nstream\n<order/>\nendstream"]
    expect(await extractInvoiceFromPdf(file("/AF [6 0 R]", "", ...other))).toMatchObject({ ok: false, error: expect.stringContaining("different files named a.xml") as string })
    expect(await extractInvoiceFromPdf(utf8(new TextDecoder().decode(two).replace("trailer", "% See /Encrypt for details\ntrailer")))).toEqual({ ok: false, error })
    // The same content is no question, and factur-x.xml comes before other names.
    expect(await extractInvoiceFromPdf(twice(3, 7))).toMatchObject({ ...CII, value: { ...CII.value, attachments: ["factur-x.xml"] } })
    expect(await extractInvoiceFromPdf(file("/AF [6 0 R 7 0 R]", "", spec(3), spec(3)))).toMatchObject(CII)
    expect(await extractInvoiceFromPdf(file("/AF [6 0 R 7 0 R]", "", spec(3, "xrechnung.xml"), spec(4)))).toMatchObject(UBL)
  })

  it("count once if both references are to the same content", async () => {
    const text = "<< /Length 1 >>\nstream\na\nendstream"
    const pdf = (count: number) => {
      const files = Array.from({ length: count }, (_, i) => `<< /F (${i}.txt) /EF << /F 7 0 R /UF 8 0 R >> >>`)
      return file(`/AF [6 0 R ${files.join(" ")}]`, "", spec(3), text, text)
    }
    expect(await extractInvoiceFromPdf(pdf(999))).toMatchObject(CII)
    expect(await extractInvoiceFromPdf(pdf(1000))).toMatchObject({ ok: false, error: expect.stringContaining("more than 1000 attached files") as string })
  })

  it("have a reserved name even if only one of two names is, or if blanks follow it", async () => {
    for (const names of ["/F (factur-x.xml) /UF (other.xml)", "/F (other.xml) /UF (factur-x.xml)", "/F (Factur-X.xml )", "/F (factur-x.xml) /UF (other.dat)"]) {
      const pdf = file("/AF [6 0 R 7 0 R]", "", spec(3, "a.xml"), `<< ${names} /EF << /F 4 0 R >> >>`)
      expect(await extractInvoiceFromPdf(pdf), names).toMatchObject(UBL)
    }
  })

  it("are not called damaged if their compression is not supported", async () => {
    const pdf = (name: string) => file("/AF [6 0 R]", "", spec(7, name), "<< /Filter /LZWDecode /Length 1 >>\nstream\na\nendstream")
    for (const name of ["factur-x.xml", "a.xml"]) expect(await extractInvoiceFromPdf(pdf(name))).toEqual({ ok: false, error: `${name} in the PDF is compressed with LZWDecode, which is not supported` })
  })
})

describe("rootOf()", () => {
  const root = (xml: string) => rootOf(utf8(xml))
  it("reads the namespace of the root element only", () => {
    expect(root(`<a:b c = '>' xmlns="1" xmlns:a\n=\n'2' d="3"/>`)).toEqual({ tag: "a:b", local: "b", namespace: "2" })
    expect(root(`<b><c xmlns="1"/></b>`)).toEqual({ tag: "b", local: "b", namespace: "" })
  })

  it("reads character references in the namespace", () => {
    expect(root('<b xmlns="&#97;&amp;&#x62;&#x110000;&#9999999;&c;"/>')?.namespace).toBe("a&b&#x110000;&#9999999;&c;")
  })

  it("skips a DOCTYPE with declarations", () => {
    expect(root(`<!DOCTYPE b SYSTEM "a>b" [ <!ENTITY x "]><c>"> <!-- ]> ' --> <?p ]> " ?> ]>\n<b/>`)?.tag).toBe("b")
  })

  it("is undefined for anything else, at once", () => {
    for (const xml of ["", " ", "text", "<", "< a>", "<a", '<a b="1', "<a b>", "</a>", "<!-- a", "<?a", "<!DOCTYPE", `<!DOCTYPE a [${"<'".repeat(50_000)}`, `<a ${"b ".repeat(200_000)}`, `<a${' b="1"'.repeat(200_000)}`]) expect(root(xml)).toBeUndefined()
  })
})
