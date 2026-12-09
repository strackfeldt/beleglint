import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createValidator, customRuleSet, validate } from "../src/index.ts"
import { extractInvoiceFromPdf } from "../src/pdf/extract.ts"
import { evaluateXPath } from "../src/xpath.ts"
import { makePdf } from "./helpers/pdf.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const xr = fixture("xrechnung.cii.xml")
const en = fixture("en16931.ubl.xml")

describe("decimal arithmetic (patched fontoxpath)", () => {
  const num = (expr: string) => String(evaluateXPath(`string(${expr})`, null))
  it("adds xs:decimal exactly", () => {
    expect(num("xs:decimal('0.1') + xs:decimal('0.2') = xs:decimal('0.3')")).toBe("true")
    expect(num("xs:decimal('1.15') * 100")).toBe("115")
    expect(num("xs:decimal('19.99') - xs:decimal('0.01')")).toBe("19.98")
  })
  it("sums and averages decimals exactly", () => {
    expect(num("sum((xs:decimal('0.1'), xs:decimal('0.2'), xs:decimal('0.3'))) = xs:decimal('0.6')")).toBe("true")
    expect(num("avg((xs:decimal('0.1'), xs:decimal('0.2')))")).toBe("0.15")
  })
  it("divides decimals", () => {
    expect(num("xs:decimal('1') div xs:decimal('4')")).toBe("0.25")
  })
})

describe("validate()", () => {
  it("accepts a valid XRechnung CII invoice and selects the KoSIT rule set", async () => {
    const r = await validate(xr)
    expect(r.valid).toBe(true)
    expect(r.complete).toBe(true)
    expect(r.ruleSet?.id).toBe("xrechnung-cii")
    expect(r.document.syntax).toBe("cii")
  })

  it("prefers the KoSIT-verified EN 16931 release by default; others on request", async () => {
    const r = await validate(en)
    expect(r.valid).toBe(true)
    expect(r.ruleSet?.version).toMatch(/\+kosit\./)
    const r2 = await validate(en, { ruleSet: "en16931-ubl-invoice@1.3.17" })
    expect(r2.ruleSet?.version).toBe("1.3.17")
  })

  it("reports a broken total with its rule id", async () => {
    const broken = new TextDecoder().decode(en).replace(/(<cbc:PayableAmount currencyID="EUR">)[^<]*/, "$19999.99")
    const r = await validate(broken)
    expect(r.valid).toBe(false)
    expect(r.findings.map((f) => f.ruleId)).toContain("BR-CO-16")
  })

  it("rejects XSD-invalid input and skips Schematron (KoSIT behaviour)", async () => {
    const broken = new TextDecoder().decode(en).replace("<cbc:ID>", "<cbc:Bogus/><cbc:ID>")
    const r = await validate(broken)
    expect(r.valid).toBe(false)
    expect(r.findings.some((f) => f.ruleId === "XSD")).toBe(true)
    expect(r.steps.filter((s) => s.kind === "schematron").every((s) => s.status === "skipped")).toBe(true)
  })

  it("treats a document matching several KoSIT scenarios as ambiguous (like KoSIT)", async () => {
    const two = new TextDecoder()
      .decode(xr)
      .replace(
        /(<ram:GuidelineSpecifiedDocumentContextParameter>.*?<\/ram:GuidelineSpecifiedDocumentContextParameter>)/,
        "$1<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>",
      )
    await expect(validate(two)).rejects.toThrow(/ambiguous/)
  })

  it("fails on non-XML input", async () => {
    await expect(validate("not xml")).rejects.toThrow()
  })
})

describe("custom rule sets", () => {
  const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
    <ns prefix="cbc" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"/>
    <let name="max" value="1000"/>
    <pattern><rule context="/*">
      <assert id="ACME-01" flag="warning" test="number(//cbc:PayableAmount) le $max">Payable amount <value-of select="//cbc:PayableAmount"/> exceeds <value-of select="$max"/></assert>
    </rule></pattern></schema>`
  const v = createValidator({ customRuleSets: [customRuleSet({ id: "acme", syntax: "ubl-invoice", schematron: { "acme.sch": sch } })] })
  it("matches attribute contexts, first matching rule per pattern wins", async () => {
    const attrSch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
      <ns prefix="cbc" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"/>
      <pattern>
        <rule context="cbc:PayableAmount/@currencyID"><assert id="ATTR-01" test="false()">attr <value-of select="."/></assert></rule>
        <rule context="@currencyID"><assert id="ATTR-02" test="false()">shadowed for PayableAmount</assert></rule>
      </pattern></schema>`
    const v2 = createValidator({ customRuleSets: [customRuleSet({ id: "attr", syntax: "ubl-invoice", schematron: { "a.sch": attrSch } })] })
    const r = await v2.validate(en, { ruleSet: "attr" })
    const ids = r.findings.map((f) => f.ruleId)
    expect(ids.filter((i) => i === "ATTR-01")).toHaveLength(1)
    expect(r.findings.find((f) => f.ruleId === "ATTR-01")?.message).toBe("attr EUR")
    // every other currencyID attribute falls through to the second rule
    expect(ids.filter((i) => i === "ATTR-02").length).toBeGreaterThan(1)
  })

  it("runs on request and renders messages", async () => {
    const r = await v.validate(en, { ruleSet: "acme" })
    expect(r.ruleSet?.id).toBe("acme")
    const f = r.findings.find((x) => x.ruleId === "ACME-01")
    expect(f?.severity).toBe("warning")
    expect(f?.message).toContain("exceeds 1000")
    expect(r.valid).toBe(true) // warnings do not invalidate
  })
})

describe("PDF extraction", () => {
  for (const compress of [false, true])
    it(`extracts factur-x.xml (compress=${compress})`, async () => {
      const pdf = await makePdf([{ name: "logo.xml", bytes: new TextEncoder().encode("<logo/>") }, { name: "factur-x.xml", bytes: xr }], { compress })
      const r = await extractInvoiceFromPdf(pdf)
      expect(r.ok).toBe(true)
      if (r.ok) {
        expect(r.value.name).toBe("factur-x.xml")
        expect(new TextDecoder().decode(r.value.bytes)).toBe(new TextDecoder().decode(xr))
        expect(r.value.attachments).toEqual(["logo.xml", "factur-x.xml"])
      }
    })

  it("recovers from a broken xref table by scanning", async () => {
    const pdf = await makePdf([{ name: "factur-x.xml", bytes: xr }], { compress: true, brokenXref: true })
    const r = await extractInvoiceFromPdf(pdf)
    expect(r.ok).toBe(true)
  })

  it("explains a PDF without attachments", async () => {
    const r = await extractInvoiceFromPdf(await makePdf([]))
    expect(r).toEqual({ ok: false, error: expect.stringContaining("no embedded files") })
  })

  it("validates a PDF end to end", async () => {
    const r = await validate(await makePdf([{ name: "factur-x.xml", bytes: xr }], { compress: true }))
    expect(r.document.source).toBe("pdf")
    expect(r.document.attachment).toBe("factur-x.xml")
    expect(r.valid).toBe(true)
  })
})
