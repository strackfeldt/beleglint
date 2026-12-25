// The rules here are made up. OpenPeppol's own are not in this repository; packages/conformance
// downloads them and compares the results.
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { createValidator, NoMatchingRuleSet, RuleFileError, validate } from "../src/index.ts"
import { loadPeppolRules, peppolRules } from "../src/peppol.ts"
import { loadPeppolFile, PEPPOL_VERSIONS } from "../src/peppol-rules.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { runSchematron } from "../src/schematron/run.ts"
import { parseInput } from "../src/input.ts"
import { hintFor, PEPPOL_BILLING } from "../src/unsupported.ts"
import type { Manifest } from "../src/types.ts"

const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
const withId = (id: string, xml = ubl) => xml.replace(/(<cbc:CustomizationID>)[^<]*/, `$1${id}`)
const invoice = withId(PEPPOL_BILLING)
const creditNote = invoice
  .replaceAll("oasis:names:specification:ubl:schema:xsd:Invoice-2", "oasis:names:specification:ubl:schema:xsd:CreditNote-2")
  .replace(/<(\/?)((?:\w+:)?)Invoice\b/g, "<$1$2CreditNote")
const rules = (version: string, extra = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!-- Last update: ${version}. -->
<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
  <ns prefix="cbc" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"/>
  <ns prefix="inv" uri="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>
  <pattern><rule context="/*"><assert id="PEPPOL-EN16931-R004" flag="fatal" test="cbc:ID != 'wrong'">Made up for the test.</assert></rule></pattern>${extra}
</schema>`

describe("Peppol rules of the user", () => {
  it("run after the schema and the EN 16931 rules, for invoices and credit notes", async () => {
    const v = createValidator({ customRuleSets: await peppolRules(rules("9.1.0")) })
    const r = await v.validate(invoice)
    expect([r.valid, r.complete, r.ruleSet?.id, r.ruleSet?.version]).toEqual([true, true, "peppol-bis-billing-ubl-invoice", "9.1.0"])
    expect(r.steps.map((s) => s.file.split("/").pop())).toEqual(["UBL-Invoice-2.1.xsd", "EN16931-UBL-validation-preprocessed.sch", "PEPPOL-EN16931-UBL.sch"])
    const broken = await v.validate(invoice.replace(/<cbc:ID>[^<]*/, "<cbc:ID>wrong").replace(/(<cbc:PayableAmount[^>]*>)[^<]+/, "$19999.99"))
    expect(broken.findings.map((f) => f.ruleId)).toEqual(expect.arrayContaining(["BR-CO-16", "PEPPOL-EN16931-R004"]))
    expect((await v.validate(creditNote)).ruleSet?.id).toBe("peppol-bis-billing-ubl-creditnote")
  })

  it("change nothing for other invoices", async () => {
    const v = createValidator({ customRuleSets: await peppolRules(rules("9.1.0")) })
    for (const name of ["en16931.ubl.xml", "xrechnung.cii.xml"]) {
      const xml = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
      const strip = ({ durationMs: _, steps, ...r }: Awaited<ReturnType<typeof validate>>) => ({ ...r, steps: steps.map(({ durationMs: _, ...s }) => s) })
      expect(strip(await v.validate(xml))).toEqual(strip(await validate(xml)))
    }
  })

  it("are named by their version, and by whether they were changed", async () => {
    const versions = async (...files: Array<string | Uint8Array>) => [...new Set((await peppolRules(files)).map((r) => r.ruleSet.version))]
    expect(await versions(rules("9.1.0"))).toEqual(["9.1.0"])
    expect(await versions(new TextEncoder().encode(rules("9.1.0").replaceAll("\n", "\r\n")))).toEqual(["9.1.0"])
    expect(await versions(rules("someday"))).toEqual(["unknown"])
    expect(await versions(rules("3.1.0"))).toEqual(["3.1.0-modified"])
    expect(await versions(rules("3.1.0"), rules("3.1.0"), rules("3.0.22"))).toEqual(["3.1.0-modified", "3.0.22-modified"])
  })

  it("are chosen by the invoice date", async () => {
    const v = createValidator({ customRuleSets: await peppolRules([rules("3.0.22"), rules("3.1.0")]) })
    const used = async (date: string) => {
      const r = await v.validate(invoice, { date })
      return [r.ruleSet?.version, r.steps[1]!.file.split("/")[1]]
    }
    expect(await used("2027-02-21")).toEqual(["3.0.22-modified", "1.3.16"])
    expect(await used("2027-02-22")).toEqual(["3.1.0-modified", "1.3.17"])
  })

  it.each([
    ["a different file", ["<schema/>"], /not OpenPeppol's file PEPPOL-EN16931-UBL\.sch/],
    ["no file", [], /no file given/],
    ["old rules", [rules("3.0.17")], /3\.0\.17, which have been replaced.*3\.0\.22 and later/],
    ["two files for a version", [rules("3.1.0"), rules("3.1.0", "<!-- -->")], /two different files/],
    ["a version of unknown date with another", [rules("9.1.0"), rules("3.1.0")], /does not know from when the Peppol rules 9\.1\.0 apply/],
  ])("are refused if there is %s", async (_, files, message) => {
    const error = await peppolRules(files).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RuleFileError)
    expect((error as Error).message).toMatch(message)
  })

  it("name EN 16931 rules that beleglint has", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../rules/manifest.json", import.meta.url), "utf8")) as Manifest
    for (const { en16931 } of PEPPOL_VERSIONS) expect(manifest.ruleSets.some((r) => r.id === "en16931-ubl-invoice" && r.version.split("+")[0] === en16931)).toBe(true)
  })
})

describe("loading the Peppol rules", () => {
  const own = { version: "9.1.0", validFrom: "2026-01-01", releasedAt: "2026-01-01", en16931: "1.3.17" }

  it("gets the file of that version from OpenPeppol and compares its checksum", async () => {
    const urls: string[] = []
    const fetch = async (url: URL) => (urls.push(url.href), new Response("abc"))
    const sha256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    expect(new TextDecoder().decode(await loadPeppolFile({ ...own, sha256 }, { fetch }))).toBe("abc")
    expect(urls).toEqual(["https://raw.githubusercontent.com/OpenPEPPOL/peppol-bis-invoice-3/9.1.0/rules/sch/PEPPOL-EN16931-UBL.sch"])
    await expect(loadPeppolRules({ fetch })).rejects.toThrow(/not the file that beleglint was tested with/)
  })

  it("says why it failed", async () => {
    const error = await loadPeppolRules({ fetch: async () => new Response("", { status: 503 }) }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RuleFileError)
    expect((error as Error).message).toMatch(/could not load the Peppol rules .* HTTP 503/)
    await expect(loadPeppolRules({ fetch: () => Promise.reject(new TypeError("fetch failed", { cause: new Error("no network") })) })).rejects.toThrow(/no network/)
  })
})

describe("invoices without rules", () => {
  const XR4 = "urn:cen.eu:en16931:2026#compliant#urn:xeinkauf.de:kosit:xrechnung_4.0"
  it.each([
    [PEPPOL_BILLING, /Peppol BIS Billing 3.*--peppol.*loadPeppolRules\(\).*docs\/peppol/],
    ["urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0", /can check only BIS Billing 3/],
    ["urn:peppol:pint:billing-1@jp-1", /can check only BIS Billing 3/],
    [XR4, /uses XRechnung 4\.0, and this version of beleglint has no rules/],
    [`${XR4}#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_4.0`, /uses XRechnung 4\.0/],
    ["urn:cen.eu:en16931:2026", /uses EN 16931:2026/],
    ["urn:example", /Specification identifier: urn:example\.$/],
  ])("%s", async (id, message) => {
    const error = await validate(withId(id)).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NoMatchingRuleSet)
    expect(error).toMatchObject({ message: expect.stringMatching(message), specificationId: id })
  })

  it("says that Peppol invoices in CII cannot be checked", () => {
    expect(hintFor(PEPPOL_BILLING, "cii")).toMatch(/only in UBL/)
  })
})

