import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { createValidator, customRuleSet, rulesFromMemory, validate } from "../src/index.ts"
import { extractInvoiceFromPdf } from "../src/pdf/extract.ts"
import { evaluateXPath } from "../src/xpath.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { ERRATA } from "../src/schematron/errata.ts"
import type { Manifest } from "../src/types.ts"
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
    // Only libxml2 needs that file, and only it reads other encodings.
    const ascii = new TextDecoder().decode(en).replace(/^<\?xml.*?\?>/, '<?xml version="1.0" encoding="US-ASCII"?>').replace(/[^\0-\x7f]/g, "?")
    await v.validate(en)
    await expect(v.validate(Buffer.from(ascii))).rejects.toThrow("down")
    down = false
    expect((await v.validate(Buffer.from(ascii))).valid).toBe(true)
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
