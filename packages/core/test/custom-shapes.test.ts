// Which custom rule sets are an error because they, or some of their rules, would check nothing, and which are fine.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createValidator, customRuleSet, RuleSetCompileError } from "../src/index.ts"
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
