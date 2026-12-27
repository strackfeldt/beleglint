// ZUGFeRD PDFs. test/pdf-verapdf.test.ts has veraPDF confirm what these files claim.
import { readFileSync } from "node:fs"
import { deflateSync, inflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { createInvoice } from "../src/create.ts"
import { CREDIT_NOTE_CODES, INVOICE_CODES } from "../src/create/codes.ts"
import { validate } from "../src/index.ts"
import { createInvoicePdf, embedInvoice, OutputProfileError, PdfConformanceError, PdfInputError } from "../src/pdf.ts"
import { extractInvoiceFromPdf, listAttachments, PdfString } from "../src/pdf/extract.ts"
import { checkTrueType, readTrueType } from "../src/pdf/font-programs.ts"
import { sRgbProfile } from "../src/pdf/icc.ts"
import { LABELS } from "../src/pdf/labels.ts"
import { BOLD, REGULAR } from "../src/pdf/noto-sans.ts"
import { viewOf } from "../src/pdf/view.ts"
import { openPdf, PdfDocument } from "../src/pdf/document.ts"
import { type Element, parseXmlDocument } from "../src/xml.ts"
import { card, cash, core, directDebit, full, minimal, randomCoreInvoice, randomInvoice } from "./helpers/invoices.ts"
import { makePdf, type ShownText, shownText } from "./helpers/pdf.ts"
import { CASES, iccOf, nestedPages, pdfOf } from "./helpers/pdf-cases.ts"

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)))
const cii = async (input = minimal) => (await createInvoice(input, { syntax: "cii", validate: false })).xml
const text = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes)
const XRECHNUNG = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0"
const date = new Date("2026-12-22T12:00:00Z")

const fail = async (promise: Promise<unknown>) => promise.then(
  () => { throw new Error("did not throw") },
  (e: unknown) => e,
) // prettier-ignore

