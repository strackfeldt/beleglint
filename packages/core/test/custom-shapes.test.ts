// Which custom rule sets are an error because they, or some of their rules, would check nothing, and which are fine.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createValidator, customRuleSet, NoMatchingRuleSet, rulesFromMemory, RuleSetCompileError } from "../src/index.ts"
import type { CustomRuleSet } from "../src/types.ts"

const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
const sch = (inside: string, attributes = "") => `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"${attributes}>${inside}</schema>`
const assert = (id = "OWN", test = "false()") => `<assert id="${id}" test="${test}">no</assert>`
const rule = (inside = assert()) => `<rule context="/*">${inside}</rule>`
const pattern = (inside = rule(), id = "p") => `<pattern id="${id}">${inside}</pattern>`
const NS = '<ns prefix="cbc" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"/>'
const run = async (custom: CustomRuleSet) => (await createValidator({ customRuleSets: [custom] }).validate(ubl, { ruleSet: "own" })).findings.map((f) => f.ruleId)
const own = (schematron: Record<string, string>) => customRuleSet({ id: "own", syntax: "ubl-invoice", schematron })
const xsd = (): CustomRuleSet => {
  const file = '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><xs:element name="Invoice" type="xs:anyType"/></xs:schema>'
  const { ruleSet } = own({})
  return { ruleSet: { ...ruleSet, steps: [{ kind: "xsd", name: "XML Schema", schema: "own.xsd", files: [] }] }, files: { "own.xsd": file } }
}
const example = `<doc xmlns="urn:other"><text>For example:</text>${assert("EXAMPLE").replace("<assert", '<assert xmlns="http://purl.oclc.org/dsdl/schematron"')}</doc>`

describe("custom rule sets", () => {
  it.each<readonly [string, Record<string, string>, ReadonlyArray<string>]>([
    ["one file", { "a.sch": sch(pattern()) }, ["OWN"]],
    ["a library with only a namespace", { "a.sch": sch(`<include href="lib.sch"/>${pattern(rule(assert("OWN", "cbc:ID = 'x'")))}`), "lib.sch": sch(NS) }, ["OWN"]],
    ["a library with only a variable", { "a.sch": sch(`<let name="v" value="1"/>${pattern(rule(assert("OWN", "$v = 2")))}`), "lib.sch": sch('<let name="w" value="2"/>') }, ["OWN"]],
    ["a library with only a function", { "a.sch": sch(pattern()), "lib.sch": sch('<ns prefix="f" uri="urn:f"/><function xmlns="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" name="f:same" as="xs:boolean"><param name="v" as="xs:string"/><sequence select="$v = $v"/></function>', ' xmlns:f="urn:f"') }, ["OWN"]],
    ["includes at several levels", { "a.sch": sch('<include href="b.sch"/>'), "b.sch": sch('<include href="c.sch"/>'), "c.sch": sch(pattern()) }, ["OWN", "OWN", "OWN"]],
    ["a file with no rules besides one that has some", { "a.sch": sch("<title>Later</title>"), "b.sch": sch(pattern()) }, ["OWN"]],
    ["only reports", { "a.sch": sch(pattern(rule('<report id="OWN" test="true()">yes</report>'))) }, ["OWN"]],
    ["a phase", { "a.sch": sch(`<phase id="x"><active pattern="q"/></phase>${pattern()}${pattern(rule(assert("Q")), "q")}`, ' defaultPhase="x"') }, ["Q"]],
    ["rules without asserts, which only keep later ones from running", { "a.sch": sch(pattern(`${rule("")}${rule()}`) + pattern(rule(assert("Q")), "q")) }, ["Q"]],
    ["an example in documentation of another namespace", { "a.sch": sch(example + pattern(example + rule(example + assert()))) }, ["OWN"]],
    ["an example in a paragraph", { "a.sch": sch(`<p>For example <assert test="x">x</assert></p>${pattern(`<p><rule context="x"/></p>${rule()}`)}`) }, ["OWN"]],
    ["texts and diagnostics", { "a.sch": sch(`<title>T <emph>x</emph></title>${pattern(`<title>P</title>${rule(assert().replace("test=", 'diagnostics="d" test='))}`)}<diagnostics><diagnostic id="d">d</diagnostic></diagnostics>`) }, ["OWN"]],
  ])("may have %s", async (_, files, findings) => {
    expect(await run(own(files))).toEqual(findings)
  })

  it("may have a pattern that another one includes", async () => {
    // Only with a step of one's own: customRuleSet runs each file, and this one is no schema.
    const { ruleSet, files } = own({ "a.sch": sch(pattern(`<include href="b.sch"/>${rule()}`)) })
    const included = pattern(rule(assert("Q")), "q").replace("<pattern", '<pattern xmlns="http://purl.oclc.org/dsdl/schematron"')
    const steps = ruleSet.steps.map((s) => (s.kind === "schematron" ? { ...s, includes: ["custom/own/b.sch"] } : s))
    expect(await run({ ruleSet: { ...ruleSet, steps }, files: { ...files, "custom/own/b.sch": included } })).toEqual(["OWN", "Q"])
  })

  it("may have only an XML Schema", async () => {
    expect(await run(xsd())).toEqual([])
  })

  it.each<readonly [string, Record<string, string>]>([
    ["no file", {}],
    ["no rules", { "a.sch": sch(NS) }],
    ["no rules in several files", { "a.sch": sch('<include href="lib.sch"/>'), "lib.sch": sch(NS) }],
    ["rules without asserts", { "a.sch": sch(pattern(rule(""))) }],
    ["a phase without patterns", { "a.sch": sch(`<phase id="x"/>${pattern()}`, ' defaultPhase="x"') }],
    ["rules only in another namespace", { "a.sch": sch(`<doc xmlns="urn:other"><rule context="/*"/></doc>`) }],
    ["a misspelled pattern", { "a.sch": sch(pattern().replaceAll("pattern", "patterns")) }],
    ["a misspelled pattern besides a right one", { "a.sch": sch(pattern() + pattern(undefined, "q").replaceAll("pattern", "patterns")) }],
    ["a misspelled pattern in an included file", { "a.sch": sch(`<include href="b.sch"/>${pattern()}`), "b.sch": sch(pattern().replaceAll("pattern", "patterns")) }],
    ["a pattern in a misspelled one", { "a.sch": sch(`<phase id="x"><active pattern="p"/><active pattern="q"/></phase>${pattern()}<patterns>${pattern(undefined, "q")}</patterns>`, ' defaultPhase="x"') }],
    ["a misspelled rule besides a right one", { "a.sch": sch(pattern(rule() + rule().replaceAll("rule", "rules"))) }],
    ["a misspelled assert besides a right one", { "a.sch": sch(pattern(rule(assert("Q", "true()") + assert().replace("<assert", "<asert").replace("</assert", "</asert")))) }],
    ["an assert outside a rule", { "a.sch": sch(pattern(rule() + assert("Q"))) }],
  ])("are an error with %s", async (_, files) => {
    await expect(run(own(files))).rejects.toThrow(RuleSetCompileError)
  })
})

