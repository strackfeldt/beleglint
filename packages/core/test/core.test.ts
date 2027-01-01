import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createRequire } from "node:module"
import { Cause, Effect, Exit, Schema } from "effect"
import { describe, expect, it } from "vitest"
import * as Beleglint from "../src/effect.ts"
import * as Read from "../src/read.ts"
import { createValidator, customRuleSet, rulesFromMemory, validate } from "../src/index.ts"
import { extractInvoiceFromPdf } from "../src/pdf/extract.ts"
import { evaluateXPath } from "../src/xpath.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { pickVersion } from "../src/select.ts"
import { ERRATA } from "../src/schematron/errata.ts"
import { readManifest } from "../src/manifest.ts"
import { decodeManifest, Manifest as ManifestSchema } from "../src/model.ts"
import type { Manifest } from "../src/types.ts"
import { makePdf } from "./helpers/pdf.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const xr = fixture("xrechnung.cii.xml")
const en = fixture("en16931.ubl.xml")

describe("beleglint/effect and beleglint/read", () => {
  // Whatever is here cannot change without breaking someone's code. Parts of the engine belong in internals.ts.
  it("exports only what is meant to stay", () => {
    expect(Object.keys(Beleglint).sort()).toEqual([
      "InputError",
      "InvoiceInputError",
      "InvoiceRejectedError",
      "NoMatchingRuleSet",
      "RuleFileError",
      "RuleFiles",
      "RuleSetCompileError",
      "RuleSetNotFound",
      "Validator",
      "calculateTotals",
      "createInvoice",
      "formatPath",
      "readInvoice",
    ])
    expect(Object.keys(Read).sort()).toEqual(["InputError", "compareInvoices", "extractInvoiceFromPdf", "listAttachments", "readInvoice"])
  })
})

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
  it("asks for the manifest again after it could not be loaded, and only then", async () => {
    const dir = dirname(createRequire(import.meta.url).resolve("@beleglint/rules/manifest.json"))
    let requests = 0
    const v = createValidator({
      rules: {
        manifest: async () => {
          if (++requests === 1) throw new Error("offline")
          return JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"))
        },
        file: async (path) => readFileSync(join(dir, "data", path)),
      },
    })
    const first = await Promise.allSettled([v.validate(xr), v.validate(xr)])
    expect(first.map((r) => r.status)).toEqual(["rejected", "rejected"])
    expect(requests).toBe(1)
    expect((await v.validate(xr)).valid).toBe(true)
    await v.validate(xr)
    expect(requests).toBe(2)
  })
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

  it.each(["Z", "O"])("checks the VAT category before casting the charge indicator in BR-%s-08", async (category) => {
    // Issue #5. Change the breakdown and remove the first header charge's indicator.
    const header = "<ram:ApplicableHeaderTradeSettlement>"
    const [before, settlement] = new TextDecoder().decode(xr).split(header)
    const invoice = before + header + settlement!
      .replace("<ram:CategoryCode>AE", `<ram:CategoryCode>${category}`)
      .replace("<ram:ChargeIndicator><udt:Indicator>true</udt:Indicator></ram:ChargeIndicator>", "")
    const unrelated = await validate(invoice)
    expect(unrelated.complete).toBe(true)
    expect(unrelated.findings.map((f) => f.ruleId)).toContain("CII-SR-463")

    const matching = await validate(invoice.replace(
      "<ram:CategoryTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>AE",
      `<ram:CategoryTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${category}`,
    ))
    expect(matching.problems).toContainEqual(expect.objectContaining({ ruleId: `BR-${category}-08`, error: expect.stringContaining("XPTY0004") }))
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

  it("reads the encoding from the XML declaration only", async () => {
    const xml = new TextDecoder().decode(en).replace(/^<\?xml.*?\?>/, '<?xml-stylesheet href="a.xsl" encoding="windows-1252"?>').replace(/(<cbc:Note>|<cbc:Name>)/, "$1ü")
    expect(xml).toContain("ü")
    expect((await validate(Buffer.from(xml, "utf8"))).valid).toBe(true)
    await expect(validate(Buffer.from(xml, "latin1"))).rejects.toThrow(/decode/)
  })

  it("fails on non-XML input", async () => {
    await expect(validate("not xml")).rejects.toThrow()
  })
})