describe("remainders of large numbers", () => {
  const { value: parsed } = parseInput('<a><n>512108001245126199131475</n><w>512108001245126199131476</w><s>12</s></a>') as { value: { doc: Parameters<typeof runSchematron>[1] } }
  it.each([
    ["xs:integer(n) mod 97 = 1", true],
    ["xs:decimal(n) mod 97 = 1", true],
    ["xs:integer(w) mod 97 = 1", false],
    ["xs:integer(w) mod 97 = 2 and xs:integer(concat(n, '')) mod 97 = 1", true],
    ["xs:integer(string-join(for $c in (n, ')') return replace($c, '\\)', ''), '')) mod 97 = 1", true],
    ["xs:integer(s) mod 5 = 2", true],
    ["2 * xs:integer(s) mod 5 = 4", true],
    ["xs:integer(s) mod 5.5 = 1", true],
    ["'xs:integer(n) mod 97' = concat('xs:integer(n) ', 'mod 97')", true],
    ["empty(xs:integer(x) mod 97)", true],
    ["xs:integer(s) + 1 = 13", true],
  ])("%s", (test, holds) => {
    const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><pattern><rule context="/a"><assert id="A" test="${test}">no</assert></rule></pattern></schema>`
    const r = runSchematron(compileSchematron(sch), parsed.doc)
    expect([r.problems, r.findings.length === 0]).toEqual([[], holds])
  })

  it.each([
    ["format-integer(5, '00') = '05'", true],
    ["format-integer(1234, '000') = '1234'", true],
    ["format-integer(5, 'I') = 'V'", true],
  ])("%s", (test, holds) => {
    const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><pattern><rule context="/a"><assert id="A" test="${test}">no</assert></rule></pattern></schema>`
    expect(runSchematron(compileSchematron(sch), parsed.doc).findings.length === 0).toBe(holds)
  })
})