describe("a document that custom rules are not for", () => {
  const cii = readFileSync(new URL("./fixtures/xrechnung.cii.xml", import.meta.url), "utf8")
  const root = "/*[local-name() = 'Order']"
  const validate = (document: string, def: Partial<Parameters<typeof customRuleSet>[0]> = {}, ruleSet: string | undefined = "own") =>
    createValidator({ customRuleSets: [customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "a.sch": sch(pattern(rule(assert("OWN", "true()")))) }, ...def })] }).validate(document, ruleSet ? { ruleSet } : {})

  it.each<readonly [string, string, string]>([
    ["is no invoice", "<foo/>", "own@custom is for UBL invoices (ubl-invoice), but the root element of this document is not a UBL Invoice/CreditNote or a CII CrossIndustryInvoice"],
    ["has another syntax", cii, "own@custom is for UBL invoices (ubl-invoice), but this is a CII invoice (cii)"],
    ["has the right name in no namespace", "<Invoice/>", "the root element of this document is not"],
  ])("is an error if it %s", async (_, document, message) => {
    const error = await validate(document).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NoMatchingRuleSet)
    expect((error as Error).message).toContain(message)
  })

  it("is an error that names the specification of the document", async () => {
    await expect(validate(cii)).rejects.toMatchObject({ specificationId: expect.stringContaining("xrechnung") })
  })

  it("is checked if the match of the rule set names it, chosen by hand or not", async () => {
    const match = { xpath: root }
    for (const ruleSet of ["own", ""]) expect(await validate("<Order/>", { match }, ruleSet)).toMatchObject({ valid: true, ruleSet: { id: "own" } })
    await expect(validate("<foo/>", { match })).rejects.toThrow(NoMatchingRuleSet)
    const unclear = validate("<Order/>", { match: { xpath: "/ord:Order" } }) // the prefix is not declared
    await expect(unclear).rejects.toThrow(NoMatchingRuleSet)
    await expect(unclear).rejects.toThrow("Its match /ord:Order cannot be evaluated: ")
  })

  it("is an error if the rules come with the manifest", async () => {
    const { ruleSet, files } = own({ "a.sch": sch(pattern()) })
    const manifest = { syncedAt: "", sources: [], ruleSets: [ruleSet], files: [] }
    await expect(createValidator({ rules: rulesFromMemory(manifest, files as Record<string, string>) }).validate("<foo/>", { ruleSet: "own" })).rejects.toThrow(NoMatchingRuleSet)
  })

  it("is an error if an official schema has its element, but no invoice", async () => {
    const id = '<cbc:ID xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">123</cbc:ID>'
    const official = (await createValidator().ruleSets()).find((r) => r.id === "en16931-ubl-invoice")!
    const copy = createValidator({ customRuleSets: [{ ruleSet: { ...official, id: "own" }, files: {} }] })
    for (const ruleSet of ["own", "en16931-ubl-invoice"]) {
      await expect(copy.validate(id, { ruleSet })).rejects.toThrow(NoMatchingRuleSet)
      // The errors of the schema say more.
      expect(await copy.validate(cii, { ruleSet })).toMatchObject({ valid: false, complete: false })
    }
  })

  it("is an error or not whatever severity the rules have", async () => {
    const id = '<cbc:ID xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">123</cbc:ID>'
    const official = (await createValidator().ruleSets()).find((r) => r.id === "en16931-ubl-invoice")!
    const { ruleSet, files } = own({ "a.sch": sch(pattern()) })
    const steps = [official.steps.find((s) => s.kind === "xsd")!, ...ruleSet.steps]
    for (const severity of ["error", "warning"] as const) {
      const v = createValidator({ customRuleSets: [{ ruleSet: { ...ruleSet, steps, severityOverrides: { OWN: severity, XSD: severity } }, files }] })
      await expect(v.validate(id, { ruleSet: "own" })).rejects.toThrow(NoMatchingRuleSet)
      expect(await v.validate("<foo/>", { ruleSet: "own" })).toMatchObject({ valid: false, findings: [{ ruleId: "XSD", severity }] })
    }
  })

  it.each(["<foo/>", cii])("is never valid because the errors of the schema are only warnings", async (document) => {
    const official = (await createValidator().ruleSets()).find((r) => r.id === "en16931-ubl-invoice")!
    const { ruleSet, files } = own({ "a.sch": sch(pattern(rule(assert("OWN", "true()")))) })
    const schema = official.steps.find((s) => s.kind === "xsd")!
    const run = (steps: typeof official.steps, schematronAfterXsdErrors: boolean, XSD: "error" | "warning" = "warning") =>
      createValidator({ customRuleSets: [{ ruleSet: { ...ruleSet, steps, severityOverrides: { XSD } }, files }] }).validate(document, { ruleSet: "own", schematronAfterXsdErrors })
    for (const after of [false, true]) await expect(run([...ruleSet.steps, schema], after)).rejects.toThrow(NoMatchingRuleSet)
    await expect(run([schema, ...ruleSet.steps], true)).rejects.toThrow(NoMatchingRuleSet)
    // Not valid anyway, and the schema says more.
    expect(await run([schema, ...ruleSet.steps], false)).toMatchObject({ valid: false, complete: false })
    expect(await run([schema, ...ruleSet.steps], true, "error")).toMatchObject({ valid: false, complete: true })
  })

  it("is for an XML Schema to reject, if there is one", async () => {
    const report = await createValidator({ customRuleSets: [xsd()] }).validate("<foo/>", { ruleSet: "own" })
    expect(report).toMatchObject({ valid: false, counts: { error: 1 } })
    expect(report.ruleSet).not.toHaveProperty("noRuleApplied")
  })
})