describe("ZUGFeRD profiles", () => {
  const rules = new URL("../../rules/", import.meta.url)
  const manifest = readManifest(JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")))!
  /** An invoice with what MINIMUM requires, and with more for the larger profiles. */
  const invoice = (guideline: string, { basis = "", settlement = "", lines = "" } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${guideline}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
<rsm:ExchangedDocument><ram:ID>1</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20270110</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>${lines}
<ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>Seller</ram:Name><ram:PostalTradeAddress><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty><ram:BuyerTradeParty><ram:Name>Buyer</ram:Name>${settlement && "<ram:PostalTradeAddress><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>"}</ram:BuyerTradeParty></ram:ApplicableHeaderTradeAgreement>
<ram:ApplicableHeaderTradeDelivery>${settlement && '<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">20270110</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>'}</ram:ApplicableHeaderTradeDelivery>
<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${settlement}<ram:SpecifiedTradeSettlementHeaderMonetarySummation>${basis}<ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">19.00</ram:TaxTotalAmount><ram:GrandTotalAmount>119.00</ram:GrandTotalAmount><ram:DuePayableAmount>119.00</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement>
</rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`
  const tax = "<ram:ApplicableTradeTax><ram:CalculatedAmount>19.00</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>100.00</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradePaymentTerms><ram:Description>30 days</ram:Description></ram:SpecifiedTradePaymentTerms>"
  const header = { settlement: tax, basis: "<ram:LineTotalAmount>100.00</ram:LineTotalAmount>" }
  const line = `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>Item</ram:Name></ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>100.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">1</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>`
  const profiles = {
    minimum: [["urn:factur-x.eu:1p0:minimum", "urn:zugferd.de:2p0:minimum"], {}],
    "basic-wl": [["urn:factur-x.eu:1p0:basicwl", "urn:zugferd.de:2p0:basicwl"], header],
    basic: [["urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic", "urn:cen.eu:en16931:2017#compliant#urn:zugferd.de:2p0:basic"], { ...header, lines: line }],
    extended: [["urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended", "urn:cen.eu:en16931:2017#conformant#urn:zugferd.de:2p0:extended"], { ...header, lines: line }],
  } as const
  const cases = Object.entries(profiles).flatMap(([name, [ids, content]]) => ids.map((id) => [id, name, content] as const))

  it.each(cases)("checks %s with the rules of %s", async (id, name, content) => {
    const xml = invoice(id, content)
    const r = await validate(xml)
    expect(r.findings).toEqual([])
    expect([r.valid, r.complete, r.ruleSet?.id]).toEqual([true, true, `zugferd-${name}`])
    expect(r.document.profile).toBe(`ZUGFeRD/Factur-X ${name.replace("-", " ").toUpperCase()}`)
    // Both are looked up in the code lists.
    const broken = await validate(xml.replace(">EUR<", ">EUX<").replace('format="102"', 'format="999"'))
    expect(broken.valid).toBe(false)
    expect(broken.findings.filter((f) => f.ruleId.startsWith("FX-SCH-A-")).length).toBeGreaterThan(1)
  })

  it("does not allow white space where the schema of MINIMUM wants nothing", async () => {
    const [[id]] = profiles.minimum
    const withDelivery = async (content: string) => (await validate(invoice(id).replace("</ram:ApplicableHeaderTradeDelivery>", `${content}$&`))).findings.map((f) => f.ruleId)
    for (const nothing of ["", "<!-- none -->", "<?none?>", "<![CDATA[]]>"]) expect(await withDelivery(nothing)).toEqual([])
    for (const something of [" ", "\n", "&#32;", "<![CDATA[ ]]>", "x"]) expect(await withDelivery(something)).toEqual(["XSD"])
  })

  it("applies the tolerance of EXTENDED, and no more", async () => {
    const [[id], content] = profiles.extended
    const withBasis = async (amount: string) => (await validate(invoice(id, content).replace("<ram:BasisAmount>100.00", `<ram:BasisAmount>${amount}`))).findings.map((f) => f.ruleId)
    expect(await withBasis("100.01")).not.toContain("BR-FXEXT-S-08b")
    expect(await withBasis("100.02")).toContain("BR-FXEXT-S-08b")
  })

  it("counts the length of a code like the reference", async () => {
    const [[id], content] = profiles.extended
    const withUnit = async (unit: string) => (await validate(invoice(id, content).replace("<ram:Description>30 days</ram:Description>", `$&<ram:ApplicableTradePaymentPenaltyTerms><ram:BasisPeriodMeasure unitCode="${unit}">1</ram:BasisPeriodMeasure></ram:ApplicableTradePaymentPenaltyTerms>`))).findings.filter((f) => f.ruleId === "XSD").length
    expect([await withUnit("DAY"), await withUnit("a😀"), await withUnit("😀😀"), await withUnit("😀😀😀😀")]).toEqual([0, 0, 1, 1])
  })

  it("sees a difference of rates, and of large amounts, that a double cannot hold", async () => {
    const [[id], content] = profiles.basic
    const rules = async (xml: string) => (await validate(xml)).findings.map((f) => f.ruleId)
    const xml = invoice(id, content)
    expect(await rules(xml.replace(/<ram:RateApplicablePercent>19(?=<)/, "$&.0000000000000001"))).toContain("BR-S-08")
    const prepaid = (amount: string, due: string) => xml.replace("<ram:DuePayableAmount>119.00", `<ram:TotalPrepaidAmount>${amount}</ram:TotalPrepaidAmount><ram:DuePayableAmount>${due}`)
    expect(await rules(prepaid("1000000000000000.00", "-999999999999881.00"))).toEqual([])
    expect(await rules(prepaid("1000000000000000.00", "-999999999999881.01"))).not.toEqual([])
  })

  it("leaves the profiles EN 16931 and XRECHNUNG to the rule sets that KoSIT uses", async () => {
    expect((await validate(invoice("urn:cen.eu:en16931:2017", profiles.basic[1]))).ruleSet?.id).toBe("en16931-cii")
    expect((await validate(xr)).ruleSet?.id).toBe("xrechnung-cii")
  })

  it("prefers a rule set of the user's for the same profile", async () => {
    const official = manifest.ruleSets.find((r) => r.id === "zugferd-basic")!
    const v = createValidator({ customRuleSets: [{ ruleSet: { ...official, id: "zz-own", origin: { kind: "custom" } }, files: {} }] })
    expect((await v.validate(invoice(profiles.basic[0][0], profiles.basic[1]))).ruleSet?.id).toBe("zz-own")
  })

  it("prefers it also under the same ID, whatever the invoice date", async () => {
    const official = manifest.ruleSets.find((r) => r.id === "zugferd-minimum")!
    const own = customRuleSet({
      id: "zugferd-minimum",
      syntax: "cii",
      match: official.match,
      schematron: { "own.sch": '<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><pattern><rule context="/*"><assert id="OWN" test="false()">no</assert></rule></pattern></schema>' },
    })
    const v = createValidator({ customRuleSets: [own] })
    for (const date of ["2026-12-31", official.validFrom, "2030-01-01"]) expect((await v.validate(invoice(profiles.minimum[0][0]), { date })).findings.map((f) => f.ruleId)).toEqual(["OWN"])
    // Also when it is asked for by its ID, but not when it is by that of the publisher's version.
    const requested = async (ruleSet: string, date?: string) => (await v.validate(invoice(profiles.minimum[0][0]), { ruleSet, ...(date ? { date } : {}) })).findings.map((f) => f.ruleId)
    for (const date of ["2026-12-31", official.validFrom, "2030-01-01", undefined]) expect(await requested("zugferd-minimum", date)).toEqual(["OWN"])
    expect(await requested("zugferd-minimum@custom")).toEqual(["OWN"])
    expect(await requested(`zugferd-minimum@${official.version}`)).toEqual([])
  })

  it("keeps it apart from the publisher's of the same ID and version", async () => {
    const official = manifest.ruleSets.find((r) => r.id === "zugferd-minimum")!
    const { ruleSet, files } = customRuleSet({
      id: "zugferd-minimum",
      version: official.version,
      syntax: "cii",
      schematron: { "own.sch": '<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><pattern><rule context="/*"><assert id="OWN" test="true()">no</assert></rule></pattern></schema>' },
    })
    const v = createValidator({ customRuleSets: [{ ruleSet: { ...ruleSet, origin: official.origin }, files }] })
    const wrong = invoice("urn:zugferd.de:2p0:minimum").replaceAll("EUR", "EUX")
    expect((await v.validate(wrong, { ruleSet: "zugferd-minimum" })).findings).toEqual([])
    expect((await v.validate(wrong)).findings.map((f) => f.ruleId)).toContain("FX-SCH-A-000040")
  })

  it("recognises an identifier with a comment inside", async () => {
    const r = await validate(invoice("urn:factur-x.eu:1p0:mini<!-- -->mum"))
    expect([r.valid, r.ruleSet?.id]).toEqual([true, "zugferd-minimum"])
  })

  describe("with an identifier that is not in one piece", () => {
    const en16931 = "urn:cen.eu:en16931:2017"
    const [basic, extended] = [profiles.basic[0][0], profiles.extended[0][0]]
    const outcome = (xml: string) =>
      validate(xml).then((r) => [r.ruleSet!.id, r.valid], (e: Error) => e.name)

    // KoSIT looks at each text node, and would check all of these as EN 16931 or XRechnung invoices.
    it.each([["a comment", "<!--x-->"], ["a processing instruction", "<?x y?>"], ["a comment and CDATA", "<!--x--><![CDATA[]]>"]])("goes by the whole of it, with %s", async (_, inside) => {
      const cut = (id: string) => id.replace(en16931, `${en16931}${inside}`)
      // The language is allowed in EN 16931, and in neither of the others.
      const wrong = (id: string) => invoice(cut(id), profiles.basic[1]).replace("<ram:Name>", '<ram:Name languageID="en">')
      expect(await outcome(wrong(basic))).toEqual(["zugferd-basic", false])
      expect(await outcome(wrong(extended))).toEqual(["zugferd-extended", false])
      expect(await outcome(invoice(cut(basic), profiles.basic[1]))).toEqual(["zugferd-basic", true])
      expect(await outcome(invoice(cut(`${en16931}#bogus`), profiles.basic[1]))).toBe("beleglint/NoMatchingRuleSet")
      expect(await outcome(invoice(`${en16931}${inside}`, profiles.basic[1]))).toEqual(["en16931-cii", expect.any(Boolean)])
      for (const [name, tail] of [["en16931.ubl.xml", "#bogus"], ["en16931.ubl.xml", "x"], ["xrechnung.cii.xml", "#bogus"]] as const) {
        const xml = fixture(name).toString()
        expect(await outcome(xml)).toEqual([expect.any(String), true])
        expect(await outcome(xml.replace(/(CustomizationID>|GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)([^<]+)/, `$1$2${inside}${tail}`))).toBe("beleglint/NoMatchingRuleSet")
      }
    })

    it("stays with no rule set where KoSIT finds two", async () => {
      // KoSIT compares the text nodes for EN 16931 and the whole value for XRechnung.
      const xml = fixture("en16931.ubl.xml").toString().replace(/(CustomizationID>)[^<]+/, `$1${en16931}<!-- -->#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0`)
      await expect(validate(xml)).rejects.toThrow(/en16931-ubl-invoice, xrechnung-ubl-invoice.*ambiguous/)
      expect(await outcome(xml.replace("<!-- -->", ""))).toEqual(["xrechnung-ubl-invoice", expect.any(Boolean)])
    })

    it("reads CDATA like other text", async () => {
      expect(await outcome(invoice(basic.replace(en16931, `<![CDATA[${en16931}]]>`), profiles.basic[1]))).toEqual(["zugferd-basic", true])
      expect(await outcome(invoice(`<![CDATA[${en16931}]]>#bogus`, profiles.basic[1]))).toBe("beleglint/NoMatchingRuleSet")
    })

    it("is as strict in every official rule set", () => {
      for (const rs of manifest.ruleSets) expect([rs.id, /'urn:[^']+'/.test(rs.match.xpath)]).toEqual([rs.id, true])
    })

    it("says what is wrong with it", async () => {
      await expect(validate(invoice(` ${basic}\n`, profiles.basic[1]))).rejects.toThrow(`The specification identifier " ${basic}\\n" has white space around it, which is not allowed. Without it, it would be ZUGFeRD/Factur-X BASIC.`)
      await expect(validate(invoice("urn:<!-- -->cen.eu:en16931:2017", profiles.basic[1]))).rejects.toThrow(/is known, but the document does not have it in one piece/)
      await expect(validate(invoice("urn:other"))).rejects.toThrow(/Specification identifier: urn:other\.$/)
    })
  })

  it("does not guess between two profiles", async () => {
    const xml = invoice("urn:factur-x.eu:1p0:minimum").replace(/<ram:GuidelineSpecified.*Parameter>/, (g) => g + g.replace("minimum", "basicwl"))
    await expect(validate(xml)).rejects.toThrow(/zugferd-basic-wl, zugferd-minimum.*ambiguous/)
  })

  it("reads the code lists of the user's files, and says which is missing", async () => {
    const official = manifest.ruleSets.find((r) => r.id === "zugferd-minimum")!
    const codes = official.steps.flatMap((s) => (s.kind === "schematron" ? s.includes : []))[0]!
    const text = readFileSync(new URL(`data/${codes}`, rules), "utf8")
    const run = (changed: string) => createValidator({ customRuleSets: [{ ruleSet: { ...official, id: "own" }, files: { [codes]: changed } }] }).validate(invoice(profiles.minimum[0][0]), { ruleSet: "own" })
    expect((await run(text)).valid).toBe(true)
    expect((await run(text.replaceAll('"EUR"', '"EUX"'))).findings.map((f) => f.ruleId)).toContainEqual(expect.stringMatching(/^FX-SCH-A-/))
    await expect(run("<codedb/>")).rejects.toThrow(/has no code list \d+/)
    await expect(run(text.replace("<codedb>", '<codedb xmlns="urn:other">'))).rejects.toThrow(/not codedb without a namespace/)
    await expect(run(text.replace('<cl id="1">', '<cl id="one">'))).rejects.toThrow(/not a whole number: "one"/)
  })

  it("does not mistake a variable of the user's for a code list, or a list for a variable", async () => {
    const lookup = "document('codes.xml')/codedb/cl[@id=1]/enumeration[@value=$v]"
    const codes = '<codedb><cl id="1"><enumeration value="A"/></cl></codedb>'
    const run = async ({ schema = "", pattern = "", rule = "", more = "" }) => {
      const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">${schema}<pattern>${pattern}<rule context="/*"><let name="v" value="'B'"/>${rule}<assert id="C" test="${lookup}">no</assert>${more}</rule></pattern></schema>`
      const { ruleSet, files } = customRuleSet({ id: "own", syntax: "cii", schematron: { "own.sch": sch, "codes.xml": codes } })
      const r = await createValidator({ customRuleSets: [{ ruleSet: { ...ruleSet, steps: ruleSet.steps.slice(0, 1) }, files }] }).validate(invoice(profiles.minimum[0][0]), { ruleSet: "own" })
      return [r.complete, r.findings.map((f) => f.ruleId)]
    }
    for (const name of ["beleglint-codes-1", "beleglint-codes--1"]) {
      const own = `<let name="beleglint-codes-1" value="'B'"/>${name === "beleglint-codes-1" ? "" : `<let name="${name}" value="'B'"/>`}`
      for (const scope of ["schema", "pattern", "rule"]) expect([name, scope, await run({ [scope]: own })]).toEqual([name, scope, [true, ["C"]]])
    }
    // There is no such variable, so the report cannot be complete.
    expect(await run({ more: '<assert id="D" test="$beleglint-codes-1 = \'A\'">no</assert>' })).toEqual([false, ["C"]])
  })

  it("only takes a code list for a variable where that is the same", async () => {
    const lookup = "document('codes.xml')/codedb/cl[@id=1]/enumeration[@value=$v]"
    const run = async (test: string, v = "B") => {
      const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><pattern><rule context="/*"><let name="v" value="'${v}'"/><assert id="OWN" test="${test}">no</assert></rule></pattern></schema>`
      const codes = '<codedb><cl id="1"><enumeration value="A"/><enumeration/></cl><cl><enumeration value="B"/></cl></codedb>'
      const { ruleSet, files } = customRuleSet({ id: "own", syntax: "cii", schematron: { "own.sch": sch, "codes.xml": codes } })
      const v2 = createValidator({ customRuleSets: [{ ruleSet: { ...ruleSet, steps: ruleSet.steps.slice(0, 1) }, files }] })
      const r = await v2.validate(invoice(profiles.minimum[0][0]), { ruleSet: "own" })
      return r.complete ? r.findings.length : r.problems[0]!.error
    }
    const orNone = `string-length($v)=0 or ${lookup}`
    expect([await run(lookup, "A"), await run(lookup), await run(lookup, "")]).toEqual([0, 1, 1])
    expect([await run(orNone, "A"), await run(orNone), await run(orNone, "")]).toEqual([0, 1, 0])
    // With these, it matters what the entry is, or how many there are.
    for (const test of [`exists(${lookup})`, `count(${lookup}) = 1`, `not(${lookup})`, `${lookup} = ''`, `${lookup}/@value = 'A'`, `${orNone} or ${lookup}`])
      expect([test, await run(test)]).toEqual([test, expect.stringMatching(/document/)])
  })
})

describe("manifest.json", () => {
  const rules = new URL("../../rules/", import.meta.url)
  const read = () => JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8"))
  const file = async (path: string) => readFileSync(new URL(`data/${path}`, rules))
  const withPublishers = (change: object) => {
    const raw = read()
    return { ...raw, publisherRuleSets: raw.publisherRuleSets.map((r: object) => ({ ...r, ...change })) }
  }

  // Released engines read newer rules if somebody serves the two separately. 0.5.0 knows these origins, and rejects all others.
  it("has the rule sets that beleglint 0.5.0 does not know in a list of their own", () => {
    const raw = read()
    expect(new Set(raw.ruleSets.map((r: Manifest["ruleSets"][number]) => r.origin.kind))).toEqual(new Set(["kosit-scenario", "en16931-standalone"]))
    expect(raw.publisherRuleSets.map((r: Manifest["ruleSets"][number]) => r.origin.kind)).toEqual(Array(4).fill("publisher"))
    for (const manifest of [readManifest(raw)!, decodeManifest(raw), Schema.decodeUnknownSync(ManifestSchema)(raw)]) {
      expect(manifest.ruleSets.length).toBe(raw.ruleSets.length + 4)
      // What a validator returns can be given to another one.
      expect(readManifest(manifest)).toEqual(manifest)
    }
  })

  // selectRuleSet does not even evaluate the expressions of another syntax.
  it("has only expressions that begin with the document element of their syntax", () => {
    const roots: Record<string, [string, string]> = {
      "ubl-invoice": ["urn:oasis:names:specification:ubl:schema:xsd:Invoice-2", "Invoice"],
      "ubl-creditnote": ["urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2", "CreditNote"],
      cii: ["urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100", "CrossIndustryInvoice"],
    }
    for (const { syntax, match } of readManifest(read())!.ruleSets) {
      const [, prefix, local] = /^exists\(\/(\w+):(\w+)[[/][^|]*\)$/.exec(match.xpath) ?? []
      expect([match.namespaces[prefix!], local]).toEqual(roots[syntax])
    }
  })

  it("has a JSON Schema that says as much", () => {
    const { schema, definitions } = Schema.toJsonSchemaDocument(ManifestSchema)
    const text = JSON.stringify([schema, definitions])
    expect(schema).toMatchObject({ type: "object", required: expect.arrayContaining(["syncedAt", "sources", "ruleSets", "files"]) })
    for (const field of ["publisherRuleSets", "severityOverrides"]) expect(text).toContain(`"${field}"`)
    // Only a rule set of another origin may be incomplete.
    const other = new RegExp(JSON.parse(/"pattern":("(?:[^"\\\\]|\\\\.)*")/.exec(text)![1]!), "u")
    expect(["later", "publishers", "publisher", "custom", "kosit-scenario", "en16931-standalone"].filter((k) => other.test(k))).toEqual(["later", "publishers"])
    const manifest = readManifest(read())!
    expect(Schema.decodeUnknownSync(ManifestSchema)(Schema.encodeSync(ManifestSchema)(manifest))).toEqual(manifest)
  })

  it("may have rule sets of an unknown origin, which are not used", async () => {
    // Also with steps of a kind that is not known.
    const raw = withPublishers({ origin: { kind: "later" }, steps: [{ kind: "other" }] })
    expect(decodeManifest(raw)).toEqual(readManifest(raw))
    expect(Schema.decodeUnknownSync(ManifestSchema)(raw)).toEqual(readManifest(raw))
    const v = createValidator({ rules: { manifest: async () => raw, file } })
    expect((await v.ruleSets()).filter((r) => r.id.startsWith("zugferd"))).toEqual([])
    expect((await v.validate(xr)).valid).toBe(true)
    const minimum = xr.toString().replace(/(GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]+/, "$1urn:factur-x.eu:1p0:minimum")
    await expect(v.validate(minimum)).rejects.toThrow(/Detected profile: ZUGFeRD\/Factur-X MINIMUM; no shipped rule set covers it/)
    await expect(v.validate(minimum, { ruleSet: "zugferd-minimum" })).rejects.toMatchObject({ name: "beleglint/RuleSetNotFound" })
    await expect(v.warmUp("zugferd-minimum")).rejects.toMatchObject({ name: "beleglint/RuleSetNotFound" })
  })

  it.each([
    ["an origin without what belongs to it", () => withPublishers({ origin: { kind: "publisher" } })],
    ["an unknown step", () => withPublishers({ steps: [{ kind: "other" }] })],
    ["no list", () => ({ ...read(), publisherRuleSets: {} })],
    ["no origin", () => withPublishers({ origin: undefined })],
  ])("is an error with %s", async (_, raw) => {
    expect(() => Schema.decodeUnknownSync(ManifestSchema)(raw())).toThrow()
    await expect(createValidator({ rules: { manifest: async () => raw(), file } }).validate(xr)).rejects.toMatchObject({ name: "beleglint/RuleFileError" })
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

  it("are found by their expression, whatever syntax they name", async () => {
    const official = readManifest(JSON.parse(readFileSync(new URL("../../rules/manifest.json", import.meta.url), "utf8")))!.ruleSets.find((r) => r.id === "en16931-ubl-invoice")!
    const own = customRuleSet({ id: official.id, syntax: "cii", match: official.match, schematron: { "own.sch": sch.replace("le $max", "lt 0") } })
    const r = await createValidator({ customRuleSets: [own] }).validate(en)
    expect(r.findings.map((f) => f.ruleId)).toContain("ACME-01")
  })

  // Expressions here are the user's, so they get all of XPath, not the part that the shipped rules use.
  it.each([
    ["/*/cbc:Note/text()", "false()", 2],
    ["comment()", "false()", 1],
    ["processing-instruction()", "false()", 1],
    ["/*/cbc:Note", "count(text()) = 2", 0],
    ["/*/cbc:Note", "count(text()) = 1", 1],
    ["cbc:Note/@languageID", "self::*", 0],
    ["/*[('a', 'b')]", "true()", "FORG0006"],
    ["/*", "matches('a{', 'a{')", "FORX0002"],
    ["//processing-instruction()", "string-length(.) = 1", 1],
    ["//processing-instruction()", "string-length(.) = 3", 0],
  ])("runs %s with %s like fontoxpath", async (context, test, expected) => {
    const xml = new TextDecoder().decode(en).replace(/<cbc:DocumentCurrencyCode/, '<cbc:Note languageID="de">12<!--c--><?p \u00a0i\t?>34</cbc:Note>$&')
    const own = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
      <ns prefix="cbc" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"/>
      <pattern><rule context="${context.replace("/*/cbc:Note", "/*/cbc:Note[@languageID]").replace(/^(comment|proc)/, "cbc:Note/$1")}"><assert id="OWN" test="${test}">no</assert></rule></pattern></schema>`
    const r = await createValidator({ customRuleSets: [customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "own.sch": own } })] }).validate(xml, { ruleSet: "own" })
    if (typeof expected === "string") expect([r.complete, r.problems[0]?.error]).toEqual([false, expect.stringContaining(expected)])
    else expect([r.complete, r.findings.length]).toEqual([true, expected])
  })

  describe("made from an official one", () => {
    const own = (test: string, id = "OWN") => `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><pattern><rule context="/*"><assert id="${id}" test="${test}">no</assert></rule></pattern></schema>`
    const rules = new URL("../../rules/", import.meta.url)
    const manifest = JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")) as Manifest
    const official = manifest.ruleSets.find((r) => r.id === "en16931-ubl-invoice" && r.origin.kind === "kosit-scenario")!
    const file = official.steps.flatMap((s) => (s.kind === "schematron" ? [s.file] : []))[0]!
    const key = `${official.id}@${official.version}`
    const outcome = async (v: ReturnType<typeof createValidator>, ruleSet: string) => {
      const r = await v.validate(en, { ruleSet })
      return [r.complete, r.findings.map((f) => f.ruleId).filter((id) => id === "OWN").length]
    }

    it("runs the added rules like any of the user's", async () => {
      const mix = { ...official, id: "mix", steps: [...official.steps, { kind: "schematron" as const, name: "own", file: "own.sch", includes: [] }] }
      const v = createValidator({ customRuleSets: [{ ruleSet: mix, files: { "own.sch": own("matches('0', '[0-\\d]')") } }] })
      expect(await outcome(v, "mix")).toEqual([false, 0])
    })

    it("keeps files of the same path apart", async () => {
      const v = () => createValidator({ customRuleSets: [{ ruleSet: { ...official, id: "mix" }, files: { [file]: own("false()") } }] })
      for (const order of [["mix", key], [key, "mix"]]) {
        const validator = v()
        for (const id of order) expect(await outcome(validator, id)).toEqual([true, id === "mix" ? 1 : 0])
      }
    })

    it("keeps one with the name of an official one apart from it", async () => {
      // For the user's own type of invoice. Automatic selection must go on checking others with the official rules.
      const same = { ...official, match: { xpath: "/*[cbc:ID = 'mine']", namespaces: official.match.namespaces } }
      const mine = new TextDecoder().decode(en).replace(/<cbc:ID>[^<]*/, "<cbc:ID>mine")
      const others = new TextDecoder().decode(en).replace(/<cbc:DocumentCurrencyCode>[^<]*/, "<cbc:DocumentCurrencyCode>EUX")
      const date = official.validFrom
      for (const order of [["mine", "others"], ["others", "mine"], ["requested", "others"]]) {
        const v = createValidator({ customRuleSets: [{ ruleSet: same, files: { [file]: own("false()") } }] })
        for (const which of order) {
          const r = which === "requested" ? await v.validate(others, { ruleSet: key }) : await v.validate(which === "mine" ? mine : others, { date })
          const own = r.findings.some((f) => f.ruleId === "OWN")
          expect([which, own, r.valid]).toEqual([which, which !== "others", false])
        }
      }
    })

    it("prefers it for the invoices that it matches, and by its ID, also over later versions", async () => {
      const mine = new TextDecoder().decode(en).replace(/<cbc:ID>[^<]*/, "<cbc:ID>mine")
      const match = { xpath: "/*[cbc:ID = 'mine']", namespaces: official.match.namespaces }
      const custom = customRuleSet({ id: official.id, version: official.version, syntax: "ubl-invoice", match, schematron: { "own.sch": own("false()") } })
      const v = createValidator({ customRuleSets: [custom] })
      for (const options of [{}, { date: "2020-01-01" }, { date: official.validFrom }, { date: "2030-01-01" }, { ruleSet: official.id }, { ruleSet: key }]) {
        expect((await v.validate(mine, options)).findings.map((f) => f.ruleId)).toContain("OWN")
        if (!("ruleSet" in options)) expect((await v.validate(en, options)).findings).toEqual([])
      }
      // One with an end leaves the time after it to the official ones.
      const ended = createValidator({ customRuleSets: [{ ...custom, ruleSet: { ...custom.ruleSet, validUntil: official.validFrom } }] })
      expect((await ended.validate(mine, { date: official.validFrom })).findings).toEqual([])
    })

    it("checks the schema that an official one leads to", async () => {
      const xsd = official.steps.find((s) => s.kind === "xsd")!
      const at = (name: string) => xsd.files.find((f) => f.endsWith(name))!
      const text = (p: string) => readFileSync(new URL(`data/${p}`, rules), "utf8")
      const types = at("UBL-UnqualifiedDataTypes-2.1.xsd")
      const importing = at("UBL-QualifiedDataTypes-2.1.xsd")
      const other = types.replace(/[^/]*$/, "other.xsd")
      const files = {
        [other]: text(types).replace(/<xsd:extension base="ccts-cct:IdentifierType"\s*\/>/, '<xsd:extension base="ccts-cct:IdentifierType"><xsd:attribute name="extra" use="required"/></xsd:extension>'),
        [importing]: text(importing).replace("UBL-UnqualifiedDataTypes-2.1.xsd", "other.xsd"),
      }
      const mix = { ...official, id: "mix", steps: [{ ...xsd, files: [...xsd.files, other] }] }
      const r = await createValidator({ customRuleSets: [{ ruleSet: mix, files }] }).validate(en, { ruleSet: "mix" })
      expect(r.findings[0]?.message).toContain("'extra' is required")
    })

    it("keeps the phase of a step whose file is used without one, too", async () => {
      const step = official.steps.find((s) => s.kind === "schematron")!
      for (const steps of [[step, { ...step, phase: "missing" }], [{ ...step, phase: "missing" }, step]])
        await expect(createValidator({ customRuleSets: [{ ruleSet: { ...official, id: "mix", steps }, files: {} }] }).validate(en, { ruleSet: "mix" })).rejects.toThrow(/phase "missing" not found/)
    })

    it("does not take other files for official ones because the manifest says so", async () => {
      const paths = official.steps.flatMap((s) => (s.kind === "xsd" ? [s.schema, ...s.files] : [s.file, ...s.includes]))
      const files = Object.fromEntries(paths.map((p) => [p, new Uint8Array(readFileSync(new URL(`data/${p}`, rules)))]))
      expect(await outcome(createValidator({ rules: rulesFromMemory(manifest, files) }), key)).toEqual([true, 0])
      expect(await outcome(createValidator({ rules: rulesFromMemory(manifest, { ...files, [file]: own("matches('0', '[0-\\d]')") }) }), key)).toEqual([false, 0])
    })
  })

  it("reads a file again that could not be read", async () => {
    const rules = new URL("../../rules/", import.meta.url)
    let down = true
    const file = async (p: string) => {
      if (down && p.endsWith("UBL-Waybill-2.1.xsd")) throw new Error("down")
      return new Uint8Array(readFileSync(new URL(`data/${p}`, rules)))
    }
    const v = createValidator({ rules: { manifest: async () => JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")) as Manifest, file } })
    // Only libxml2 needs that file, and only it can say what is wrong.
    const wrong = new TextDecoder().decode(en).replace("</cbc:ID>", "</cbc:ID><x/>")
    await v.validate(en)
    await expect(v.validate(wrong)).rejects.toThrow("down")
    down = false
    expect((await v.validate(wrong)).findings.map((f) => f.ruleId)).toEqual(["XSD"])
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

  it("does not take XML that mentions a PDF for one", async () => {
    const xml = xr.toString("utf8").replace(/(<(?:\w+:)?CrossIndustryInvoice)/, "<!-- see %PDF-1.7 -->$1")
    for (const input of [xml, Buffer.from(xml), Buffer.from(`\uFEFF${xml}`)]) expect(await validate(input)).toMatchObject({ valid: true, document: { source: "xml" } })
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

const RULES = join(dirname(createRequire(import.meta.url).resolve("@beleglint/rules/manifest.json")), "data")

describe("Schematron errata", () => {
  const sch = (test: string) =>
    `<schema xmlns="http://purl.oclc.org/dsdl/schematron"><pattern><rule context="/a"><assert id="X-1" test="${test}">x</assert></rule></pattern></schema>`
  const erratum = { file: /./, id: "X-1", upstream: "not(b)", test: "not(c)", reason: "test" }

  it("replaces the upstream test", () => {
    const s = compileSchematron(sch("not(b)"), { errata: [erratum] })
    expect(s.patterns[0]!.rules[0]!.asserts[0]!.test).toBe("not(c)")
  })

  it("fails to compile when upstream changed the test", () => {
    expect(() => compileSchematron(sch("not(d)"), { errata: [erratum] })).toThrow(/erratum for X-1/)
  })

  it("lists only errata whose upstream test exists in the pinned rules", () => {
    for (const e of ERRATA) {
      const files = readdirSync(RULES, { recursive: true, encoding: "utf8" }).filter((f) => e.file.test("/" + f))
      expect(files.length).toBeGreaterThan(0)
      for (const f of files) expect(readFileSync(join(RULES, f), "utf8")).toContain(`id="${e.id}"`)
    }
  })
})

describe("the date that the rules are chosen for", () => {
  const dated = (date: string) => new TextDecoder().decode(en).replace(/<cbc:IssueDate>[^<]*/, `<cbc:IssueDate>${date}`)
  const manifest = readManifest(JSON.parse(readFileSync(new URL("../../rules/manifest.json", import.meta.url), "utf8")))!
  const official = manifest.ruleSets.find((r) => r.id === "en16931-ubl-invoice")!
  const ended = { ...official, id: "ended", validFrom: "2020-01-01", validUntil: "2021-01-01" }
  const custom = createValidator({ customRuleSets: [{ ruleSet: ended, files: {} }] })

  it("must be an existing day", async () => {
    const wrong = ["nonsense", "31.12.2026", "2026-02-30", "2026-1-1", "2026-12-31T00:00:00Z", " 2026-12-31", "0000-01-01", "", new Date(0), 20261231]
    for (const date of wrong as string[]) {
      for (const ruleSet of [undefined, "xrechnung-cii", "ended"]) {
        const error = await custom.validate(xr, { date, ...(ruleSet ? { ruleSet } : {}) }).then(() => undefined, (e: unknown) => e)
        expect(error, String(date)).toBeInstanceOf(TypeError)
        expect((error as Error).message).toMatch(/^The option date must be a day as YYYY-MM-DD/)
      }
      // As for any other wrong option, a defect: programs cannot do anything about it while they run.
      const exit = await Effect.runPromiseExit(Effect.flatMap(Beleglint.Validator.Service, (v) => v.validate(xr, { date })).pipe(Effect.provide(Beleglint.Validator.layer()), Effect.provide(Beleglint.RuleFiles.layer(Beleglint.RuleFiles.fromPackage()))))
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause), String(date)).toBeInstanceOf(TypeError)
    }
    await expect(validate(xr, { date: "31.12.2026" })).rejects.toThrow('not "31.12.2026"')
  })

  it("may be missing", async () => {
    for (const date of [undefined, null]) expect((await validate(xr, { date } as {})).valid).toBe(true)
  })

  it("is in the report if no version was in force", async () => {
    const { validFrom } = manifest.ruleSets.find((r) => r.id === "xrechnung-cii")!
    const old = await validate(xr, { date: "1999-01-01" })
    expect(old.ruleSet!.notInForce).toEqual({ date: "1999-01-01", validFrom })
    // It says nothing about the invoice.
    expect([old.valid, old.complete]).toEqual([true, true])

    const issued = await validate(dated("2001-02-03"))
    expect(issued.ruleSet!.notInForce).toMatchObject({ date: "2001-02-03" })
    expect((await custom.validate(en, { ruleSet: "ended", date: "2021-01-01" })).ruleSet!.notInForce).toEqual({ date: "2021-01-01", validFrom: "2020-01-01", validUntil: "2021-01-01" })
  })

  it("counts for each variant of XRechnung", async () => {
    // KoSIT: CVD can be used from 2026.
    for (const [id, day, before] of [["xrechnung-cii", "2024-02-01", "2024-01-31"], ["xrechnung-cvd-cii", "2026-01-01", "2025-12-31"]] as const) {
      expect((await validate(xr, { ruleSet: id, date: day })).ruleSet).not.toHaveProperty("notInForce")
      expect((await validate(xr, { ruleSet: id, date: before })).ruleSet!.notInForce).toEqual({ date: before, validFrom: day })
    }
  })

  it("must exist for whoever picks a version, too", () => {
    expect(() => pickVersion(manifest.ruleSets, "2026-02-30")).toThrow(TypeError)
  })

  it("chooses the latest version that had started, even if the next one is closer", () => {
    const versions = [{ ...official, version: "1", validFrom: "2020-01-01", validUntil: "2021-01-01" }, { ...official, version: "2", validFrom: "2026-01-01" }]
    expect(pickVersion(versions, "2025-12-31")).toMatchObject({ ruleSet: { version: "1" }, inForce: false })
  })

  it("is not there if one was, or if the version was asked for", async () => {
    const reports = [
      await validate(xr, { date: "2024-02-01" }), // the day on which XRechnung 3.0 came into force
      await validate(xr, { date: "9999-12-31" }),
      await custom.validate(en, { ruleSet: "ended", date: "2020-12-31" }),
      await validate(en, { ruleSet: `en16931-ubl-invoice@${official.version}`, date: "1999-01-01" }),
    ]
    for (const { ruleSet } of reports) expect(ruleSet).not.toHaveProperty("notInForce")
  })
})