describe("embedInvoice()", () => {
  it.each(["fpdf2.pdf", "react-pdf.pdf", "libreoffice.pdf"])("adds the invoice to a PDF from a real program: %s", async (name) => {
    const xml = await cii(full)
    const result = await embedInvoice(fixture(`pdf/${name}`), xml)
    expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], warnings: [], profile: "XRECHNUNG", fileName: "xrechnung.xml" })
    const extracted = await extractInvoiceFromPdf(result.pdf)
    expect(extracted).toMatchObject({ ok: true, value: { name: "xrechnung.xml", attachments: ["xrechnung.xml"] } })
    expect(extracted.ok && new TextDecoder().decode(extracted.value.bytes)).toBe(xml)
    const [fromPdf, fromXml] = [await validate(result.pdf), await validate(xml)]
    expect(fromPdf.valid).toBe(true)
    expect(fromPdf.findings).toEqual(fromXml.findings)
  })

  it.each([
    ["urn:factur-x.eu:1p0:minimum", "MINIMUM", "factur-x.xml", "Data", "1.0"],
    ["urn:factur-x.eu:1p0:basicwl", "BASIC WL", "factur-x.xml", "Data", "1.0"],
    ["urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic", "BASIC", "factur-x.xml", "Alternative", "1.0"],
    ["urn:cen.eu:en16931:2017", "EN 16931", "factur-x.xml", "Alternative", "1.0"],
    ["urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended", "EXTENDED", "factur-x.xml", "Alternative", "1.0"],
    [XRECHNUNG, "XRECHNUNG", "xrechnung.xml", "Alternative", "3.0"],
    ["urn:cen.eu:en16931:2017#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0", "XRECHNUNG", "xrechnung.xml", "Alternative", "3.0"],
  ])("describes the profile of %s", async (guideline, profile, fileName, relationship, version) => {
    const result = await embedInvoice(await makePdf([]), (await cii()).replace(XRECHNUNG, guideline))
    expect(result).toMatchObject({ profile, fileName })
    const pdf = text(result.pdf)
    expect(pdf).toContain(`/AFRelationship /${relationship}`)
    // As FeRD writes it in the official samples of ZUGFeRD 2.6.
    expect(pdf).toMatch(/xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"/)
    for (const [name, value] of Object.entries({ DocumentType: "INVOICE", DocumentFileName: fileName, Version: version, ConformanceLevel: profile })) expect(pdf).toContain(`<fx:${name}>${value}</fx:${name}>`)
    expect(pdf).toContain("<pdfaid:part>3</pdfaid:part>")
  })

  it("replaces an invoice and keeps other files", async () => {
    const bytes = new TextEncoder().encode("a;b\n")
    const old = await makePdf([{ name: "times.csv", bytes }, { name: "factur-x.xml", bytes: fixture("xrechnung.cii.xml") }, { name: "tool.exe", bytes }]) // prettier-ignore
    const xml = await cii()
    const { pdf, changes, warnings, pdfa } = await embedInvoice(old, xml)
    expect(pdfa).toBe("PDF/A-3b")
    expect(changes).toContain("Replaced the invoice that was already embedded.")
    expect(warnings).toEqual([expect.stringContaining("no text"), expect.stringContaining("tool.exe")])
    const files = await listAttachments(pdf)
    expect(files.map((f) => f.name).sort()).toEqual(["times.csv", "tool.exe", "xrechnung.xml"])
    expect(new TextDecoder().decode(files.find((f) => f.name === "xrechnung.xml")!.bytes)).toBe(xml)
    expect(files.find((f) => f.name === "times.csv")!.bytes).toEqual(bytes)
  })

  it("takes XML and PDF in every form and does not change them", async () => {
    const xml = await cii()
    const [pdf, bytes] = [await makePdf([]), new TextEncoder().encode(xml)]
    const [pdfCopy, bytesCopy] = [pdf.slice(), bytes.slice()]
    const expected = await embedInvoice(pdf, xml, { date })
    expect(await embedInvoice(pdf.slice().buffer, bytes, { date })).toEqual(expected)
    expect(await embedInvoice(pdf, bytes.buffer, { date })).toEqual(expected)
    expect([pdf, bytes]).toEqual([pdfCopy, bytesCopy])
    const utf16 = new Uint8Array(Buffer.from(`\ufeff${xml.replace("UTF-8", "UTF-16")}`, "utf16le"))
    const extracted = await extractInvoiceFromPdf((await embedInvoice(pdf, utf16)).pdf)
    expect(extracted.ok && new Uint8Array(extracted.value.bytes)).toEqual(utf16)
    // The buffer can be used again at once.
    for (const given of [utf16, bytes]) {
      const [buffer, before] = [given.slice(), given.slice()]
      const results = [embedInvoice(pdf, buffer), createInvoicePdf(buffer, { language: "en" })]
      buffer.fill(32)
      for (const { pdf } of await Promise.all(results)) {
        const again = await extractInvoiceFromPdf(pdf)
        expect(again.ok && new Uint8Array(again.value.bytes)).toEqual(before)
      }
    }
  })

  it("rejects a page that an update has damaged, instead of showing its earlier version", async () => {
    const old = Buffer.from(await makePdf([])).toString("latin1")
    const start = /startxref\n(\d+)/.exec(old)![1]!
    const damaged = "3 0 obj\n<< /Type /Page /Parent 2 0 R /Bad 1 2 >>\nendobj\n"
    const update = `${old}${damaged}xref\n3 1\n${String(old.length).padStart(10, "0")} 00000 n \ntrailer\n<< /Size 9 /Root 1 0 R /Prev ${start} >>\nstartxref\n${old.length + damaged.length}\n%%EOF\n`
    expect(await fail(embedInvoice(Buffer.from(update, "latin1"), await cii(), { allowNonConformant: true }))).toMatchObject({ name: "PdfInputError", reason: "pdf", message: expect.stringContaining("object 3") })
  })

  it("rejects an update whose catalog or trailer is damaged, instead of going back to the version before it", async () => {
    const old = Buffer.from(await makePdf([])).toString("latin1")
    const start = /startxref\n(\d+)/.exec(old)![1]!
    const update = (catalog: string, trailer: string, root = "4 0 R", before = "", above = "") => {
      const objects = [`4 0 obj\n<< /Type /Catalog /Pages 5 0 R ${catalog} >>\nendobj\n`, "5 0 obj\n<< /Type /Pages /Kids [6 0 R] /Count 1 >>\nendobj\n", "6 0 obj\n<< /Type /Page /Parent 5 0 R /MediaBox [0 0 400 600] >>\nendobj\n"]
      let at = old.length
      const table = objects.map((o) => `${String((at += o.length) - o.length).padStart(10, "0")} 00000 n \n`).join("")
      return Buffer.from(`${old}${objects.join("")}xref\n4 3\n${table}${above}trailer\n${before}<< /Size 9 /Root ${root} /Prev ${start} ${trailer} >>\nstartxref\n${at}\n%%EOF\n`, "latin1")
    }
    const xml = await cii()
    for (const [before, above] of [["", ""], ["% revision 2\n", ""], ["", "% trailer follows\n"], ["", "% trailer trailer\r% trailer << /Bad 1 2 >>\n"]] as const) expect(Buffer.from((await embedInvoice(update("", "", undefined, before, above), xml)).pdf).toString("latin1")).toContain("[0 0 400 600]")
    for (const [pdf, part] of [[update("/Bad 1 2", ""), "object 4"], [update("", "/Bad 1 2"), "the trailer"], [update("", "/Bad 1 2", undefined, "% revision 2\n"), "the trailer"], [update("", "/Bad 1 2", undefined, `${" ".repeat(500)}% <<\n`), "the trailer"], [update("", "", undefined, "("), "the trailer"], [update("", "/Bad 1 2", undefined, "", "% trailer << >>\n"), "the trailer"], [update("", "", "99 0 R"), "object 99"]] as const)
      for (const allowNonConformant of [true, false]) expect(await fail(embedInvoice(pdf, xml, { allowNonConformant })), part).toMatchObject({ name: "PdfInputError", reason: "pdf", message: expect.stringContaining(part) })
  })

  it("keeps the names of attached files and the title as they are, in every encoding", async () => {
    // One byte for each character: the euro sign and the marks from 0x80 on differ from Latin-1.
    const files = { "€5.csv": "\\2405.csv", "Liste “März” – Ł.csv": "Liste \\215M\xe4rz\\216 \\205 \\225.csv", " a .csv ": " a .csv " }
    const specs = Object.values(files).flatMap((name, i) => [`<< /Type /Filespec /F (${name}) /UF (${name}) /EF << /F ${6 + 2 * i} 0 R >> >>`, `<< /Type /EmbeddedFile /Length 1 >>\nstream\n${i}\nendstream`])
    const names = Object.values(files).map((name, i) => `(${name}) ${5 + 2 * i} 0 R`).join(" ")
    const source = Buffer.from(Buffer.from(pdfOf("", "", [...specs, "<< /Title (Invoice 5\\240) >>"], `/Names << /EmbeddedFiles << /Names [${names}] >> >>`)).toString("latin1").replace("/Root", "/Info 11 0 R /Root"), "latin1")
    const { pdf, changes } = await embedInvoice(source, await cii())
    expect(changes).toEqual([])
    expect((await listAttachments(pdf)).map((a) => a.name).sort()).toEqual([...Object.keys(files), "xrechnung.xml"].sort())
    expect(Buffer.from(pdf).toString("utf8")).toContain(">Invoice 5€<")
  })

  it("never drops content that it cannot read", async () => {
    const xml = await cii()
    const swap = (pdf: Uint8Array, from: string, to: string) => {
      const s = Buffer.from(pdf).toString("latin1")
      expect(s).toContain(from)
      return Buffer.from(s.replace(from, () => to), "latin1")
    }
    const page = "BT /F 12 Tf 10 10 Td (Total 99 EUR) Tj ET"
    const pdf = pdfOf(page, "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>")
    const objectStream = (offset: number, value: string, cut = 0) => {
      const packed = deflateSync(`6 0 7 ${offset} ${value}`).toString("latin1")
      return `<< /Type /ObjStm /N 2 /First ${`6 0 7 ${offset} `.length} /Filter /FlateDecode /Length ${packed.length - cut} >>\nstream\n${packed.slice(0, packed.length - cut)}\nendstream`
    }
    const inStream = (cut: number) => pdfOf(page, "/Font 6 0 R", [objectStream(3, "<<>> << /A (some text that is long enough) >>", cut)])
    const damaged: Record<string, Uint8Array> = {
      "a name that is too long": swap(pdf, "<<  /Length", `<< /Private /${"a".repeat(4001)} /Length`),
      "lists that are nested too deeply": swap(pdf, "<<  /Length", `<< /Private ${"[".repeat(501)}${"]".repeat(501)} /Length`),
      "a page whose dictionary is damaged": swap(pdf, "/Type /Page /Parent", "/Type /Page /Bad 1 2 /Parent"),
      "a note that is damaged": pdfOf(page, "", ["<< /Type /Annot (a) >>"], "", "/Annots [5 0 R]"),
      "an object stream that is cut off": inStream(12),
      "references in a circle": pdfOf(page, "/Font 5 0 R", ["6 0 R", "5 0 R"]),
    }
    for (const [name, bytes] of Object.entries(damaged))
      for (const options of [{}, { allowNonConformant: true }]) expect(await fail(embedInvoice(bytes, xml, options)), name).toMatchObject({ name: "PdfInputError", reason: "pdf", message: expect.stringMatching(/could not be read, and its content would be lost/) })
    // What is not there at all, or is damaged but not in use, is no loss.
    for (const fine of [inStream(0), pdfOf(page, "/Font 9 0 R"), pdfOf(page, "", ["<< /Bad 1 2 >>"])]) expect((await embedInvoice(fine, xml, { allowNonConformant: true })).pdf.length).toBeGreaterThan(0)
  })

  it("does not label a PDF that still uses the invoice that was replaced", async () => {
    const old = new TextDecoder().decode(fixture("xrechnung.cii.xml"))
    const spec = "<< /Type /Filespec /F (factur-x.xml) /UF (factur-x.xml) /EF << /F 6 0 R >> >>"
    const pdf = pdfOf("", "", [spec, `<< /Type /EmbeddedFile /Length ${old.length} >>\nstream\n${old}\nendstream`], "/Names << /EmbeddedFiles << /Names [(a) 5 0 R] >> >> /PieceInfo << /A << /LastModified (D:2026) /Private 5 0 R >> >>")
    const { pdfa, problems } = await embedInvoice(pdf, await cii(), { allowNonConformant: true })
    expect([pdfa, problems.map((p) => p.message)]).toEqual([undefined, [expect.stringContaining("still uses an attached file")]])
  })

  it("makes icons on a page that open the replaced invoice open the new one", async () => {
    const old = new TextDecoder().decode(fixture("xrechnung.cii.xml"))
    const pdf = pdfOf("", "", [
      "<< /Type /Filespec /F (factur-x.xml) /UF (factur-x.xml) /EF << /F 6 0 R >> >>",
      `<< /Type /EmbeddedFile /Length ${old.length} >>\nstream\n${old}\nendstream`,
      "<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] /Length 0 >>\nstream\n\nendstream",
    ], "/Names << /EmbeddedFiles << /Names [(factur-x.xml) 5 0 R] >> >>") // prettier-ignore
    const page = "/MediaBox [0 0 595 842]"
    const withIcon = new TextEncoder().encode(new TextDecoder().decode(pdf).replace(page, `${page} /Annots [<< /Type /Annot /Subtype /FileAttachment /Rect [0 0 20 20] /F 4 /FS 5 0 R /AP << /N 7 0 R >> >>]`))
    const xml = await cii()
    const result = await embedInvoice(withIcon, xml)
    expect(result.pdfa).toBe("PDF/A-3b")
    const files = await listAttachments(result.pdf)
    expect(files.map((f) => [f.name, new TextDecoder().decode(f.bytes)])).toEqual([["xrechnung.xml", xml]])
    expect(/\/FS (\d+ 0 R)/.exec(text(result.pdf))?.[1]).toBe(/\/AF ?\[(\d+ 0 R)/.exec(text(result.pdf))?.[1])
  })

  /** The attached files with their content, and the names under which the document lists them. */
  const filesOf = async (pdf: Uint8Array) => {
    const { doc } = (await openPdf(pdf))!
    const names = doc.array(doc.dict(doc.dict(doc.dict(doc.root)!.get("Names"))!.get("EmbeddedFiles"))!.get("Names"))!
    return {
      files: Object.fromEntries((await listAttachments(pdf)).map((f) => [f.name, new TextDecoder().decode(f.bytes)])),
      keys: names.filter((_, i) => i % 2 === 0).map((key) => text((doc.get(key) as unknown as PdfString).bytes)),
    }
  }

  it("does not lose a file that only has the name of an invoice", async () => {
    const files = await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode("<order/>") }, { name: "xrechnung.xml", bytes: fixture("xrechnung.cii.xml") }, { name: "XRechnung.xml", bytes: new TextEncoder().encode("?") }]) // prettier-ignore
    const xml = await cii()
    const { pdf, pdfa, changes } = await embedInvoice(files, xml)
    expect(pdfa).toBe("PDF/A-3b")
    expect(await filesOf(pdf)).toEqual({ files: { "xrechnung.xml": xml, "factur-x (2).xml": "<order/>", "XRechnung (2).xml": "?" }, keys: ["XRechnung (2).xml", "factur-x (2).xml", "xrechnung.xml"] })
    expect(changes).toEqual([
      "Renamed the attached file factur-x.xml to factur-x (2).xml, as it is not an invoice.",
      "Replaced the invoice that was already embedded.",
      "Renamed the attached file XRechnung.xml to XRechnung (2).xml, as it is not an invoice.",
    ])
  })

  it("lists every attached file under a key of its own", async () => {
    const spec = (name: string, content: number) => `<< /Type /Filespec /F (${name}) /UF (${name}) /EF << /F ${content} 0 R >> >>`
    const stream = (data: string) => `<< /Type /EmbeddedFile /Length ${data.length} >>\nstream\n${data}\nendstream`
    const old = pdfOf("", "", [spec("details.xml", 8), spec("a.txt", 9), spec("b.txt", 10), stream("<details/>"), stream("a"), stream("b")], "/Names << /EmbeddedFiles << /Names [(k) 6 0 R (k) 7 0 R (xrechnung.xml) 5 0 R] >> >>")
    const xml = await cii()
    const { files, keys } = await filesOf((await embedInvoice(old, xml)).pdf)
    expect(files).toEqual({ "xrechnung.xml": xml, "details.xml": "<details/>", "a.txt": "a", "b.txt": "b" })
    expect(keys).toEqual([...new Set(keys)].sort())
    expect(keys).toEqual(expect.arrayContaining(["details.xml", "k", "xrechnung.xml"]))
  })

  it("replaces an invoice of ZUGFeRD 1", async () => {
    const bytes = new TextEncoder().encode('<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"/>')
    const { pdf } = await embedInvoice(await makePdf([{ name: "ZUGFeRD-invoice.xml", bytes }]), await cii())
    expect(Object.keys((await filesOf(pdf)).files)).toEqual(["xrechnung.xml"])
  })

  it("keeps the names of attached files far down in their list", async () => {
    const nodes = Array.from({ length: 40 }, (_, i) => `<< /Kids [${i + 8} 0 R] >>`)
    const old = pdfOf("", "", ["<< /Type /Filespec /EF << /F 6 0 R >> >>", "<< /Length 1 >>\nstream\nx\nendstream", ...nodes, "<< /Names [(note.txt) 5 0 R] >>"], "/Names << /EmbeddedFiles 7 0 R >>")
    expect((await filesOf((await embedInvoice(old, await cii())).pdf)).files).toHaveProperty(["note.txt"], "x")
  })

  it("does not take drawings for files or signatures", async () => {
    const { pdf, pdfa } = await embedInvoice(CASES["drawings named like parts of files and signatures"]!, await cii())
    expect(pdfa).toBe("PDF/A-3b")
    expect(Object.keys((await filesOf(pdf)).files)).toEqual(["xrechnung.xml"])
    // Nor do they lose one when an invoice is replaced.
    const old = await embedInvoice(pdf, await cii())
    expect(old.changes).toEqual(["Replaced the invoice that was already embedded."])
    expect(text(old.pdf)).toMatch(/\/AF \d+ 0 R/)
  })

  it("keeps an order that is attached", async () => {
    const { pdf } = await embedInvoice(await makePdf([{ name: "order-x.xml", bytes: new TextEncoder().encode("<order/>") }]), await cii())
    expect((await listAttachments(pdf)).map((f) => f.name).sort()).toEqual(["order-x.xml", "xrechnung.xml"])
  })

  it("gives each configuration of layers a name of its own", async () => {
    const layers = "/OCProperties << /OCGs [5 0 R] /D << /Order [5 0 R] >> /Configs [<< /Name (Layers 1) /Order [5 0 R] >> << /Name (Layers 1) /Order [5 0 R] >> << /Name (Layers 3) /Order [5 0 R] >>] >>"
    const result = await embedInvoice(pdfOf("", "", ["<< /Type /OCG /Name (Plan) >>"], layers), await cii())
    expect(result.pdfa).toBe("PDF/A-3b")
    const names = [...text(result.pdf).matchAll(/\/Name ?(\([^)]*\)|<[^<>]*>)/g)].map((m) => m[1]!)
    expect(names).toHaveLength(5)
    expect(new Set(names).size).toBe(5)
  })

  it("does not take names from a file for those of functions", async () => {
    const xml = (await cii()).replace(XRECHNUNG, "constructor")
    expect(await fail(embedInvoice(await makePdf([]), xml))).toMatchObject({ reason: "xml" })
    const shown = viewOf(parseXmlDocument((await cii()).replaceAll('unitCode="HUR"', 'unitCode="constructor"').replaceAll(/<ram:TypeCode>\d\d<\/ram:TypeCode>/g, "<ram:TypeCode>valueOf</ram:TypeCode>")) as never, "en")
    expect(JSON.stringify({ ...shown, labels: undefined })).toContain("constructor")
    expect(JSON.stringify({ ...shown, labels: undefined })).not.toContain("native code")
  })

  it("repairs what does not change how the pages look", async () => {
    const pdf = pdfOf("0 0 1 rg 0 0 10 10 re f", "", ["<< /S /JavaScript /JS (app.alert\\(1\\)) >>"], "/OpenAction 5 0 R")
    const result = await embedInvoice(pdf, await cii())
    expect(result.pdfa).toBe("PDF/A-3b")
    expect(result.changes).toHaveLength(1)
    expect(text(result.pdf)).not.toContain("JavaScript")
    expect(text(result.pdf)).toContain("/GTS_PDFA1")
  })

  it("takes the note that a viewer should draw the fields only out of empty forms", async () => {
    const form = (value: string) => pdfOf("", "", [`<< /FT /Tx /T (Nr) ${value} >>`], "/AcroForm << /NeedAppearances true /Fields [5 0 R] >>")
    const xml = await cii()
    for (const value of ["", "/V ()"]) expect(text((await embedInvoice(form(value), xml)).pdf)).not.toContain("NeedAppearances")
    expect(text((await embedInvoice(form("/V (1)"), xml, { allowNonConformant: true })).pdf)).toContain("/NeedAppearances true")
  })

  it("writes no more attached files than it reads", async () => {
    const files = (count: number) => makePdf(Array.from({ length: count }, (_, i) => ({ name: `${i}.txt`, bytes: new TextEncoder().encode(String(i)) })))
    const xml = await cii()
    const { pdf } = await embedInvoice(await files(999), xml, { allowNonConformant: true })
    expect((await validate(pdf)).document.attachment).toBe("xrechnung.xml")
    expect(await fail(embedInvoice(await files(1000), xml, { allowNonConformant: true }))).toMatchObject({ reason: "size", message: "The PDF has 1000 attached files. With the invoice, there may be 1000." })

    // A file can have two contents, and then counts twice.
    const twice = (same: boolean) => {
      const stream = (data: string) => `<< /Length ${data.length} >>\nstream\n${data}\nendstream`
      const specs = Array.from({ length: 500 }, (_, i) => [`<< /Type /Filespec /F (${i}.txt) /EF << /F ${i * 3 + 6} 0 R /UF ${i * 3 + 7} 0 R >> >>`, stream("a"), stream(same ? "a" : "b")]).flat()
      return pdfOf("", "", specs, `/Names << /EmbeddedFiles << /Names [${Array.from({ length: 500 }, (_, i) => `(${String(i).padStart(3, "0")}) ${i * 3 + 5} 0 R`).join(" ")}] >> >>`)
    }
    expect((await validate((await embedInvoice(twice(true), xml)).pdf)).document.attachment).toBe("xrechnung.xml")
    expect(await fail(embedInvoice(twice(false), xml))).toMatchObject({ reason: "size", message: "The PDF is too large: it has more than 1000 attached files." })
  })

  describe("never claims PDF/A-3 when it is not true", () => {
    it.each([
      ["font-not-embedded", fixture("pdf/reportlab-helvetica.pdf")],
      ["font-not-embedded", pdfOf("BT /F 12 Tf () Tj ET", "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>")],
      ["font-not-embedded", pdfOf("BT /F 12 Tf [] TJ ET", "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>")],
      ["form", pdfOf("", "", ["<< /FT /Tx /T (Nr) /V (RE-2026-0042) >>"], "/AcroForm << /NeedAppearances true /Fields [5 0 R] >>")],
      ["color", pdfOf("0 1 1 0 k 0 0 10 10 re f")],
      ["content", pdfOf("0 0 10 10 re f nonsense")],
      ["image", pdfOf("/I Do", "/XObject << /I 5 0 R >>", ["<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /JPXDecode /Length 1 >>\nstream\nx\nendstream"])],
    ])("%s", async (code, pdf) => {
      const xml = await cii()
      const error = (await fail(embedInvoice(pdf, xml))) as PdfConformanceError
      expect(error).toBeInstanceOf(PdfConformanceError)
      expect(error.problems.map((p) => p.code)).toContain(code)
      expect(error.problems.find((p) => p.code === code)!.page ?? 1).toBe(1)

      const result = await embedInvoice(pdf, xml, { allowNonConformant: true })
      expect(result.pdfa).toBeUndefined()
      expect(result.problems).toEqual(error.problems)
      expect(text(result.pdf)).not.toContain("pdfaid:part>")
      expect(text(result.pdf)).toContain("<fx:ConformanceLevel>XRECHNUNG")
      expect((await validate(result.pdf)).valid).toBe(true)
    })

    // What each of them breaks, or does not. veraPDF confirms every label (pdf-verapdf.test.ts).
    it("small PDFs that break one rule", async () => {
      const xml = await cii()
      const labels: Record<string, string> = {}
      for (const [name, pdf] of Object.entries(CASES)) {
        const { pdfa, problems } = await embedInvoice(pdf, xml, { allowNonConformant: true })
        labels[name] = pdfa ?? problems.map((p) => p.code).join(", ")
      }
      expect(labels).toMatchSnapshot()
    })

    it("checks pages however deep they are nested", async () => {
      const xml = await cii()
      const helvetica = "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>"
      for (const depth of [101, 10_000]) {
        expect((await embedInvoice(nestedPages(depth, "0 0 10 10 re f"), xml)).pdfa).toBe("PDF/A-3b")
        const { pdfa, problems } = await embedInvoice(nestedPages(depth, "BT /F 12 Tf (A) Tj ET", helvetica), xml, { allowNonConformant: true })
        expect([pdfa, problems]).toEqual([undefined, [{ code: "font-not-embedded", message: "The font Helvetica is not embedded.", page: 1 }]])
      }
    })

    it("keeps the identity of the file, unless it is too long", async () => {
      const id = async (name: string) => /\/ID \[(<[^>]*>|\([^)]*\))/.exec(text((await embedInvoice(CASES[name]!, await cii())).pdf))![1]!
      expect(await id("identity of the file")).toBe("<00112233445566778899aabbccddeeff>")
      expect(await id("long identity of the file")).toHaveLength(34)
    })

    it("does not take its own objects for those that the PDF refers to but does not have", async () => {
      const { pdf, pdfa } = await embedInvoice(CASES["content and annotations that are missing"]!, await cii())
      expect(pdfa).toBe("PDF/A-3b")
      expect(text(pdf)).toMatch(/\/Contents \[\d+ 0 R( null){40}\]/)
      expect(text(pdf)).toMatch(/\/Annots \[null( null){39}\]/)
    })

    it("finds nothing wrong in its own PDFs, such as names that are no longer defined", async () => {
      const xml = await cii()
      let count = 0
      for (const [name, pdf] of Object.entries(CASES)) {
        const { pdf: created, pdfa } = await embedInvoice(pdf, xml, { allowNonConformant: true })
        if (!pdfa) continue
        count++
        expect((await embedInvoice(created, xml, { allowNonConformant: true })).problems, name).toEqual([])
      }
      expect(count).toBeGreaterThan(80)
    })

    it("leaves drawings as they are that mean something else on each page", async () => {
      const xml = await cii()
      const problems = [{ code: "content", message: "A part of the page content that is used several times does not say which resources it needs." }]
      for (const name of ["drawing in a drawing, different on two pages", "drawing in a drawing, missing on the second page"]) {
        const first = await embedInvoice(CASES[name]!, xml, { allowNonConformant: true })
        expect(first.problems, name).toEqual(problems)
        // If one of the drawings had been written down for both pages, nothing would be unclear any more.
        expect((await embedInvoice(first.pdf, xml, { allowNonConformant: true })).problems, name).toEqual(problems)
      }
    })

    it("keeps drawings whose names mean something elsewhere", async () => {
      const xml = await cii()
      for (const name of ["form named Metadata", "form named Metadata, without a type", "drawings named like parts of a font"]) {
        const { pdf } = await embedInvoice(CASES[name]!, xml)
        // Again, as this finds names that are used but not defined.
        expect((await embedInvoice(pdf, xml, { allowNonConformant: true })).problems, name).toEqual([])
      }
    })

    it("opens PDFs with very many objects", () => {
      const objects = new Map(Array.from({ length: 1_000_000 }, (_, i) => [i + 1, { value: null }]))
      const doc = new PdfDocument(objects, new Map())
      expect(doc.get(doc.add(1))).toBe(1)
    })

    it("sees through references to names and numbers", async () => {
      const xml = await cii()
      const outcome = async (pdf: Uint8Array) => {
        const { pdfa, problems, changes } = await embedInvoice(pdf, xml, { allowNonConformant: true })
        return [pdfa ?? problems.map((p) => `${p.code} ${p.message}`).sort(), changes]
      }
      let count = 0
      for (const [name, pdf] of Object.entries(CASES)) {
        // Every name and number of a dictionary outside of page content gets an object of its own, behind two references.
        const source = Buffer.from(pdf).toString("latin1")
        if (source.length > 100_000 || /ObjStm/.test(source)) continue
        const more: string[] = []
        const parts = source.slice(0, source.indexOf("trailer\n")).split(/(stream\n[^]*?\nendstream)/)
        const hidden = parts.map((part, i) => (i % 2 ? part : part.replace(/(\/(?:Type|Subtype|S|Filter|N|F|FT|BM|OPM|RI|Intent|BitsPerComponent|ImageMask|Interpolate|AFRelationship|Encoding|BaseFont|ColorSpace|CS|NeedAppearances|NeedsRendering) )(\/[^\s/<>[\]()]+|-?\d+(?= *[/>])|true|false)/g, (_, key: string, value: string) => {
          const n = 1000 + more.length
          more.push(`${n} 0 obj\n${n + 1} 0 R\nendobj\n${n + 1} 0 obj\n${value}\nendobj\n`, "")
          return `${key}${n} 0 R`
        }))) // prettier-ignore
        if (!more.length) continue
        count++
        expect(await outcome(Buffer.from(hidden.join("") + more.join("") + source.slice(source.indexOf("trailer\n")), "latin1")), name).toEqual(await outcome(pdf))
      }
      expect(count).toBeGreaterThan(100)
    })

    it("accepts only whole colour profiles", async () => {
      const [xml, rgb, whole] = [await cii(), pdfOf("1 0 0 rg 0 0 10 10 re f"), sRgbProfile()]
      const changed = (at: number, value: number) => {
        const bytes = whole.slice()
        new DataView(bytes.buffer).setUint32(at, value)
        return bytes
      }
      expect((await embedInvoice(rgb, xml, { outputProfile: whole })).pdfa).toBe("PDF/A-3b")
      const damaged = [whole.slice(0, 132), whole.slice(0, -1), changed(0, 10_000), changed(128, 0), changed(128, 1), changed(128, 4_000_000_000), changed(136, 5), changed(136, 4_000_000_000), changed(140, 4_000_000_000)]
      for (const [i, outputProfile] of damaged.entries()) expect(await fail(embedInvoice(rgb, xml, { outputProfile })), String(i)).toSatisfy((e) => e instanceof TypeError && e instanceof OutputProfileError)
    })

    it("accepts CMYK colours with their profile", async () => {
      const profile = Uint8Array.from(iccOf("prtrCMYK", 2), (c) => c.charCodeAt(0))
      const cmyk = pdfOf("0 1 1 0 k 0 0 10 10 re f")
      expect((await embedInvoice(cmyk, await cii(), { outputProfile: profile })).pdfa).toBe("PDF/A-3b")
    })
  })

  it("explains why an input cannot be used", async () => {
    const pdf = await makePdf([])
    const xml = await cii()
    const ubl = (await createInvoice(minimal, { syntax: "ubl", validate: false })).xml
    const reason = async (p: Uint8Array, x: string) => {
      const error = await fail(embedInvoice(p, x, { allowNonConformant: true }))
      expect(error).toBeInstanceOf(PdfInputError)
      return [(error as PdfInputError).reason, (error as Error).message]
    }
    expect(await reason(new TextEncoder().encode("hello"), xml)).toEqual(["pdf", "The file is not a PDF."])
    expect(await reason(pdf, ubl)).toEqual(["xml", expect.stringContaining("UBL")])
    expect(await reason(pdf, "%PDF-1.7")).toEqual(["xml", "The invoice must be given as XML, but this file is a PDF."])
    expect(await fail(createInvoicePdf(pdf, { language: "de" }))).toMatchObject({ reason: "xml", message: "The invoice must be given as XML, but this file is a PDF." })
    expect(await reason(pdf, "<a/>")).toEqual(["xml", expect.stringContaining("not a CII invoice")])
    expect(await reason(pdf, "<a>")).toEqual(["xml", expect.stringContaining("could not be read")])
    expect(await reason(pdf, xml.replace(XRECHNUNG, "urn:other"))).toEqual(["xml", expect.stringContaining("urn:other")])
    const signed = pdfOf("", "", ["<< /Type /Sig /ByteRange [0 1 2 3] /Contents <00> >>"], "/Perms << /DocMDP 5 0 R >>")
    expect(await reason(signed, xml)).toEqual(["signed", expect.any(String)])
    const encrypted = new TextEncoder().encode(text(pdfOf("", "", ["<< /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >>"])).replace("/Root", "/Encrypt 5 0 R /Root"))
    expect(await reason(encrypted, xml)).toEqual(["encrypted", expect.any(String)])
  })
})

