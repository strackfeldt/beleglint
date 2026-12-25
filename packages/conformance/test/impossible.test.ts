import assert from "node:assert/strict"
import { it } from "node:test"
import type { RuleSet } from "beleglint"
import { impossibleIn } from "../src/impossible.ts"

const xsd = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:t="urn:t" targetNamespace="urn:t">
  <xs:element name="Root" type="t:Root"/>
  <xs:complexType name="Root"><xs:sequence>
    <xs:element name="One" type="t:Text"/>
    <xs:element name="Some" type="t:Tax" maxOccurs="unbounded"/>
    <xs:element name="Maybe" type="t:Text" minOccurs="0"/>
  </xs:sequence></xs:complexType>
  <xs:complexType name="Tax"><xs:sequence><xs:element name="Code" type="t:Text"/><xs:element name="Rate" type="t:Text" minOccurs="0"/></xs:sequence></xs:complexType>
  <xs:complexType name="Text"><xs:simpleContent><xs:extension base="xs:token"><xs:attribute name="must" type="xs:token" use="required"/><xs:attribute name="may" type="xs:token"/></xs:extension></xs:simpleContent></xs:complexType>
</xs:schema>`

/** Whether an assert with this test and context cannot fail, and cannot hold. */
const judge = (context: string, test: string, { before = "", lets = "", kind = "assert" } = {}) => {
  const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron"><pattern>${before}<rule context="${context}">${lets}<${kind} id="X" test="${test}">x</${kind}></rule></pattern></schema>`
  const rs = { id: "t", steps: [{ kind: "xsd", name: "", schema: "a.xsd", files: [] }, { kind: "schematron", name: "", file: "a.sch", includes: ["codes.xml"] }] } as unknown as RuleSet
  const files: Record<string, string> = { "a.xsd": xsd, "a.sch": sch, "codes.xml": '<codedb><cl id="1"><enumeration value="A"/></cl></codedb>' }
  const { failing, holding } = impossibleIn(rs, [], (path) => files[path]!)
  return [failing.has("X"), holding.has("X")]
}
const [NEITHER, CANNOT_FAIL, CANNOT_HOLD, NOWHERE] = [[false, false], [true, false], [false, true], [true, true]]

it("knows what the schema rules out", () => {
  const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<boolean>]> = [
    ["/t:Root", "count(t:One) = 1", CANNOT_FAIL],
    ["/t:Root", "t:One and t:Some", CANNOT_FAIL],
    ["/t:Root", "count(t:Some) = 1", NEITHER],
    ["/t:Root", "count(t:Some) >= 1", CANNOT_FAIL],
    ["/t:Root", "count(t:Some) >= 2", NEITHER],
    ["/t:Root", "count(//t:Rate) &lt;= 1", NEITHER],
    ["/t:Root", "t:Maybe", NEITHER],
    ["/t:Root", "count(t:Maybe) &lt;= 1", CANNOT_FAIL],
    ["/t:Root", "t:Other", CANNOT_HOLD],
    ["/t:Root", "not(t:One)", CANNOT_HOLD],
    ["//t:One", "@must", CANNOT_FAIL],
    ["//t:One", "@may", NEITHER],
    ["//t:One", ". != ''", NEITHER],
    ["//t:Code", "../../t:One", CANNOT_FAIL],
    ["//t:Code", "../t:Rate", NEITHER],
    ["//t:Other", "true()", NOWHERE],
    ["t:Root/t:Code", "true()", NOWHERE],
    ["t:One[not(@must)]", "true()", NOWHERE],
    ["//t:Maybe", "something-else(.)", NEITHER],
    ["/t:Root", "t:Maybe or not(t:Maybe)", CANNOT_FAIL],
    ["/t:Root", "t:Maybe and not(t:Maybe)", CANNOT_HOLD],
    ["/t:Root", "t:Maybe and not(t:Some/t:Rate)", NEITHER],
    ["/t:Root", "every $r in t:Other/xs:decimal(.) satisfies $r = 1", CANNOT_FAIL],
    ["/t:Root", "every $r in t:Maybe/xs:decimal(.) satisfies $r = 1", NEITHER],
  ]
  for (const [context, test, expected] of cases) assert.deepEqual([context, test, judge(context, test)], [context, test, expected])
})

it("believes the context, but only about its own nodes", () => {
  const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<boolean>]> = [
    ["//t:One[@may]", "@may", CANNOT_FAIL],
    ["//t:One[@may='x']", "@may = 'x'", CANNOT_FAIL],
    ["//t:One[@may='x']", "@may = 'y'", CANNOT_HOLD],
    ["//t:One[not(not(@may)) and @must='x']", "@may", CANNOT_FAIL],
    ["//t:One[not(@may)]", "@may", CANNOT_HOLD],
    ["//t:One[@may or @must]", "@may", NEITHER],
    ["//t:Some[t:Rate]/t:Code", "../t:Rate", CANNOT_FAIL],
    // Another one may have another code, or none of what this one has.
    ["//t:Some[t:Code='O']", "not(//t:Some[t:Code != 'O'])", NEITHER],
    ["//t:Some[t:Code='O']", "not(../t:Some[t:Code != 'O'])", NEITHER],
    ["//t:Some[t:Rate]", "count(//t:Some[t:Rate]) = count(//t:Some)", NEITHER],
    ["/t:Root[t:Some/t:Code='O']", "t:Some/t:Code = 'O'", NEITHER],
  ]
  for (const [context, test, expected] of cases) assert.deepEqual([context, test, judge(context, test)], [context, test, expected])
})

it("knows that a node goes to the first rule for it", () => {
  assert.deepEqual(judge("//t:One", "false()", { before: '<rule context="t:One"/>' }), NOWHERE)
  assert.deepEqual(judge("//t:One", "false()", { before: '<rule context="t:One[@may]"/>' }), CANNOT_HOLD)
  assert.deepEqual(judge("//t:One", "true()", { kind: "report" }), CANNOT_HOLD)
})

it("looks up codes if the value is known", () => {
  const lookup = "document('codes.xml')/codedb/cl[@id=1]/enumeration[@value=$v]"
  const lets = '<let name="v" value="."/>'
  assert.deepEqual(judge("//t:Some/t:Code", lookup, { lets }), NEITHER)
  assert.deepEqual(judge("//t:One/@may[.='A']", lookup, { lets }), NEITHER)
  const v = '<let name="v" value="@may"/>'
  assert.deepEqual(judge("//t:One[@may='A']", lookup, { lets: v }), CANNOT_FAIL)
  assert.deepEqual(judge("//t:One[@may='B']", lookup, { lets: v }), NEITHER)
})
