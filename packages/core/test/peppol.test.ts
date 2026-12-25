// The rules here are made up. OpenPeppol's own are not in this repository; packages/conformance
// downloads them and compares the results.
import { afterAll, describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { savePeppolRules } from "../src/cli/peppol.ts"
import { createValidator, NoMatchingRuleSet, RuleFileError, RuleSetCompileError, validate } from "../src/index.ts"
import { loadPeppolRules, peppolRules } from "../src/peppol.ts"
import { loadPeppolFile, PEPPOL_VERSIONS } from "../src/peppol-rules.ts"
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
    expect([r.valid, r.complete, r.ruleSet?.id, r.ruleSet?.version]).toEqual([true, true, "peppol-bis-billing-ubl-invoice", "9.1.0-unverified"])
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
    expect(await versions(rules("9.1.0"))).toEqual(["9.1.0-unverified"])
    expect(await versions(new TextEncoder().encode(rules("9.1.0").replaceAll("\n", "\r\n")))).toEqual(["9.1.0-unverified"])
    expect(await versions(rules("someday"))).toEqual(["unknown-unverified"])
    expect(await versions(rules("3.1.0"))).toEqual(["3.1.0-modified"])
    expect(await versions(rules("3.1.0"), rules("3.1.0"), rules("3.0.22"))).toEqual(["3.1.0-modified", "3.0.22-modified"])
  })

  it("are chosen by the invoice date", async () => {
    const v = createValidator({ customRuleSets: await peppolRules([rules("3.0.22"), rules("3.1.0")]) })
    const used = async (date: string) => {
      const r = await v.validate(invoice, { date })
      return [r.ruleSet?.version, r.steps[1]!.file.split("/")[1]]
    }
    // Before the first one there is nothing older to use.
    expect(await used("2026-08-16")).toEqual(["3.0.22-modified", "1.3.16"])
    expect(await used("2026-08-17")).toEqual(["3.0.22-modified", "1.3.16"])
    expect(await used("2027-02-21")).toEqual(["3.0.22-modified", "1.3.16"])
    expect(await used("2027-02-22")).toEqual(["3.1.0-modified", "1.3.17"])
  })

  it("are chosen by the date of today if the invoice has none that can be read, and the report says so", async () => {
    const v = createValidator({ customRuleSets: await peppolRules([rules("3.0.22"), rules("3.1.0")]) })
    const today = (await v.validate(invoice, { date: new Date().toISOString().slice(0, 10) })).ruleSet!
    for (const date of ["", "<cbc:IssueDate/>", "<cbc:IssueDate>22.12.2026</cbc:IssueDate>"]) {
      const r = await v.validate(invoice.replace(/<cbc:IssueDate>[^<]*<\/cbc:IssueDate>/, date))
      expect([r.valid, r.ruleSet?.version]).toEqual([false, today.version])
      expect(r.ruleSet?.reason).toContain("today; no issue date found")
    }
    const dated = await v.validate(invoice.replace(/(<cbc:IssueDate>)[^<]*/, "$12027-02-22"))
    expect([dated.ruleSet?.version, dated.ruleSet?.reason]).toEqual(["3.1.0-modified", expect.stringContaining("invoice issue date")])
  })

  it("cannot be taken for the official ones if they were changed", async () => {
    const [changed] = await peppolRules(rules("3.1.0"))
    const v = createValidator({ customRuleSets: [changed!] })
    const { ruleSet } = await v.validate(invoice)
    expect(ruleSet).toMatchObject({ version: "3.1.0-modified", title: expect.stringContaining("modified, not the rules as OpenPeppol published them") })
    await expect(v.validate(invoice, { ruleSet: "peppol-bis-billing-ubl-invoice@3.1.0" })).rejects.toThrow(/unknown rule set/)
  })

  it("still run after the EN 16931 rules when they were copied, for example into a worker", async () => {
    const v = createValidator({ customRuleSets: structuredClone(await peppolRules(rules("9.1.0"))) })
    expect((await v.validate(invoice)).steps).toHaveLength(3)
    expect((await v.ruleSets()).find((r) => r.id === "peppol-bis-billing-ubl-invoice")?.steps).toHaveLength(3)
  })

  it("do not take part in the choice of an XRechnung, whatever else it names", async () => {
    const v = createValidator({ customRuleSets: await peppolRules(rules("9.1.0")) })
    const twice = ubl.replace(/(<cbc:CustomizationID>)([^<]*)(<\/cbc:CustomizationID>)/, `$1$2$3$1${PEPPOL_BILLING}$3`)
    const result = (validator: typeof v) => validator.validate(twice).then(({ ruleSet }) => ruleSet?.id, (e: Error) => e.name)
    expect(await result(v)).toBe(await result(createValidator()))
  })

  it("that are damaged inside give an error, not a result", async () => {
    const damaged = rules("9.1.0").replace("</rule>", "")
    const v = createValidator({ customRuleSets: await peppolRules(damaged) })
    await expect(v.validate(invoice)).rejects.toThrow(RuleSetCompileError)
  })

  it.each([
    ["a different file", ["<schema/>"], /not OpenPeppol's file PEPPOL-EN16931-UBL\.sch/],
    ["the file for CII", ['<schema xmlns="http://purl.oclc.org/dsdl/schematron"><ns uri="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"/><assert id="PEPPOL-EN16931-R001"/></schema>'], /rules for CII.*only in UBL/],
    ["half a file", [rules("3.1.0").slice(0, -40)], /incomplete: its end is missing/],
    ["a huge file", [rules("3.1.0") + " ".repeat(6_000_000)], /larger than 5 MB/],
    ["binary data", [new Uint8Array(1000).fill(255)], /not OpenPeppol's file/],
    ["something else than text", [{} as string], /as text or bytes/],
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
    // Both versions are loaded at the same time, so either may be the first to fail.
    await expect(loadPeppolRules({ fetch })).rejects.toThrow(/3\.(0\.22|1\.0) have another checksum than the file that beleglint was tested with/)
  })

  it("says why it failed", async () => {
    const error = await loadPeppolRules({ fetch: async () => new Response("", { status: 503 }) }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RuleFileError)
    expect((error as Error).message).toMatch(/could not download the Peppol rules .* HTTP 503.*Check the network connection/)
    await expect(loadPeppolRules({ fetch: () => Promise.reject(new TypeError("fetch failed", { cause: new Error("no network") })) })).rejects.toThrow(/no network/)
  })

  it("stops at a size that the file cannot have, and when it is told to", async () => {
    let sent = 0
    const endless = () => new Response(new ReadableStream({ pull: (c) => (sent++, c.enqueue(new Uint8Array(1024 * 1024))) }))
    await expect(loadPeppolRules({ fetch: async () => endless() })).rejects.toThrow(/larger than 5 MB/)
    expect(sent).toBeLessThan(40)
    await expect(loadPeppolRules({ fetch: async () => new Response("", { headers: { "content-length": "9999999999" } }) })).rejects.toThrow(/larger than 5 MB/)
    const fetch = (_: URL, { signal }: { signal: AbortSignal }) => new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
    await expect(loadPeppolRules({ fetch, signal: AbortSignal.timeout(20) })).rejects.toThrow(RuleFileError)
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

describe("saving the Peppol rules", () => {
  const dir = mkdtempSync(join(tmpdir(), "beleglint-peppol-"))
  afterAll(() => rmSync(dir, { recursive: true }))
  const version = (name: string) => ({ version: name, validFrom: "2026-01-01", releasedAt: "2026-01-01", en16931: "1.3.17", sha256: createHash("sha256").update(rules(name)).digest("hex") })
  const versions = [version("9.1.0"), version("9.2.0")]
  const names = versions.map((v) => `PEPPOL-EN16931-UBL-${v.version}.sch`)
  const answer = async (url: URL) => new Response(rules(url.pathname.split("/")[3]!))

  it("writes nothing unless every file arrived with its checksum", async () => {
    const second = (other: Response | Error) => async (url: URL) => {
      if (url.pathname.includes("9.1.0")) return answer(url)
      if (other instanceof Error) throw other
      return other
    }
    const cut = new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode("<?xml")), c.error(new Error("connection lost"))) }))
    for (const [other, message] of [[new Error("offline"), /offline/], [new Response("changed"), /another checksum/], [cut, /connection lost/]] as const) {
      await expect(savePeppolRules(join(dir, "a"), versions, { fetch: second(other) })).rejects.toThrow(message)
      expect(readdirSync(dir)).toEqual([])
    }
  })

  it("saves the files, downloads only what is missing and replaces nothing that was changed", async () => {
    const target = join(dir, "b")
    expect(await savePeppolRules(target, versions, { fetch: answer })).toMatch(/Saved the Peppol rules 9\.1\.0 and 9\.2\.0/)
    expect(readdirSync(target)).toEqual(names)
    expect(readFileSync(join(target, names[1]!), "utf8")).toBe(rules("9.2.0"))
    rmSync(join(target, names[0]!))
    expect(await savePeppolRules(target, versions, { fetch: answer })).toMatch(/rules 9\.1\.0 of OpenPeppol/)
    const offline = () => Promise.reject(new Error("offline"))
    expect(await savePeppolRules(target, versions, { fetch: offline })).toMatch(/nothing was downloaded/)
    writeFileSync(join(target, names[0]!), "mine")
    await expect(savePeppolRules(target, versions, { fetch: answer })).rejects.toThrow(/was changed/)
    expect(readFileSync(join(target, names[0]!), "utf8")).toBe("mine")
  })
})
