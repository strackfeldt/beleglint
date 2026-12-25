// Invoices with large attachments. The schema check of libxml2 stops at texts of 10 MB, unless it is told not to have
// any limits. So each of those that it then no longer has is tested here, together with a large attachment.
import { readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { createInvoice } from "../src/create.ts"
import { validate } from "../src/index.ts"
import { parseInput } from "../src/input.ts"
import { createInvoicePdf, embedInvoice, PdfInputError } from "../src/pdf.ts"
import { extractInvoiceFromPdf } from "../src/pdf/extract.ts"
import { readInvoice } from "../src/read.ts"
import { full } from "./helpers/invoices.ts"

const MB = 1024 * 1024
const CONTENT = /(<(?:cbc:EmbeddedDocumentBinaryObject|ram:AttachmentBinaryObject)[^>]*>)[^<]*/
const attachment = "QUJD".repeat(3 * MB)
/** An element that is not allowed there. Only libxml2 can say so. */
const wrong = (xml: string, more = "<x/>") => xml.replace(/<\/(\w+:)?(Invoice|CrossIndustryInvoice)>\s*$/, (end) => more + end)

describe("large attachments", { timeout: 60_000 }, () => {
  let [ubl, cii] = ["", ""]
  beforeAll(async () => {
    const make = async (syntax: "ubl" | "cii") => (await createInvoice(full, { syntax })).xml.replace(CONTENT, (_, start: string) => start + attachment)
    ;[ubl, cii] = [await make("ubl"), await make("cii")]
    for (const xml of [ubl, cii]) expect(xml.length).toBeGreaterThan(12 * MB)
  })

  it("are valid", async () => {
    const lines = ubl.replace(attachment, attachment.replace(/.{76}/g, "$&\r\n"))
    const cdata = ubl.replace(attachment, `<![CDATA[${attachment}]]>`)
    for (const xml of [ubl, cii, lines, cdata]) expect((await validate(xml)).valid).toBe(true)
    // libxml2 has to read this one.
    const utf16 = Buffer.from(`\ufeff${ubl.replace(/encoding="[^"]*"/, 'encoding="UTF-16"')}`, "utf16le")
    expect((await validate(utf16)).valid).toBe(true)
  })

  it("get the usual findings", async () => {
    for (const xml of [ubl, cii]) {
      const { valid, findings } = await validate(wrong(xml))
      expect([valid, findings.map((f) => f.ruleId)]).toEqual([false, ["XSD"]])
      expect(findings[0]!.message).toMatch(/^Element '.*x': This element is not expected\./)
    }
    const amount = ubl.replace(/(<cbc:PayableAmount[^>]*>)[^<]*/, "$11.00")
    expect((await validate(amount)).findings.map((f) => f.ruleId)).toContain("BR-CO-16")
    const damaged = ubl.replace(attachment, attachment.slice(1))
    const { findings } = await validate(damaged)
    expect(findings.map((f) => f.ruleId)).toContain("XSD")
    expect(Math.max(...findings.map((f) => f.message.length))).toBeLessThan(1100)
  })

  it("can be read, and put into a PDF", async () => {
    expect((await readInvoice(ubl)).invoice).toBeDefined()
    const drawn = await createInvoicePdf(cii, { language: "en" })
    const embedded = await embedInvoice(readFileSync(new URL("fixtures/pdf/fpdf2.pdf", import.meta.url)), cii)
    for (const { pdf, pdfa } of [drawn, embedded]) {
      expect(pdfa).toBe("PDF/A-3b")
      expect((await validate(pdf)).valid).toBe(true)
      const extracted = await extractInvoiceFromPdf(pdf)
      expect(extracted.ok && Buffer.from(extracted.value.bytes).equals(Buffer.from(cii))).toBe(true)
    }
  })

  it.each<readonly [string, (xml: string) => string, string]>([
    ["nesting", (xml) => wrong(xml, "<x>".repeat(256) + "</x>".repeat(256)), "XML limit exceeded: elements are nested more than 256 levels deep"],
    ["names", (xml) => wrong(xml, `<${"n".repeat(10_001)}/>`), "XML limit exceeded: a name or namespace has more than 10,000 characters"],
    ["entities", (xml) => wrong(xml, "<x>&b;</x>").replace(/<(ubl:|rsm:)?(Invoice|CrossIndustryInvoice)\b/, '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>$&'), "unsupported XML: DOCTYPE declarations are not supported"],
    ["tags", (xml) => wrong(xml, "<x/>".repeat(1_500_000)), "the invoice is too large: it has more than 1,500,000 tags and attributes"],
    ["references", (xml) => wrong(xml, `<x>${"&amp;".repeat(1_500_000)}</x>`), "the invoice is too large: it has more than 1,500,000 tags and attributes"],
    ["CDATA sections", (xml) => wrong(xml, `<x>${"<![CDATA[]]>".repeat(1_500_000)}</x>`), "the invoice is too large: it has more than 1,500,000 tags and attributes"],
    ["comments inside a text", (xml) => xml.replace(attachment, attachment + "<!---->A".repeat(10_000)), "XML limit exceeded: a long text has very many comments"],
  ])("do not lift the limit of %s", async (_, change, error) => {
    for (const xml of [ubl, cii]) {
      const changed = change(xml)
      expect(changed.length).toBeGreaterThan(xml.length)
      await expect(validate(changed)).rejects.toThrow(error)
    }
  })

  it("may have some comments inside", async () => {
    const some = ubl.replace(attachment, attachment + "<!-- a -->QUJD<?b c?>".repeat(100))
    expect((await validate(some)).valid).toBe(true)
  })

  it("have a limit, which the error names", async () => {
    const bytes = new Uint8Array(250 * MB + 1)
    expect(parseInput(bytes)).toEqual({ ok: false, error: "the invoice is too large: its XML has more than 250 MB", tooLarge: true })
    // A PDF reader of beleglint could not read it again.
    const error = await createInvoicePdf(cii.replace(attachment, () => "QUJD".repeat(26 * MB)), { language: "en" }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PdfInputError)
    expect(error).toMatchObject({ reason: "size", message: "The XML of the invoice has more than 100 MB, which is too large for a PDF." })
  })
})