describe("noRuleApplied", () => {
  const report = (files: Record<string, string>) => createValidator({ customRuleSets: [own(files)] }).validate(ubl, { ruleSet: "own" })
  const on = (context: string, test = "true()") => pattern(`<rule context="${context}">${assert("OWN", test)}</rule>`)

  it.each<readonly [string, Record<string, string>]>([
    ["what they are for is missing", { "a.sch": sch(NS + on("cbc:Missing")) }],
    ["the namespace is wrong", { "a.sch": sch(`<ns prefix="cbc" uri="urn:wrong"/>${on("cbc:ID")}`) }],
    ["only a rule without asserts fits", { "a.sch": sch(pattern(rule("")) + on("missing")) }],
    ["the same goes for every file", { "a.sch": sch(on("missing")), "b.sch": sch(on("missing")) }],
  ])("says that no rule was for the document if %s", async (_, files) => {
    expect(await report(files)).toMatchObject({ valid: true, complete: true, ruleSet: { noRuleApplied: true } })
  })

  it.each<readonly [string, Record<string, string>]>([
    ["a rule holds", { "a.sch": sch(on("/*")) }],
    ["a rule fails", { "a.sch": sch(on("/*", "false()")) }],
    ["one of several files has a rule for it", { "a.sch": sch(on("missing")), "b.sch": sch(on("/*")) }],
    ["it is not known what a rule is for", { "a.sch": sch(on("/*[('a', 'b')]")) }],
  ])("is missing if %s", async (_, files) => {
    expect((await report(files)).ruleSet).not.toHaveProperty("noRuleApplied")
  })

  it("is missing for the official rules, also if they did not run", async () => {
    for (const document of [ubl, ubl.replace(/<cbc:ID>[^<]*<\/cbc:ID>/, "")]) expect((await createValidator().validate(document)).ruleSet).not.toHaveProperty("noRuleApplied")
  })
})
