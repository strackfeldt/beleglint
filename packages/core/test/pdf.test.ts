// ZUGFeRD PDFs. test/pdf-verapdf.test.ts has veraPDF confirm what these files claim.
import { readFileSync } from "node:fs"
import { inflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { createInvoice } from "../src/create.ts"
import { CREDIT_NOTE_CODES, INVOICE_CODES } from "../src/create/codes.ts"
import { validate } from "../src/index.ts"
import { createInvoicePdf, embedInvoice, PdfConformanceError, PdfInputError } from "../src/pdf.ts"
import { extractInvoiceFromPdf, listAttachments } from "../src/pdf/extract.ts"
import { checkTrueType, readTrueType } from "../src/pdf/font-programs.ts"
import { LABELS } from "../src/pdf/labels.ts"
import { BOLD, REGULAR } from "../src/pdf/noto-sans.ts"
import { viewOf } from "../src/pdf/view.ts"
import { PdfDocument } from "../src/pdf/document.ts"
import { type Element, parseXmlDocument } from "../src/xml.ts"
import { card, cash, core, directDebit, full, minimal, randomCoreInvoice, randomInvoice } from "./helpers/invoices.ts"
import { makePdf, shownText } from "./helpers/pdf.ts"
import { CASES, pdfOf } from "./helpers/pdf-cases.ts"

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

  it("keeps the last readable version of a page that an update has damaged", async () => {
    const old = Buffer.from(await makePdf([])).toString("latin1")
    const start = /startxref\n(\d+)/.exec(old)![1]!
    const damaged = "3 0 obj\n<< /Type /Page /Parent 2 0 R /Bad 1 2 >>\nendobj\n"
    const update = `${old}${damaged}xref\n3 1\n${String(old.length).padStart(10, "0")} 00000 n \ntrailer\n<< /Size 9 /Root 1 0 R /Prev ${start} >>\nstartxref\n${old.length + damaged.length}\n%%EOF\n`
    const { pdf } = await embedInvoice(Buffer.from(update, "latin1"), await cii())
    expect(text(pdf)).toContain("<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842]")
    expect(text(pdf)).not.toContain("/Bad")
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
      expect(new PdfDocument(objects, new Map()).add(null).num).toBe(1_000_001)
    })

    it("accepts CMYK colours with their profile", async () => {
      const profile = new Uint8Array(132)
      profile.set([2], 8)
      profile.set(new TextEncoder().encode("prtrCMYKLab "), 12)
      profile.set(new TextEncoder().encode("acsp"), 36)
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
    const expected = (name: string, value: string, parent: string, amounts: string): string | undefined => {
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
      // A price for one piece.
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
      if (name === "unitCode") return labels.units[value] ?? value
      if (name === "schemeID") return ({ "0088": "GLN", "0060": "D-U-N-S", "0204": "Leitweg-ID", "0160": "GTIN" } as Record<string, string>)[value] ?? value
      const discount = /#SKONTO#TAGE=(\d+)#PROZENT=(\d+)/.exec(value)
      if (discount) return labels.skonto(discount[2]!, discount[1]!)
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
        const text = value.trim() && expected(name, value.trim(), parent, amounts)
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

  it("never breaks an amount", async () => {
    const line = minimal.lines[0]!
    for (const [quantity, unitPrice] of [["1", "12345678901234.56"], ["123456789.1234", "98765432109876.5432"], ["1", `${"9".repeat(60)}.99`]] as const) {
      const xml = await cii({ ...minimal, lines: [{ ...line, quantity, unitPrice }], allowances: [{ reason: "Rabatt", percent: 5, baseAmount: "12345678901234.56", vat: { category: "S", rate: 19 } }] })
      const view = viewOf(parseXmlDocument(xml) as never, "en")
      const shown = (await shownText((await createInvoicePdf(xml, { language: "en" })).pdf)).flat()
      const amounts = [view.lines[0]!.price, view.lines[0]!.amount, view.lines[0]!.quantity.split(" ")[0]!, view.payable[1].split(" ")[0]!, ...view.totals.map(([, s]) => s), ...view.vat.flatMap((g) => [g.taxable, g.tax]), "12,345,678,901,234.56"]
      for (const amount of amounts) expect(shown.some((p) => p.text.replace(/,$/, "").split(/,? /).includes(amount)), amount).toBe(true)
    }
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
      const others = sections.find((s) => s.title === labels.other)?.pairs.map(([label]) => label) ?? []
      expect([...others.filter((l) => !/^VAT \([A-Z]{3}\)$/.test(l)), ...lines.flatMap((l) => l.details.filter((d) => / – [A-Z][\w ]+: /.test(d)))]).toEqual([])
    }
  })

  it("shows elements it does not know", async () => {
    const xml = (await cii()).replace("</ram:SpecifiedTradeProduct>", "<ram:BrandName>ACME</ram:BrandName></ram:SpecifiedTradeProduct>").replace("</ram:ApplicableHeaderTradeAgreement>", "<ram:SomethingNew><ram:Name>Seven</ram:Name></ram:SomethingNew></ram:ApplicableHeaderTradeAgreement>")
    const view = viewOf(parseXmlDocument(xml) as never, "en")
    expect(view.lines[0]!.details).toContain("Specified Trade Product – Brand Name: ACME")
    expect(view.sections.at(-1)).toEqual({ title: "Further information", pairs: [["Something New – Name", "Seven"]] })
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

  it("does not take a damaged font for an embedded one", () => {
    const font = new Uint8Array(inflateSync(Buffer.from(REGULAR, "base64")))
    const open = () => checkTrueType(readTrueType(font))
    expect(open).not.toThrow()
    const { tables, view } = readTrueType(font)
    view.setUint16(tables.get("maxp")!.offset + 4, 60_000) // more glyphs than the file has
    expect(open).toThrow("loca")
  })

  it("needs a language and usable fonts", async () => {
    const xml = await cii()
    await expect(createInvoicePdf(xml, {} as never)).rejects.toThrow('"de" or "en"')
    await expect(createInvoicePdf(xml, { language: "de", fonts: { regular: new Uint8Array(10), bold: new Uint8Array(10) } })).rejects.toThrow("fonts.regular is not a TrueType font")
  })
})