describe("createInvoicePdf()", () => {
  it.each([
    ["minimal", minimal],
    ["full", full],
    ["direct debit", directDebit],
    ["cash", cash],
  ])("writes a valid invoice: %s", async (_, input) => {
    const xml = await cii(input)
    for (const language of ["de", "en"] as const) {
      const result = await createInvoicePdf(xml, { language, date })
      expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], changes: [], warnings: [] })
      expect((await validate(result.pdf)).valid).toBe(true)
      const extracted = await extractInvoiceFromPdf(result.pdf)
      expect(extracted.ok && new TextDecoder().decode(extracted.value.bytes)).toBe(xml)
      expect(await createInvoicePdf(xml, { language, date })).toEqual(result)
    }
  })

  it("shows every value of the XML on the pages", async () => {
    const digits = (s: string) => s.replace(/^-/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")
    const words = (s: string) => s.replace(/[\s,]/g, "")
    const labels = LABELS.en
    /** What stands on the page for a value, or undefined with a reason if nothing does. */
    const expected = (name: string, value: string, parent: string, amounts: string, isSplit: boolean): string | undefined => {
      // With split payment, the VAT in it and the rest stand apart. They have their own test.
      if (name === "TotalPrepaidAmount" && isSplit) return undefined
      // Technical identifiers of the format and the process, for programs.
      if (parent.endsWith("ContextParameter")) return undefined
      // The content of attached files, their type, and how a date is written.
      if (name === "AttachmentBinaryObject" || name === "mimeCode" || name === "format") return undefined
      // Amounts are in the currency of the invoice, unless they name another one.
      if (name === "currencyID") return value === amounts ? undefined : value
      // Shown by the sign of the amount, or the label of the tax number.
      if (name === "Indicator" || (name === "schemeID" && /^(VA|FC|EM)$/.test(value))) return undefined
      // The rate says that it is the standard one. All taxes in an invoice are VAT.
      if ((name === "CategoryCode" && value === "S") || (name === "TypeCode" && value === "VAT")) return undefined
      // A price for one of what is billed, which it always is in these invoices.
      if ((name === "BasisQuantity" || parent === "BasisQuantity") && /^(1(\.0*)?|[A-Z]\w*)$/.test(value)) return undefined
      // createInvoice writes it because the schema wants a name.
      if (value === "Project reference") return undefined
      // Totals of zero that take nothing off and add nothing.
      if (/^(AllowanceTotalAmount|ChargeTotalAmount|TotalPrepaidAmount|RoundingAmount)$/.test(name) && Number(value) === 0) return undefined

      if (name === "TypeCode") {
        if (parent === "ExchangedDocument") return labels.types[value]!
        if (parent === "SpecifiedTradeSettlementPaymentMeans") return labels.methods[value] ?? value
        return { "50": labels.tender, "130": labels.object, "916": labels.attachments }[value] ?? value
      }
      if (name === "CountryID" || parent === "OriginTradeCountry") return new Intl.DisplayNames(["en"], { type: "region" }).of(value)!
      if (name === "DateTimeString" || name === "DateString") return `${Number(value.slice(6))} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(value.slice(4, 6)) - 1]} ${value.slice(0, 4)}`
      if (name === "unitCode") return labels.one[value] ?? labels.units[value] ?? value
      if (name === "schemeID") return ({ "0088": "GLN", "0060": "D-U-N-S", "0204": "Leitweg-ID", "0160": "GTIN" } as Record<string, string>)[value] ?? value
      if (value.includes("#SKONTO#"))
        return value.replace(/#SKONTO#TAGE=(\d+)#PROZENT=([\d.]+)(?:#BASISBETRAG=([-\d.]+))?#/g, (_, days: string, percent: string, base?: string) => labels.skonto(digits(percent), days, base && `${base} ${amounts}`))
      return /^-?\d+(\.\d+)?$/.test(value) ? digits(value) : value
    }
    const random = Array.from({ length: 40 }, (_, i) => (i % 2 ? randomInvoice(i) : randomCoreInvoice(i)))
    for (const [i, input] of [full, card, core, cash, directDebit, ...random].entries()) {
      const xml = (await createInvoice(input as typeof full, { syntax: "cii", validate: false, profile: "en16931" })).xml.replaceAll("数量", "Menge")
      const pages = await shownText((await createInvoicePdf(xml, { language: "en" })).pdf)
      // Column by column, because a value may go on below, or on the next page.
      const columns = new Map<number, string>()
      for (const { text, x } of pages.flat()) columns.set(x, (columns.get(x) ?? "") + text)
      const shown = words(`${[...columns.values()].join("|")}|${pages.flat().map((p) => p.text).join("")}`)
      const doc = parseXmlDocument(xml)
      const amounts = /<ram:InvoiceCurrencyCode>(\w+)/.exec(xml)![1]!
      const check = (name: string, value: string, parent: string) => {
        const text = value.trim() && expected(name, value.trim(), parent, amounts, xml.includes("<ram:CategoryCode>B<"))
        if (text) expect(shown, `${parent}/${name} of invoice ${i}`).toContain(words(text))
      }
      const visit = (e: Element, parent = "") => {
        for (const a of e.attributes) if (a.prefix !== "xmlns") check(a.localName, a.value, e.localName)
        if (e.children.length) return e.children.forEach((c) => visit(c, e.localName))
        check(e.localName, e.textContent!, parent)
      }
      visit(doc.documentElement as unknown as Element)
    }
  })

  it("says a discount for early payment in words, also in the profile extended", async () => {
    const input = { ...minimal, issueDate: "2026-12-22", dueDate: "2027-01-21", paymentTerms: "Bitte Rechnungsnummer angeben", paymentDiscounts: [{ percent: 3, days: 7 }, { percent: "2.5", until: "2027-01-05", baseAmount: "10.00" }] } as const
    const inGermany = ["3 % Skonto bei Zahlung innerhalb von 7 Tagen", "2,5 % Skonto auf 10,00 EUR bei Zahlung innerhalb von 14 Tagen", "Bitte Rechnungsnummer angeben"]
    for (const [profile, expected] of [["xrechnung", inGermany], ["en16931", inGermany], ["extended", inGermany]] as const) {
      const { xml } = await createInvoice<"en16931">(input, { syntax: "cii", profile: profile as "en16931" })
      const result = await createInvoicePdf(xml, { language: "de", date })
      expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], warnings: [] })
      expect((await validate(result.pdf)).valid).toBe(true)
      const shown = (await shownText(result.pdf)).flat().map((p) => p.text).join(" ")
      for (const part of expected) expect(shown, profile).toContain(part)
      expect(shown).not.toContain("#")
      expect(shown).toContain("21.01.2027")
      expect(shown).not.toContain("05.01.2027")
    }
    const { xml } = await createInvoice<"extended">({ ...core, issueDate: "2026-12-22", paymentDiscounts: input.paymentDiscounts }, { syntax: "cii", profile: "extended" })
    const shown = (await shownText((await createInvoicePdf(xml, { language: "en" })).pdf)).flat().map((p) => p.text).join(" ")
    expect(shown).toContain("3 % early payment discount if paid by 2026-12-29")
  })

  it("shows the orders and delivery notes of EXTENDED", async () => {
    const lines = ["1", "2"].map((n) => ({ ...core.lines[0]!, orderLineId: `POS-${n}`, orderReference: { number: `PO-${n}`, issueDate: `2026-10-0${n}` }, deliveryNoteReference: { number: "LS-7", lineId: `LP-${n}`, issueDate: "2026-11-07" } }))
    const { xml } = await createInvoice<"extended">({ ...core, lines, deliveryNoteReference: { number: "LS-7", issueDate: "2026-11-07" } }, { syntax: "cii", profile: "extended" })
    for (const language of ["de", "en"] as const) {
      const result = await createInvoicePdf(xml, { language })
      expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], warnings: [] })
      const shown = (await shownText(result.pdf)).flat().map((p) => p.text).join(" ")
      for (const part of ["PO-1", "PO-2", "POS-1", "POS-2", "LS-7", "LP-1", "LP-2", "20261001", "20261002", "20261107"]) expect(shown, language).toContain(part)
    }
  })

  it("names every type of invoice, and never calls a credit note an invoice", async () => {
    const xml = (await createInvoice(core, { syntax: "cii", validate: false, profile: "en16931" })).xml
    for (const language of ["de", "en"] as const) {
      const labels = LABELS[language]
      const view = (code: string) => viewOf(parseXmlDocument(xml.replace(">380<", `>${code}<`)) as never, language)
      expect(Object.keys(labels.types).sort()).toEqual([...INVOICE_CODES, ...CREDIT_NOTE_CODES].sort())
      for (const code of CREDIT_NOTE_CODES) {
        expect(view(code).title, code).toMatch(language === "de" ? /[Gg]utschrift/ : /[Cc]redit/)
        expect([view(code).payable[0], view(code).recipient]).toEqual([labels.credited, labels.creditTo])
      }
      for (const code of INVOICE_CODES) {
        expect(view(code).title, code).not.toMatch(/credit note/i)
        expect([view(code).payable[0], view(code).recipient]).toEqual([labels.payable, labels.buyer])
      }
      expect(view("999").title).toBe(`${labels.document} (999) RE-2026-0044`)
    }
    const page = (await shownText((await createInvoicePdf(xml.replace(">380<", ">261<"), { language: "en" })).pdf))[0]!.map((p) => p.text)
    expect(page).toContain("Self-billed credit note RE-2026-0044")
    expect(page).toContain("Amount credited")
    expect(page.join()).not.toMatch(/Amount due|Invoice/)
  })

  /** What stands beside each other on a page, from the left. */
  const rowsOf = (page: ReadonlyArray<ShownText>) => {
    const rows = new Map<number, ShownText[]>()
    for (const p of page) rows.set(p.y, [...(rows.get(p.y) ?? []), p])
    return [...rows.values()].map((row) => row.sort((a, b) => a.x - b.x).map((p) => p.text))
  }
  const drawn = async (xml: string, language: "de" | "en" = "en") => shownText((await createInvoicePdf(xml, { language })).pdf)

  it("never breaks an amount", async () => {
    const line = minimal.lines[0]!
    for (const [quantity, unitPrice] of [["1", "12345678901234.56"], ["123456789.1234", "98765432109876.5432"], ["1", `${"9".repeat(21)}.99`]] as const) {
      const xml = await cii({ ...minimal, lines: [{ ...line, quantity, unitPrice }], allowances: [{ reason: "Rabatt", percent: 5, baseAmount: "12345678901234.56", vat: { category: "S", rate: 19 } }] })
      const view = viewOf(parseXmlDocument(xml) as never, "en")
      const shown = (await drawn(xml)).flat()
      const amounts = [view.lines[0]!.price, view.lines[0]!.amount, view.lines[0]!.quantity.split(" ")[0]!, view.payable[1], ...view.totals.map(([, s]) => s), ...view.vat.flatMap((g) => [g.taxable, g.tax]), "12,345,678,901,234.56"]
      for (const amount of amounts) {
        const found = shown.filter((p) => p.text.includes(amount))
        expect(found.length, amount).toBeGreaterThan(0)
        for (const p of found) expect(p.size).toBeGreaterThanOrEqual(5)
      }
    }
  })

  it("leaves out zeros that say nothing, however many there are", async () => {
    const xml = await cii(full)
    const expected = await drawn(xml)
    for (const count of [107, 200_000]) {
      const zeros = "0".repeat(count)
      const padded = xml.replace(/(<ram:\w*(?:Amount|Percent|Quantity)\b[^>]*>)(-?)(\d+)(\.\d+)?</g, (_, tag: string, sign: string, whole: string, rest = ".") => `${tag}${sign}${zeros}${whole}${rest}${zeros}<`)
      expect(padded.length).toBeGreaterThan(xml.length + 20 * count)
      expect(await drawn(padded)).toEqual(expected)
    }
    const due = (await cii()).replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, `$1${"0".repeat(107)}1356.60`)
    expect((await drawn(due)).flat().map((p) => p.text)).toContain("1,356.60 EUR")
    const signs = viewOf(parseXmlDocument(due.replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, "$1-0.00").replace(/(<ram:GrandTotalAmount[^>]*>)[^<]*/, "$1-.5")) as never, "en")
    expect([signs.payable[1], signs.totals.at(-1)![1]]).toEqual(["0.00 EUR", "−0.50"])
  })

  it("rejects an amount that would not be legible on one line, but not other long numbers", async () => {
    const digits = "9".repeat(107)
    const xml = await cii()
    for (const element of ["DuePayableAmount", "LineTotalAmount", "ChargeAmount", "BilledQuantity", "CalculatedAmount"]) {
      const error = await fail(drawn(xml.replace(new RegExp(`(<ram:${element}[^>]*>)[^<]*`), `$1${digits}`)))
      expect(error, element).toMatchObject({ name: "PdfInputError", reason: "size", message: expect.stringMatching(/^An amount of the invoice has too many digits to be legible on one line: 99,999/) })
    }
    const note = (await drawn(await cii({ ...minimal, notes: [digits, `3.${digits}`] }))).flat().map((p) => p.text).join("")
    expect(note).toContain(`${digits}3.${digits}`)
  })

  it("puts the right label and sign next to every amount that decides about money", async () => {
    const italian = { postalCode: "00184", city: "Roma", country: "IT" }
    const split = { ...minimal, seller: { ...minimal.seller, address: italian }, buyer: { ...minimal.buyer, address: italian }, lines: [{ ...minimal.lines[0]!, vat: { category: "B", rate: 22 } }] } as unknown as typeof minimal
    const adjusted = { ...minimal, allowances: [{ reason: "Rabatt", amount: "10.00", vat: { category: "S", rate: 19 } }], charges: [{ reason: "Fracht", amount: "7.50", vat: { category: "S", rate: 19 } }], prepaidAmount: "50.00", payee: { name: "Acme Factoring AG" } } as unknown as typeof minimal
    const credit = async (input: typeof minimal) => (await cii(input)).replace(">380<", ">381<")
    const random = await Promise.all(Array.from({ length: 40 }, async (_, i) => (await createInvoice(i % 2 ? randomInvoice(i) : (randomCoreInvoice(i) as typeof minimal), { syntax: "cii", validate: false, profile: "en16931" })).xml.replaceAll("数量", "Menge")))
    const amount = (s: string) => Number(s.replace(/ [A-Z]{3}$/, "").replace("−", "-").replaceAll(".", "").replace(",", "."))
    const german = (n: number) => n.toLocaleString("de", { minimumFractionDigits: 2 }).replace("-", "−")
    /** What is taken off, but negative, is added. It says so, as it would look like a positive amount otherwise. */
    const takenOff = (label: string, n: number) => (n < 0 ? `${label} (negativ: ${german(n)})` : label)
    const reversed = (s: string, ...names: string[]) => names.reduce((x, name) => x.replaceAll(new RegExp(`(<ram:${name}(?: [^>]*)?>)(?=\\d)`, "g"), "$1-"), s)
    const [plain, credited] = [await cii(adjusted), await credit(adjusted)]
    const negatives = ["TotalPrepaidAmount", "ActualAmount", "AllowanceTotalAmount", "ChargeTotalAmount"]
    const signs = [reversed(plain, ...negatives), reversed(credited, ...negatives), reversed(plain, "DuePayableAmount"), reversed(credited, "DuePayableAmount"), plain.replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, "$10.00")]
    let [prepaid, splits, payees, credits, taken, added] = [0, 0, 0, 0, 0, 0]
    const directions = new Set<string>()
    for (const [n, xml] of [...signs, await cii(adjusted), await credit(adjusted), await cii(full), await cii(split), await cii({ ...split, prepaidAmount: "50.00" }), ...random].entries()) {
      const pages = await drawn(xml, "de")
      const settlement = parseXmlDocument(xml).documentElement!.getElementsByTagNameNS("*", "ApplicableHeaderTradeSettlement")[0]! as unknown as Element
      const child = (e: Element, path: string) => path.split("/").reduce<Element | undefined>((x, name) => x?.children.find((c) => c.localName === name) as Element | undefined, e)?.textContent
      const sum = (name: string) => Number(child(settlement, `SpecifiedTradeSettlementHeaderMonetarySummation/${name}`) ?? 0)
      const rows = pages.flatMap(rowsOf)
      /** The amounts beside this label among the totals, where a long one goes on below. */
      const beside = (label: string) => rows.filter((row) => row.length === 2 && label.startsWith(row[0]!) && row[0]!.length > 5 && /^[−+]?[\d.]+,\d{2,}( [A-Z]{3})?$/.test(row[1]!) && (row[0] === label || label.length > 30)).map((row) => amount(row[1]!))
      const at = `invoice ${n}`

      const isCredit = CREDIT_NOTE_CODES.some((code) => code === /<ram:TypeCode>(\d+)/.exec(xml)![1]!)
      if (isCredit) credits++
      expect(beside(isCredit ? LABELS.de.credited : LABELS.de.payable), at).toEqual([sum("DuePayableAmount")])
      expect(beside(isCredit ? LABELS.de.payable : LABELS.de.credited), at).toEqual([])
      const due = sum("DuePayableAmount")
      const [debtor, creditor] = isCredit === due > 0 ? ["Verkäufer", "Käufer"] : ["Käufer", "Verkäufer"]
      const words = pages.flat().map((p) => p.text).join(" ")
      const currency = child(settlement, "InvoiceCurrencyCode")
      const kind = isCredit ? "Gutschrift" : "Rechnung"
      const payeeNamed = settlement.children.some((c) => c.localName === "PayeeTradeParty")
      const type = /<ram:TypeCode>(\d+)/.exec(xml)![1]!
      const claims = due !== 0 && !(debtor === "Käufer" && !payeeNamed && ["393", "396", "472", "473", "501", "502"].includes(type)) && !["102", "130", "202", "203", "204", "325", "382", "456", "457", "458", "553", "751", "817", "870", "935"].includes(type)
      const left = `${german(-due)} ${currency}`
      const whom = debtor === "Käufer" && payeeNamed ? undefined : creditor
      const sentence = !claims ? "" : due > 0 ? (whom ? `Diesen Betrag schuldet der ${debtor} dem ${whom}.` : "Der Käufer schuldet diesen Betrag, zu zahlen an den unten genannten Zahlungsempfänger.") : `Der offene Betrag ist negativ: Der ${debtor} schuldet ${whom ? `dem ${whom} ${left}` : `${left}, zu zahlen an den unten genannten Zahlungsempfänger`}.`
      expect(words, at).toContain(sentence)
      expect(words.split("schuldet").length - 1, at).toBe(sentence ? 1 : 0)
      if (claims) directions.add(`${kind} ${Math.sign(due)}`)
      const all = settlement.children.filter((c) => c.localName === "ApplicableTradeTax" && child(c as Element, "CategoryCode") === "B")
      const vat = all.reduce((total, c) => total + Math.round(Number(child(c as Element, "CalculatedAmount")) * 100), 0) / 100
      const paid = Math.round((sum("TotalPrepaidAmount") - vat) * 100) / 100
      expect(beside(takenOff(LABELS.de.prepaid, paid)), at).toEqual(paid ? [-paid] : [])
      expect(beside(takenOff(LABELS.de.splitVat, vat)), at).toEqual(vat ? [-vat] : [])
      if (paid) prepaid++
      if (vat) splits++
      for (const c of settlement.children.filter((e) => e.localName === "SpecifiedTradeAllowanceCharge") as Element[]) {
        const charge = child(c, "ChargeIndicator/Indicator") === "true"
        const [reason, code] = [child(c, "Reason"), child(c, "ReasonCode")]
        const stated = Number(child(c, "ActualAmount"))
        const name = `${reason ?? (charge ? LABELS.de.charge : LABELS.de.allowance)}${code ? ` (${code})` : ""}`
        const label = charge ? name : takenOff(name, stated)
        // Long labels go on below, so by their beginning.
        expect(rows.filter((row) => row.length === 2 && label.startsWith(row[0]!)).map((row) => row[1]), `${at}, ${label}`).toContain(`${!charge && stated < 0 ? "+" : ""}${german(charge ? stated : -stated)}`)
        if (stated < 0) {
          added++
          if (!charge) expect(words, at).toContain(`(negativ: ${german(stated)})`)
        }
        taken++
      }
      const payee = child(settlement, "PayeeTradeParty/Name")
      if (payee) {
        payees++
        const page = pages.map(rowsOf).find((p) => p.some((row) => row[0] === LABELS.de.payee && row[1] === payee))!
        const [start, name] = [page.findIndex((row) => row[0] === LABELS.de.payment), page.findIndex((row) => row[0] === LABELS.de.payee && row[1] === payee)]
        expect(name, at).toBe(start + 1)
        const iban = child(settlement, "SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID")
        if (iban) expect(page.findIndex((row) => row[0] === "IBAN" && row[1]!.replaceAll(" ", "") === iban), at).toBeGreaterThan(name)
      }
    }
    for (const count of [prepaid, splits, payees, credits, taken, added]) expect(count).toBeGreaterThan(1)
    expect([...directions].sort()).toEqual(["Gutschrift -1", "Gutschrift 1", "Rechnung -1", "Rechnung 1"])
  })

  it("never lets a negative amount look like a positive one", async () => {
    const xml = await cii({ ...minimal, prepaidAmount: "100.00", allowances: [{ reason: "Rebate", amount: "10.00", vat: { category: "S", rate: 19 } }], charges: [{ reason: "Freight", amount: "7.50", vat: { category: "S", rate: 19 } }] } as unknown as typeof minimal)
    const lineDiscount = "<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>3.00</ram:ActualAmount></ram:SpecifiedTradeAllowanceCharge>"
    const positive = xml.replace("<ram:SpecifiedTradeSettlementLineMonetarySummation>", `${lineDiscount}$&`)
    const rowsIn = async (s: string) => (await drawn(s)).flatMap(rowsOf).map((row) => row.join(" | "))
    expect(await rowsIn(positive)).toEqual(expect.arrayContaining(["Already paid | −100.00", "Rebate | −10.00", "Freight | 7.50", "Allowances | −10.00", "Charges | 7.50", "Allowance: −3.00"]))
    const negative = positive.replace(/(<ram:(?:TotalPrepaid|Actual|AllowanceTotal|ChargeTotal)Amount[^>]*>)/g, "$1-")
    expect(await rowsIn(negative)).toEqual(expect.arrayContaining(["Already paid (negative: −100.00) | +100.00", "Rebate (negative: −10.00) | +10.00", "Freight | −7.50", "Allowances (negative: −10.00) | +10.00", "Charges | −7.50", "Allowance (negative: −3.00): +3.00"]))
  })

  it("says who owes whom, unless the type of the document is unknown", async () => {
    const xml = await cii()
    const owed = (type: string, due: string) => {
      const view = viewOf(parseXmlDocument(xml.replace(">380<", `>${type}<`).replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, `$1${due}`)) as never, "en")
      return [...view.payable, view.owed]
    }
    expect(owed("380", "100")).toEqual(["Amount due", "100.00 EUR", "The buyer owes the seller this amount."])
    expect(owed("380", "-100")).toEqual(["Amount due", "−100.00 EUR", "The amount due is negative: the seller owes the buyer 100.00 EUR."])
    expect(owed("381", "100")).toEqual(["Amount credited", "100.00 EUR", "The seller owes the buyer this amount."])
    expect(owed("381", "-100")).toEqual(["Amount credited", "−100.00 EUR", "The amount due is negative: the buyer owes the seller 100.00 EUR."])
    expect(owed("380", "-0.00")).toEqual(["Amount due", "0.00 EUR", ""])
    // The claim was sold, but it does not say to whom.
    expect(owed("393", "100")[2]).toBe("")
    // No claim, or not clear who pays.
    for (const type of ["325", "202", "382", "457", "458", "870"]) expect(owed(type, "100")[2], type).toBe("")
    expect(owed("999", "-100")).toEqual(["Amount due", "−100.00 EUR", ""])
  })

  it("does not say that the seller gets the money if the invoice names a payee", async () => {
    const xml = await cii({ ...minimal, payee: { name: "Acme Factoring AG" } } as unknown as typeof minimal)
    const owed = (s: string, language: "de" | "en") => viewOf(parseXmlDocument(s) as never, language).owed
    const negative = (s: string) => s.replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, "$1-100")
    const factored = xml.replace(">380<", ">393<")
    expect(owed(factored, "en")).toBe("The buyer owes this amount, to be paid to the payee named below.")
    expect(owed(factored, "de")).toBe("Der Käufer schuldet diesen Betrag, zu zahlen an den unten genannten Zahlungsempfänger.")
    expect(owed(negative(factored), "en")).toBe("The amount due is negative: the seller owes the buyer 100.00 EUR.")
    expect(owed(negative(xml.replace(">380<", ">381<")), "en")).toBe("The amount due is negative: the buyer owes 100.00 EUR, to be paid to the payee named below.")
  })

  it("draws a payee whose name is longer than a page", async () => {
    for (const count of [5, 83, 400]) {
      const name = Array.from({ length: count }, (_, i) => `Unit${i}`)
      const texts = (await drawn((await cii(minimal)).replace("<ram:SpecifiedTradeSettlementPaymentMeans>", `<ram:PayeeTradeParty><ram:Name>${name.join("\n")}</ram:Name></ram:PayeeTradeParty>$&`))).flat().map((p) => p.text)
      for (const unit of name) expect(texts, `${count} ${unit}`).toContain(unit)
      expect(texts).toContain("IBAN")
    }
  })

  it("shows the payee as missing if only details such as an address are known", async () => {
    const xml = await cii(minimal)
    const view = (type: string, details: string, language: "de" | "en" = "en", due = "100") => {
      const payee = details && `<ram:PayeeTradeParty>${details}</ram:PayeeTradeParty>`
      const changed = xml.replace(">380<", `>${type}<`).replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, `$1${due}`).replace("<ram:SpecifiedTradeSettlementPaymentMeans>", `${payee}$&`)
      const { owed, sections } = viewOf(parseXmlDocument(changed) as never, language)
      return [owed, sections[0]!.groups[0]!.filter(([label]) => label === LABELS[language].payee).map(([, value]) => value)]
    }
    const address = "<ram:PostalTradeAddress><ram:CityName>Köln</ram:CityName></ram:PostalTradeAddress>"
    const contact = "<ram:DefinedTradeContact><ram:PersonName>Erika</ram:PersonName></ram:DefinedTradeContact>"
    const tax = '<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE1</ram:ID></ram:SpecifiedTaxRegistration>'
    for (const details of [address, contact, tax]) {
      expect(view("380", details), details).toEqual(["", ["missing"]])
      expect(view("393", details, "de"), details).toEqual(["", ["fehlt"]])
      expect(view("381", details, "en", "-100"), details).toEqual(["", ["missing"]])
      // Nothing to pay for the buyer, so nobody is missing.
      expect(view("381", details), details).toEqual(["The seller owes the buyer this amount.", []])
      expect(view("380", details, "en", "0"), details).toEqual(["", []])
      expect(view("325", details), details).toEqual(["", []])
    }
    // A factored invoice has a payee, even if it says nothing about it.
    expect(view("393", "")).toEqual(["", ["missing"]])
    expect(view("380", "")).toEqual(["The buyer owes the seller this amount.", []])
    for (const identity of ["<ram:ID>P-4711</ram:ID>", "<ram:SpecifiedLegalOrganization><ram:ID>HRB 4711</ram:ID></ram:SpecifiedLegalOrganization>"]) expect(view("380", address + identity), identity).toEqual(["The buyer owes this amount, to be paid to the payee named below.", []])
  })

  it("does not call an amount paid if it may be VAT for the tax office", async () => {
    const italian = { postalCode: "00184", city: "Roma", country: "IT" }
    const xml = await cii({ ...minimal, prepaidAmount: "50.00", seller: { ...minimal.seller, address: italian }, buyer: { ...minimal.buyer, address: italian }, lines: [{ ...minimal.lines[0]!, vat: { category: "B", rate: 22 } }] } as unknown as typeof minimal)
    const totals = (s: string) => viewOf(parseXmlDocument(s) as never, "en").totals.slice(4)
    expect(totals(xml)).toEqual([[LABELS.en.splitVat, "−250.80"], [LABELS.en.prepaid, "−50.00"]])
    // The amount due contradicts it, or less was deducted than the VAT.
    expect(totals(xml.replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, "$111.00"))).toEqual([[LABELS.en.prepaidOrSplitVat, "−300.80"]])
    expect(totals(xml.replace(/(<ram:TotalPrepaidAmount[^>]*>)[^<]*/, "$150.00"))).toEqual([[LABELS.en.prepaidOrSplitVat, "−50.00"]])
  })

  it("shows a payee of whom only one detail is known", async () => {
    const xml = await cii(minimal)
    const address = "<ram:PostalTradeAddress><ram:CityName>Köln</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>"
    for (const [detail, shown] of [["<ram:ID>P-4711</ram:ID>", "P-4711"], ["<ram:SpecifiedLegalOrganization><ram:ID>HRB 4711</ram:ID></ram:SpecifiedLegalOrganization>", "HRB 4711"], [address, "Köln"], ["<ram:Name>Acme Factoring AG</ram:Name>", "Acme Factoring AG"]] as const) {
      const pages = await drawn(xml.replace("<ram:SpecifiedTradeSettlementPaymentMeans>", `<ram:PayeeTradeParty>${detail}</ram:PayeeTradeParty>$&`))
      const texts = pages.flat().map((p) => p.text)
      expect(texts.filter((s) => s.includes(shown)), detail).toHaveLength(1)
      expect(texts.filter((s) => s === "Payee"), detail).toHaveLength(detail === address ? 2 : 1) // and once as missing
    }
  })

  it("keeps the payee and each account together on one page", async () => {
    const accounts = [{ iban: "DE75512108001245126199", accountName: "Acme Factoring AG", bic: "SOLADEST600" }, { iban: "DE02120300000000202051", accountName: "Acme Factoring AG", bic: "BYLADEM1001" }]
    let apart = 0
    for (let count = 1; count <= 30; count++) {
      const xml = (await cii(minimal)).replace(/<ram:IncludedSupplyChainTradeLineItem>[^]*<\/ram:IncludedSupplyChainTradeLineItem>/, (line) => line.repeat(count))
      const means = (account: (typeof accounts)[number]) => `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${account.iban}</ram:IBANID><ram:AccountName>${account.accountName}</ram:AccountName></ram:PayeePartyCreditorFinancialAccount><ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${account.bic}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution></ram:SpecifiedTradeSettlementPaymentMeans>`
      const both = xml.replace(/<ram:SpecifiedTradeSettlementPaymentMeans>[^]*<\/ram:SpecifiedTradeSettlementPaymentMeans>/, `<ram:PayeeTradeParty><ram:Name>Acme Factoring AG</ram:Name></ram:PayeeTradeParty>${accounts.map((a) => means(a)).join("")}`)
      const pages = (await drawn(both)).map(rowsOf)
      const has = (row: string[], label: string, value?: string) => row[0] === label && (value === undefined || row[1] === value)
      const page = pages.find((p) => p.some((row) => has(row, "Payment")))!
      const start = page.findIndex((row) => has(row, "Payment"))
      expect(page.slice(start + 1, start + 6).map((row) => row[0]), `${count} lines`).toEqual(["Payee", "Payment method", "Account holder", "IBAN", "BIC"])
      expect(page[start + 1]![1]).toBe("Acme Factoring AG")
      const second = pages.find((p) => p.some((row) => has(row, "BIC", "BYLADEM1001")))!
      const end = second.findIndex((row) => has(row, "BIC", "BYLADEM1001"))
      expect(second.slice(end - 3, end + 1).map((row) => row[0]), `${count} lines`).toEqual(["Payment method", "Account holder", "IBAN", "BIC"])
      // On another page, the payee stands above the second account again. Its name is never an address.
      if (second !== page) {
        apart++
        expect(second.slice(0, end - 3), `${count} lines`).toEqual([["Payee", "Acme Factoring AG"]])
      }
      expect(pages.flat().filter((row) => row[1] === "Acme Factoring AG").map((row) => row[0])).toEqual(["Payee", "Account holder", ...(second === page ? [] : ["Payee"]), "Account holder"])
      // An explanation of any length goes on below the account.
      for (const [information, name] of [["Wire ".repeat(950), "Acme Factoring AG"], ["Wire", "Acme ".repeat(950)]] as const) {
        const long = (await drawn(both.replace("<ram:TypeCode>58</ram:TypeCode>", `$&<ram:Information>${information}</ram:Information>`).replace(/(<ram:AccountName>)[^<]*/, `$1${name}`))).map(rowsOf)
        const first = long.find((p) => p.some((row) => has(row, "Payment")))!
        const at = first.findIndex((row) => has(row, "Payment"))
        expect(first.slice(at + 1, at + (name.length > 200 ? 5 : 6)).map((row) => row[0])).toEqual(["Payee", "Payment method", ...(name.length > 200 ? [] : ["Account holder"]), "IBAN", "BIC"])
        expect(long.flat(2).join(" ").split(/\bWire\b/).length + long.flat(2).join(" ").split(/\bAcme\b/).length).toBeGreaterThan(950)
        // Below the payee, what goes on says what it is.
        for (const p of long) if (has(p[0]!, "Payee")) expect(p[1]![0], `${count} lines`).toMatch(/^(About the payment method|Account holder|Payment method)$/)
        // Wherever an account stands, the payee is on the same page above it.
        for (const p of long) {
          const iban = p.findIndex((row) => has(row, "IBAN"))
          if (iban >= 0) expect(p.slice(0, iban).some((row) => has(row, "Payee", "Acme Factoring AG"))).toBe(true)
        }
      }
    }
    expect(apart).toBeGreaterThan(1)
  })

  it("lets a long number of a line continue below, and keeps the prices on the page", async () => {
    const position = `1.${"2".repeat(110)}`
    const xml = (await cii(minimal)).replace(/(<ram:LineID>)[^<]*/, `$1${position}`)
    const shown = (await shownText((await createInvoicePdf(xml, { language: "en" })).pdf)).flat()
    const first = shown.filter((p) => /^[12.]+$/.test(p.text) && p.x < 70).map((p) => p.text)
    expect(first.length).toBeGreaterThan(3)
    expect(first.join("")).toContain(position)
    expect(Math.max(...shown.map((p) => p.x))).toBeLessThan(560)
  })

  it("keeps the amount due together with the totals", async () => {
    const adjustment = (reason: string) => ({ reason, amount: "1.00", vat: { category: "S", rate: 19 } }) as const
    for (let count = 1; count <= 40; count++) {
      const input = { ...minimal, lines: Array.from({ length: count }, () => minimal.lines[0]!), allowances: ["A", "B", "C"].map(adjustment), charges: ["D", "E"].map(adjustment), prepaidAmount: "50.00", roundingAmount: "0.01" }
      const pages = await shownText((await createInvoicePdf(await cii(input), { language: "en" })).pdf)
      const last = pages.find((p) => p.some((x) => x.text === "Amount due"))!.map((p) => p.text)
      expect(last, `${count} lines`).toEqual(expect.arrayContaining(["Sum of the lines", "Net total", "Total with VAT", "Rounding", "Amount due"]))
    }
  })

  it("numbers every page and repeats the headings of tables", async () => {
    const lines = Array.from({ length: 60 }, (_, i) => ({ ...minimal.lines[0]!, vat: { category: "S", rate: i + 1 } as const }))
    const pages = await shownText((await createInvoicePdf(await cii({ ...minimal, number: "RE-".repeat(100), lines }), { language: "en" })).pdf)
    pages.forEach((page, i) => expect(page.at(-1)!.text).toMatch(new RegExp(`^Invoice RE-RE-.*… · Page ${i + 1} of ${pages.length}$`)))
    const rates = pages.filter((page) => page.some((p) => /^\d+ %$/.test(p.text) && p.x < 70))
    expect(rates.length).toBeGreaterThan(1)
    for (const page of rates) expect(page.map((p) => p.text)).toContain("Taxable amount")
  })

  it("keeps characters apart that look the same", async () => {
    // Geist and other fonts have one glyph for both signs of a pair. Here the built-in font gets such a map.
    const font = (base64: string) => new Uint8Array(inflateSync(Buffer.from(base64, "base64")))
    const name = "µ μ Ω ω Α A"
    const [regular, bold] = [font(REGULAR), font(BOLD)].map((bytes) => {
      const { cmaps } = readTrueType(bytes)
      const glyph = cmaps.find((c) => c.platform === 3 && c.encoding === 1)!.glyph
      const same: Record<string, string> = { μ: "µ", Ω: "ω", Α: "A" }
      const count = 0x400
      const glyphs = Array.from({ length: count }, (_, code) => glyph((same[String.fromCharCode(code)] ?? String.fromCharCode(code)).charCodeAt(0)))
      // One table for Unicode with a plain list of glyphs (format 6).
      const words = [0, 1, 3, 1, 0, 12, 6, 10 + count * 2, 0, 0, count, ...glyphs]
      const out = new Uint8Array(bytes.length + words.length * 2)
      out.set(bytes)
      const view = new DataView(out.buffer)
      words.forEach((w, i) => view.setUint16(bytes.length + i * 2, w))
      const entry = text(bytes.subarray(0, 512)).indexOf("cmap")
      view.setUint32(entry + 8, bytes.length)
      view.setUint32(entry + 12, words.length * 2)
      return out
    }) as [Uint8Array, Uint8Array]
    const xml = await cii({ ...minimal, lines: [{ ...minimal.lines[0]!, name }] })
    for (const fonts of [undefined, { regular, bold }]) {
      const result = await createInvoicePdf(xml, { language: "en", ...(fonts ? { fonts } : {}) })
      expect(result.pdfa).toBe("PDF/A-3b")
      expect((await shownText(result.pdf)).flat().map((p) => p.text)).toContain(name)
    }
  })

  it("has a label of its own for everything that createInvoice writes", async () => {
    for (const input of [full, card, core, cash, directDebit]) {
      const { xml } = await createInvoice(input as typeof full, { syntax: "cii", validate: false, profile: "en16931" })
      const { lines, sections, labels } = viewOf(parseXmlDocument(xml) as never, "en")
      const others = sections.find((s) => s.title === labels.other)?.groups.flat().map(([label]) => label) ?? []
      expect([...others.filter((l) => !/^VAT \([A-Z]{3}\)$/.test(l)), ...lines.flatMap((l) => l.details.filter((d) => / – [A-Z][\w ]+: /.test(d)))]).toEqual([])
    }
  })

  it("shows elements it does not know", async () => {
    const xml = (await cii()).replace("</ram:SpecifiedTradeProduct>", "<ram:BrandName>ACME</ram:BrandName></ram:SpecifiedTradeProduct>").replace("</ram:ApplicableHeaderTradeAgreement>", "<ram:SomethingNew><ram:Name>Seven</ram:Name></ram:SomethingNew></ram:ApplicableHeaderTradeAgreement>")
    const view = viewOf(parseXmlDocument(xml) as never, "en")
    expect(view.lines[0]!.details).toContain("Specified Trade Product – Brand Name: ACME")
    expect(view.sections.at(-1)).toEqual({ title: "Further information", groups: [[["Something New – Name", "Seven"]]] })
  })

  it("continues long texts and tables on further pages", async () => {
    const pages = async (input: typeof minimal) => {
      const { pdf, pdfa } = await createInvoicePdf(await cii(input), { language: "de" })
      expect(pdfa).toBe("PDF/A-3b")
      return Number(/\/Count (\d+)/.exec(text(pdf))![1])
    }
    const line = minimal.lines[0]!
    expect(await pages(minimal)).toBe(1)
    expect(await pages({ ...minimal, lines: Array.from({ length: 200 }, () => line) })).toBeGreaterThan(4)
    expect(await pages({ ...minimal, lines: [{ ...line, description: "wort ".repeat(5000) }] })).toBeGreaterThan(4)
    expect(await pages({ ...minimal, notes: ["w".repeat(20_000)] })).toBeGreaterThan(2)
  })

  it("shows charges as charges, however the XML writes true", async () => {
    const xml = await cii(full)
    const view = (s: string) => JSON.stringify({ ...viewOf(parseXmlDocument(s) as never, "de"), labels: undefined })
    const numeric = xml.replaceAll("<udt:Indicator>true<", "<udt:Indicator>1<").replaceAll("<udt:Indicator>false<", "<udt:Indicator>0<")
    expect(numeric).not.toBe(xml)
    expect(view(numeric)).toBe(view(xml))
  })

  it("shows the letters of the official languages of Europe, and usual signs", async () => {
    const letters = [
      "äöüßẞ àâæçéèêëîïôœùûüÿ áíñóú¿¡ ãõ ìò ăâîșțşţ", // German, French, Spanish, Portuguese, Italian, Romanian
      "ąćęłńóśźż áčďéěíňóřšťúůýž ĺľŕô őű čćđšž ġħż", // Polish, Czech, Slovak, Hungarian, Croatian, Maltese
      "āčēģīķļņšūž ąčęėįšųūž õäöü åæø ðþý ŵŷ ŋŧ ğışİ ḃċḋḟṁṗṡṫ", // Baltic, Nordic, Welsh, Sami, Turkish, Irish
      "αβγδεζηθικλμνξοπρσςτυφχψω άέήίόύώϊϋΐΰ", // Greek
      "абвгдежзийклмнопрстуфхцчшщъыьэюя ѝђјљњћџ ґєії ў ѓќѕ", // Bulgarian, Russian, Serbian, Ukrainian, Belarusian, Macedonian
      "€£$§©®™°²³½¼µ‰–—‘’‚“”„«»‹›…•·×÷±−№",
    ].join(" ")
    const text = `${letters} ${letters.toUpperCase().normalize("NFC").replaceAll("\u0301", "")}`
    const { xml } = await createInvoice({ ...minimal, seller: { ...minimal.seller, name: text } }, { syntax: "cii", validate: false })
    expect((await createInvoicePdf(xml, { language: "en" })).pdfa).toBe("PDF/A-3b")
  })

  it("rejects characters it cannot show", async () => {
    for (const [name, character] of [["数量", "数 (U+6570)"], ["فاتورة", "ف (U+0641)"], ["🙂", "🙂 (U+1F642)"]] as const) { // prettier-ignore
      const error = (await fail(createInvoicePdf(await cii({ ...minimal, lines: [{ ...minimal.lines[0]!, name }] }), { language: "en" }))) as PdfInputError
      expect(error).toBeInstanceOf(PdfInputError)
      expect(error.reason).toBe("characters")
      expect(error.message).toContain(character)
    }
    // Decomposed and invisible ones are fine.
    await createInvoicePdf(await cii({ ...minimal, lines: [{ ...minimal.lines[0]!, name: "Gro\u0308\u00adße\u200b" }] }), { language: "en" })
  })

  it("takes other fonts and does not change them", async () => {
    const font = (base64: string) => Buffer.from(inflateSync(Buffer.from(base64, "base64")))
    const fonts = { regular: font(REGULAR), bold: font(BOLD) }
    const copy = Buffer.from(fonts.regular)
    const [own, builtIn] = [await createInvoicePdf(await cii(full), { language: "de", fonts, date }), await createInvoicePdf(await cii(full), { language: "de", date })]
    // Only the names of the fonts differ.
    expect(Math.abs(own.pdf.length - builtIn.pdf.length)).toBeLessThan(200)
    expect(fonts.regular.equals(copy)).toBe(true)
  })

  it("limits the size of the invoice, unless told otherwise", async () => {
    const pdf = await makePdf([])
    const xml = await cii()
    const large = xml.replace("</rsm:CrossIndustryInvoice>", `${"<a/>".repeat(1_500_000)}$&`)
    const both = (input: string, maxTags?: number) => [embedInvoice(pdf, input, { ...(maxTags === undefined ? {} : { maxTags }), date }), createInvoicePdf(input, { language: "de", ...(maxTags === undefined ? {} : { maxTags }), date })]
    for (const result of both(large)) expect(await fail(result)).toMatchObject({ name: "PdfInputError", reason: "size", message: expect.stringContaining("raise the limit with the option maxTags") })
    for (const result of both(xml, 10)) expect(await fail(result)).toMatchObject({ reason: "size", message: expect.stringContaining("more than 10 tags") })
    for (const result of both(xml, 0.5)) expect(await fail(result)).toBeInstanceOf(TypeError)
    for (const result of both(xml, 100_000)) expect((await result).pdfa).toBe("PDF/A-3b")
    const attachment = xml.replace("</rsm:CrossIndustryInvoice>", `<!--${"x".repeat(100 * 1024 * 1024)}-->$&`)
    expect(await fail(embedInvoice(pdf, attachment))).toMatchObject({ reason: "size", message: "The invoice is too large for a PDF: its XML has more than 100 MB." })
  })

  it("shows the price that applies, whatever other prices and VAT rates a line has", async () => {
    const xml = await cii()
    const tag = "NetPriceProductTradePrice"
    const price = (name: string, amount: string, type = "") => `<ram:${name}>${type && `<ram:TypeCode>${type}</ram:TypeCode>`}<ram:ChargeAmount>${amount}</ram:ChargeAmount></ram:${name}>`
    const applied = new RegExp(`<ram:${tag}>[^]*?</ram:${tag}>`).exec(xml)![0]
    const gross = "GrossPriceProductTradePrice"
    const others = [price(tag, "120.00", "AAK"), price(gross, "150.00", "AAL")]
    const expected = viewOf(parseXmlDocument(xml), "en").lines[0]!
    for (const prices of [[...others, applied], [applied, ...others]]) {
      const line = viewOf(parseXmlDocument(xml.replace(applied, prices.join(""))), "en").lines[0]!
      expect(line).toEqual({ ...expected, details: expect.anything() })
      expect(line.details).toEqual([...expected.details, "Unit price (AAK): 120.00", "Gross price (AAL): 150.00"])
    }
    const taxes = xml.replace(/<ram:ApplicableTradeTax>(?=(?:(?!<ram:ApplicableTradeTax>)[^])*?<ram:SpecifiedTradeSettlementLineMonetarySummation>)[^]*?<\/ram:ApplicableTradeTax>/, "$&<ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>7</ram:RateApplicablePercent></ram:ApplicableTradeTax>")
    expect(viewOf(parseXmlDocument(taxes), "en").lines[0]!.vat).toBe(`${expected.vat}\n7 %`)
  })

  it("keeps other taxes apart from VAT", async () => {
    const xml = await cii()
    const tax = (type: string, rate: string, amounts = "", name = "ApplicableTradeTax") => `<ram:${name}>${amounts && `<ram:CalculatedAmount>7.00</ram:CalculatedAmount>`}<ram:TypeCode>${type}</ram:TypeCode>${amounts}<ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:${name}>`
    const basis = "<ram:BasisAmount>100.00</ram:BasisAmount>"
    // The first tax of the first line, and the first one of the breakdown.
    const inLine = (taxes: string) => xml.replace(/(<ram:SpecifiedLineTradeSettlement>)[^]*?(<ram:SpecifiedTradeSettlementLineMonetarySummation>)/, (_, start: string, end: string) => start + taxes + end)
    const inHead = (taxes: string) => xml.replace(/(<ram:ApplicableHeaderTradeSettlement>(?:(?!<ram:ApplicableTradeTax>)[^])*)/, (start) => start + taxes)
    for (const [language, name, rest] of [["en", "Other tax (ENV)", "Taxable amount: 100.00, Tax amount: 7.00"], ["de", "Andere Steuer (ENV)", "Nettobetrag: 100,00, Steuerbetrag: 7,00"]] as const) {
      const view = (changed: string) => viewOf(parseXmlDocument(changed), language)
      const plain = view(inLine(tax("VAT", "19"))).lines[0]!
      expect(plain.vat).toBe("19 %")
      for (const taxes of [[tax("VAT", "19"), tax("ENV", "7")], [tax("ENV", "7"), tax("vat", "19")]]) {
        const line = view(inLine(taxes.join(""))).lines[0]!
        expect(line.vat).toBe("19 %")
        expect(line.details.filter((d) => !plain.details.includes(d))).toEqual([`${name}: 7 %`])
      }
      expect(view(inLine(tax("ENV", "7", basis))).lines[0]!.details).toContain(`${name}: 7 %, ${rest}`)

      // A rate that is not stated is not zero.
      const withoutRate = (type: string, code: string) => tax(type, "", basis).replace(/<ram:CategoryCode>.*<\/ram:RateApplicablePercent>/, `<ram:CategoryCode>${code}</ram:CategoryCode>`)
      expect(view(inLine(withoutRate("ENV", "B"))).lines[0]!.details).toContain(`${name}: B, ${rest}`)
      expect(view(inLine(withoutRate("VAT", "E"))).lines[0]!.vat).toBe("E")
      expect(view(inLine(tax("VAT", "0.00").replace(">S<", ">E<"))).lines[0]!.vat).toBe("0 % (E)")

      const before = view(xml)
      const after = view(inHead(tax("ENV", "7", basis)))
      const money = (s: string) => (language === "de" ? s.replace(".", ",") : s)
      expect(after.vat).toEqual([{ rate: "7 %", taxable: money("100.00"), tax: money("7.00"), reason: name }, ...before.vat])
      expect(after.sections).toEqual(before.sections)

      const charge = `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>true</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>5.00</ram:ActualAmount>${tax("ENV", "7", "", "CategoryTradeTax")}${tax("VAT", "19", "", "CategoryTradeTax")}</ram:SpecifiedTradeAllowanceCharge>`
      expect(view(inHead(charge)).adjustments.map((a) => a[1])).toContain(`${name}: 7 %, 19 %`)
    }
  })

  it("shows what a price is for, unless it is one of what is billed", async () => {
    const xml = await cii()
    const line = (basis: string, language: "de" | "en" = "en") => {
      const other = `<ram:NetPriceProductTradePrice><ram:TypeCode>AAK</ram:TypeCode><ram:ChargeAmount>120.00</ram:ChargeAmount>${basis}</ram:NetPriceProductTradePrice>`
      const changed = xml.replace(/<ram:NetPriceProductTradePrice>[^]*?<\/ram:NetPriceProductTradePrice>/, `<ram:NetPriceProductTradePrice><ram:ChargeAmount>95.00</ram:ChargeAmount>${basis}</ram:NetPriceProductTradePrice>${other}`).replace(/(<ram:BilledQuantity unitCode=")[^"]*/, "$1HUR")
      const { price, details } = viewOf(parseXmlDocument(changed), language).lines[0]!
      return [price, details.at(-1)]
    }
    const basis = (value: string, unit: string) => `<ram:BasisQuantity unitCode="${unit}">${value}</ram:BasisQuantity>`
    expect(line(basis("1.00", "HUR"))).toEqual(["95.00", "Unit price (AAK): 120.00"])
    expect(line("<ram:BasisQuantity>1</ram:BasisQuantity>")).toEqual(["95.00", "Unit price (AAK): 120.00"])
    expect(line(basis("1", "DAY"))).toEqual(["95.00\nper 1 day", "Unit price (AAK): 120.00 per 1 day"])
    expect(line(basis("1", "DAY"), "de")).toEqual(["95,00\nje 1 Tag", "Einzelpreis (AAK): 120,00 je 1 Tag"])
    expect(line(basis("2", "DAY"))).toEqual(["95.00\nper 2 days", "Unit price (AAK): 120.00 per 2 days"])
    const billed = (quantity: string, language: "de" | "en") => viewOf(parseXmlDocument(xml.replace(/<ram:BilledQuantity[^]*?<\/ram:BilledQuantity>/, `<ram:BilledQuantity unitCode="DAY">${quantity}</ram:BilledQuantity>`)), language).lines[0]!.quantity
    expect([billed("1.0", "en"), billed("-1", "en"), billed("-1", "de"), billed("-2", "en")]).toEqual(["1 day", "−1 day", "−1 Tag", "−2 days"])
    expect(line(basis("1", "XYZ"))).toEqual(["95.00\nper 1 XYZ", "Unit price (AAK): 120.00 per 1 XYZ"])
  })

  it("shows only the names of files that are attached to a line", async () => {
    const xml = await cii()
    const file = (length: number) => `<ram:AdditionalReferencedDocument><ram:IssuerAssignedID>A1</ram:IssuerAssignedID><ram:AttachmentBinaryObject mimeCode="application/pdf" filename="plan.pdf">${"QUFB".repeat(length)}</ram:AttachmentBinaryObject></ram:AdditionalReferencedDocument>`
    const attached = (length: number) => xml.replace("</ram:SpecifiedLineTradeAgreement>", `${file(length)}$&`)
    for (const language of ["de", "en"] as const) {
      const details = viewOf(parseXmlDocument(attached(10)), language).lines[0]!.details.join("\n")
      expect(details).toContain("plan.pdf")
      expect(details).not.toContain("QUFB")
    }
    expect((await createInvoicePdf(attached(1_500_000), { language: "de", date })).pdfa).toBe("PDF/A-3b")
  })

  it("says how an invoice of ZUGFeRD 2.0 gets into a PDF", async () => {
    const pdf = await makePdf([])
    const xml = await cii()
    for (const [old, current] of [["urn:zugferd.de:2p0:minimum", "MINIMUM"], ["urn:cen.eu:en16931:2017#conformant#urn:zugferd.de:2p0:extended", "EXTENDED"]] as const) {
      const invoice = xml.replace(XRECHNUNG, old)
      for (const result of [embedInvoice(pdf, invoice), createInvoicePdf(invoice, { language: "de" })]) expect(await fail(result)).toMatchObject({ reason: "xml", message: expect.stringContaining("write factur-x.eu:1p0 instead of zugferd.de:2p0") })
      expect((await embedInvoice(pdf, invoice.replace("zugferd.de:2p0", "factur-x.eu:1p0"))).profile).toBe(current)
    }
  })

  it("does not draw without end", { timeout: 60_000 }, async () => {
    const xml = await cii()
    const more = (content: string) => createInvoicePdf(xml.replace("</rsm:CrossIndustryInvoice>", `${content}$&`), { language: "de", date })
    expect(await fail(more("<a>1</a>".repeat(700_000)))).toMatchObject({ name: "PdfInputError", reason: "size", message: expect.stringContaining("more than 10,000 pages") })
    expect(await fail(more(`<a>${"a ".repeat(2_600_000)}</a>`))).toMatchObject({ name: "PdfInputError", reason: "size", message: expect.stringContaining("more than 5,000,000 characters") })
    // An attachment is not drawn.
    const attached = xml.replace("</ram:ApplicableHeaderTradeAgreement>", `<ram:AdditionalReferencedDocument><ram:IssuerAssignedID>A1</ram:IssuerAssignedID><ram:TypeCode>916</ram:TypeCode><ram:AttachmentBinaryObject mimeCode="application/pdf" filename="a.pdf">${"QUFB".repeat(1_500_000)}</ram:AttachmentBinaryObject></ram:AdditionalReferencedDocument>$&`)
    expect(attached.length).toBeGreaterThan(6_000_000)
    expect((await createInvoicePdf(attached, { language: "de", date })).pdf.length).toBeGreaterThan(0)
    // Before anything is changed in it, which can take many times as much memory.
    const terms = (count: number, length: number) => `<ram:Description>${"#SKONTO#TAGE=14#PROZENT=2.00#".repeat(length / 29)}</ram:Description>`.repeat(count)
    const long = {
      iban: xml.replace(/(<ram:IBANID>)[^<]*/, (_, tag: string) => tag + "a ".repeat(45_000_000)),
      terms: xml.replace(/<ram:SpecifiedTradePaymentTerms>/, (tag) => tag + terms(1, 90_000_000)),
      "terms in parts": xml.replace(/<ram:SpecifiedTradePaymentTerms>/, (tag) => tag + terms(20, 4_500_000)),
    }
    for (const [name, invoice] of Object.entries(long)) {
      expect(invoice.length, name).toBeGreaterThan(80_000_000)
      expect(await fail(createInvoicePdf(invoice, { language: "de", date })), name).toMatchObject({ name: "PdfInputError", reason: "size", message: expect.stringContaining("more than 5,000,000 characters") })
    }
  })

  it("does not take a damaged font for an embedded one", () => {
    const font = new Uint8Array(inflateSync(Buffer.from(REGULAR, "base64")))
    const open = () => checkTrueType(readTrueType(font))
    expect(open).not.toThrow()
    const { tables, view } = readTrueType(font)
    view.setUint16(tables.get("maxp")!.offset + 4, 60_000) // more glyphs than the file has
    expect(open).toThrow("loca")
  })

  it("names a font that is damaged", async () => {
    const good = new Uint8Array(inflateSync(Buffer.from(REGULAR, "base64")))
    const xml = await cii()
    const change = (edit: (view: DataView, table: (name: string) => { offset: number; entry: number }) => void) => {
      const font = Uint8Array.from(good)
      const view = new DataView(font.buffer)
      edit(view, (name) => {
        const entry = Buffer.from(font).indexOf(name)
        return { entry, offset: view.getUint32(entry + 8) }
      })
      return font
    }
    const { tables, view, cmaps } = readTrueType(good)
    const e = cmaps[0]!.glyph("e".charCodeAt(0))
    const long = view.getInt16(tables.get("head")!.offset + 50) === 1
    const place = tables.get("glyf")!.offset + (long ? view.getUint32(tables.get("loca")!.offset + e * 4) : view.getUint16(tables.get("loca")!.offset + e * 2) * 2)
    const damaged = {
      ...Object.fromEntries(["head", "hhea", "maxp"].map((name) => [`short ${name}`, change((v, table) => v.setUint32(table(name).entry + 12, 1))])),
      "part that is missing": change((v) => (v.setInt16(place, -1), v.setUint16(place + 10, 0), v.setUint16(place + 12, 0xffff))),
      "parts without end": change((v) => { for (let o = 0; o < 400; o += 2) v.setUint16(place + o, 0xffe0) }), // prettier-ignore
    }
    for (const [name, font] of Object.entries(damaged)) {
      const error = await fail(createInvoicePdf(xml, { language: "de", fonts: { regular: font, bold: good } }))
      expect(error, name).toBeInstanceOf(TypeError)
      expect((error as Error).message, name).toContain("fonts.regular is not a TrueType font")
      expect(((await fail(createInvoicePdf(xml, { language: "de", fonts: { regular: good, bold: font } }))) as Error).message, name).toContain("fonts.bold is not")
    }
  })

  it("needs a language and usable fonts", async () => {
    const xml = await cii()
    await expect(createInvoicePdf(xml, {} as never)).rejects.toThrow('"de" or "en"')
    await expect(createInvoicePdf(xml, { language: "de", fonts: { regular: new Uint8Array(10), bold: new Uint8Array(10) } })).rejects.toThrow("fonts.regular is not a TrueType font")
  })
})

