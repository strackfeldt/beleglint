// Values that JavaScript treats differently than the KoSIT validator (Saxon and Xerces) unless told otherwise.
// packages/conformance compares many more of them with it.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import { BAIL, begin, compileXPath, finish, joined } from "../src/fast/xpath.ts"
import { namesOf } from "../src/schematron/program.ts"
import { createValidator, customRuleSet } from "../src/index.ts"
import { evaluateXPathToString } from "../src/xpath.ts"

const NBSP = "\u00a0"

const names = namesOf({ xs: "http://www.w3.org/2001/XMLSchema" })
const options = { namespaceResolver: (p: string | null) => (p === "xs" ? "http://www.w3.org/2001/XMLSchema" : null) }

/** What an expression gives as text in the engine for all rules, after a check that the fast one agrees or declines. */
const evaluate = (expr: string, values: ReadonlyArray<string>) => {
  const doc = parseDocument(`<r>${values.map((v) => `<v>${v}</v>`).join("")}</r>`)
  const all = evaluateXPathToString(`string(${expr})`, doc.documentElement as never, null, null, options)
  const fast = compileXPath(`string(${expr})`, names, () => undefined)
  const text = fast && joined(fast)
  if (text) {
    begin(treeOfDocument(doc))
    try {
      expect(text(1)).toBe(all)
    } catch (e) {
      if (e !== BAIL) throw e
    } finally {
      finish()
    }
  }
  return all
}

describe("white space is what XML says", () => {
  it.each([
    ["normalize-space(v) = ''", NBSP, "false"],
    ["normalize-space(v) = ''", " &#9;&#10;&#13; ", "true"],
    ["string-length(normalize-space(v))", ` ${NBSP} `, "1"],
    ["matches(v, '^\\s*$')", NBSP, "false"],
    ["matches(v, '^\\S$')", "\u2003", "true"],
    ["v castable as xs:decimal", `${NBSP}1`, "false"],
    ["v castable as xs:decimal", " 1&#10;", "true"],
  ])("%s with %j", (expr, value, expected) => expect(evaluate(expr, [value])).toBe(expected))
})

describe("decimals are exact", () => {
  it.each<[string, string[], string]>([
    ["xs:decimal(v) = 19", ["19.0000000000000001"], "false"],
    ["xs:decimal(v) + 1", ["19.0000000000000001"], "20.0000000000000001"],
    ["sum(v/xs:decimal(.))", ["1000000000000000.01", "0.01", "-1000000000000000"], "0.02"],
    ["xs:decimal(v[1]) = xs:decimal(v[2])", ["9007199254740993", "9007199254740992"], "false"],
    ["max(v/xs:decimal(.))", ["9007199254740992", "9007199254740993"], "9007199254740993"],
    ["round(xs:decimal(v) * 100) div 100", ["1.0049999999999999"], "1"],
    ["string(1 div 30)", [""], "0.033333333333333333"],
    ["string(-1 div 30)", [""], "-0.0333333333333333333"],
    ["string(1 div 10000000000000000000)", [""], "0.0000000000000000001"],
    ["sum((0.1, 0.2, 0e0)) = 0.3", [""], "true"],
    ["string(avg((0.1, 0.2, 0e0)))", [""], "0.09999999999999999"],
    ["1 idiv xs:float('0.1')", [""], "10"],
    ["string(xs:double(v))", ["18446744073709551616"], "1.844674407370955E19"],
    ["xs:decimal(v[1]) - xs:decimal(v[2])", ["119.00", "1000000000000000.00"], "-999999999999881"],
    ["xs:decimal(v) div 3", ["1"], "0.333333333333333333"],
    ["xs:decimal(v) * xs:decimal(v)", ["123456789012345678901234567890"], "15241578753238836750495351562536198787501905199875019052100"],
    ["count(distinct-values(v/xs:decimal(.)))", ["19", "19.00", "19.0000000000000001"], "2"],
    ["string(xs:integer(xs:double(v)))", ["1e23"], "100000000000000000000000"],
    ["string(xs:integer(xs:double(v)))", ["9223372036854775808"], "9223372036854775807"],
    ["string(xs:integer(xs:float(v)))", ["1e20"], "100000002004087730000"],
    ["string(xs:decimal(xs:double(v)))", ["1e23"], "99999999999999991611392"],
    ["xs:integer(v) = xs:float(v)", ["16777217"], "false"],
    ["xs:float(v) = xs:integer(v)", ["16777217"], "true"],
    ["xs:decimal(v) = xs:float(v)", ["0.1"], "true"],
    ["count(index-of(v, 1))", ["1", "1", "2", "1"], "0"],
    ["count(index-of(v, '1'))", ["1", "1", "2", "1"], "3"],
    // Not by the standard, but KoSIT's validator tells them apart when one side is the text of the invoice.
    ["v = round(sum(v) * 10 * 10) div 100", ["-0.00"], "true"],
    ["v[2] = sum(v[1])", ["-0.00", "0.00"], "false"],
  ])("%s with %j", (expr, values, expected) => expect(evaluate(expr, values)).toBe(expected))
})

describe("text consists of characters, not of UTF-16 units", () => {
  it.each([
    ["string-length(v)", "😀😀", "2"],
    ["substring(v, 2, 1)", "a😀b", "😀"],
    ["lower-case(v)", "ΣΣ", "σσ"],
    ["upper-case(v)", "ßäŉ", "SSÄʼN"],
    // Newer than the tables of the reference.
    ["upper-case(v)", "ა\u0282", "ა\u0282"],
    ["matches(v, '^\\d$')", "\u{10D40}", "false"],
    ["matches(v, '^\\D$')", "\u{10D40}", "true"],
    ["matches(v, '^\\d$')", "٣", "true"],
    ["matches(v, '^\\w$')", "§", "false"],
    ["matches(v, '^[^\\w]$')", "ა", "false"],
    ["matches(v, '^\\p{Lu}')", "Ä", "true"],
    ["replace(v, '(a)', '$01')", "a", "a1"],
    ["replace(v, '(a)(b)', '$02')", "ab", "ab2"],
    ["v castable as xs:date", "2026-01-01+14:01", "true"],
    ["v castable as xs:dateTime", "2026-01-01T00:00:00+14:01", "false"],
    ["matches(v, '^.$')", "😀", "true"],
    ["translate(v, '😀', 'x')", "a😀", "ax"],
    ["compare(v, '\uff21')", "😀", "1"],
    ["matches(v, '^\\d+$')", "٣", "true"],
    ["replace(v, '\\W', '')", "a_-b", "ab"],
  ])("%s with %j", (expr, value, expected) => expect(evaluate(expr, [value])).toBe(expected))
})

it.each(["max", "min", "sum"])("%s takes very many values", (name) => {
  const many = Array.from({ length: 150_000 }, () => "1")
  expect(evaluate(`${name}(v/xs:decimal(.))`, many)).toBe(name === "sum" ? "150000" : "1")
  expect(evaluate(`${name}(for $x in v return 1)`, many)).toBe(name === "sum" ? "150000" : "1")
})

describe("a whole invoice", () => {
  const cii = readFileSync(new URL("./fixtures/xrechnung.cii.xml", import.meta.url), "utf8")
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  const v = createValidator()
  const rulesOf = async (xml: string) => (await v.validate(xml)).findings.map((f) => f.ruleId)
  const replaced = (xml: string, from: RegExp, to: string) => {
    expect(xml).toMatch(from)
    return xml.replace(from, to)
  }

  it("counts a no-break space as content, like KoSIT", async () => {
    const reference = /(<ram:BuyerReference>)[^<]*/
    expect(await rulesOf(replaced(cii, reference, "$1 "))).toContain("BR-DE-15")
    expect(await rulesOf(replaced(cii, reference, `$1${NBSP}`))).not.toContain("BR-DE-15")
    const city = /(<ram:SellerTradeParty>[\s\S]*?<ram:CityName>)[^<]*/
    expect(await rulesOf(replaced(cii, city, "$1 "))).toContain("BR-DE-3")
    expect(await rulesOf(replaced(cii, city, `$1${NBSP}`))).not.toContain("BR-DE-3")
  })

  it("notices a difference beyond the digits of a double", async () => {
    const total = /(<cbc:TaxInclusiveAmount[^>]*>)([^<]*)/
    expect(await rulesOf(ubl)).not.toContain("BR-CO-15")
    expect(await rulesOf(replaced(ubl, total, "$1$2" + (/\./.test(total.exec(ubl)![2]!) ? "" : ".00") + "000000000000000001"))).toContain("BR-CO-15")
  })

  it.each([1_000n, 100_000_000_001n, 123_456_789_012_345_678_901_234_567n])("accepts correct totals of any size: %s times as much", async (factor) => {
    const large = ubl.replace(/(<cbc:(?:\w*Amount)\b[^>]*>)(-?)([\d.]+)/g, (_, tag: string, sign: string, amount: string) => {
      const [whole, fraction = ""] = amount.split(".")
      const cents = (BigInt(whole! + fraction.padEnd(2, "0")) * factor).toString().padStart(3, "0")
      return `${tag}${sign}${cents.slice(0, -2)}.${cents.slice(-2)}`
    })
    expect(large).not.toBe(ubl)
    const { valid, findings } = await v.validate(large)
    expect([findings, valid]).toEqual([[], true])
    const wrong = replaced(large, /(<cbc:PayableAmount[^>]*>\d*)(\d)(\.)/, "$1$2$3".replace("$2", "9"))
    if (wrong !== large) expect((await v.validate(wrong)).valid).toBe(false)
  })

  it("rejects a date that does not exist, and accepts one with white space around it", async () => {
    const date = /(<cbc:IssueDate>)([^<]*)/
    expect(await rulesOf(replaced(ubl, date, "$12026-02-30"))).toContain("XSD")
    expect(await rulesOf(replaced(ubl, date, "$1 $2\n"))).not.toContain("XSD")
  })
})

it("uses the functions of the file that it includes, not those of another one with the same path", async () => {
  const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
    <ns prefix="u" uri="urn:u"/><include href="functions.sch"/>
    <pattern><rule context="/*"><assert id="OWN" test="u:ok(.)">not ok</assert></rule></pattern></schema>`
  const functions = (result: string) => `<xsl:function xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" name="u:ok" as="xs:boolean"><xsl:param name="x"/><xsl:sequence select="${result}"/></xsl:function>`
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  for (const [result, count] of [["true()", 0], ["false()", 1], ["true()", 0]] as const) {
    const { ruleSet, files } = customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "own.sch": sch, "functions.sch": functions(result) } })
    const own = { ruleSet: { ...ruleSet, steps: ruleSet.steps.slice(0, 1) }, files }
    const r = await createValidator({ customRuleSets: [own] }).validate(ubl, { ruleSet: "own" })
    expect(r.findings).toHaveLength(count)
  }
})

it("resolves the prefixes in a function as the schema that includes it does", async () => {
  const sch = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
    <ns prefix="u" uri="urn:u"/><include href="names.sch"/><include href="functions.sch"/>
    <pattern><rule context="/*"><assert id="OWN" test="u:ok(.)">not ok</assert></rule></pattern></schema>`
  const names = (cbc: string) => `<ns xmlns="http://purl.oclc.org/dsdl/schematron" prefix="cbc" uri="${cbc}"/>`
  const functions = '<xsl:function xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" name="u:ok" as="xs:boolean"><xsl:param name="x"/><xsl:sequence select="exists($x/cbc:ID)"/></xsl:function>'
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  const right = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
  for (const cbc of [right, "urn:other", right]) {
    const { ruleSet, files } = customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "own.sch": sch, "names.sch": names(cbc), "functions.sch": functions } })
    const r = await createValidator({ customRuleSets: [{ ruleSet: { ...ruleSet, steps: ruleSet.steps.slice(0, 1) }, files }] }).validate(ubl, { ruleSet: "own" })
    expect(r.findings).toHaveLength(cbc === right ? 0 : 1)
  }
})

it.each(["%zz", " a  %zz\n", "%'&amp;z' is not", `%${"z".repeat(5000)}`])("reports a wrong URI once for each place: %j", async (uri) => {
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  const reference = `<cac:AdditionalDocumentReference><cbc:ID schemeURI="${uri}">1</cbc:ID></cac:AdditionalDocumentReference>`
  const r = await createValidator().validate(ubl.replace("<cac:AccountingSupplierParty>", `${reference}${reference}$&`))
  expect(r.findings.map((f) => f.ruleId)).toEqual(["XSD", "XSD"])
})

it.each([["http://", "http ://"], ["http ://", "http://"]])("reports both of two similar wrong URIs: %j and %j", async (...uris) => {
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  const references = uris.map((uri) => `<cac:AdditionalDocumentReference><cbc:ID schemeURI="${uri}">1</cbc:ID></cac:AdditionalDocumentReference>`).join("")
  const r = await createValidator().validate(ubl.replace("<cac:AccountingSupplierParty>", `${references}$&`))
  expect(r.findings).toHaveLength(2)
  for (const uri of uris) expect(r.findings.filter((f) => f.message.includes(`'${uri}'`))).toHaveLength(1)
})

it("reports wrong base64 once, whoever finds it", async () => {
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  const reference = (data: string) => `<cac:AdditionalDocumentReference><cbc:ID>1</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="a.pdf">${data}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>`
  const r = await createValidator().validate(ubl.replace("<cac:AccountingSupplierParty>", `${reference("ab$$c")}${reference("QUJD\u00a0")}$&`))
  expect(r.findings.map((f) => f.ruleId)).toEqual(["XSD", "XSD"])
})

it("rejects a date with a digit that is one only in a newer Unicode", async () => {
  const cii = readFileSync(new URL("./fixtures/xrechnung.cii.xml", import.meta.url), "utf8")
  const v = createValidator()
  expect((await v.validate(cii)).valid).toBe(true)
  const r = await v.validate(cii.replace(/(<ram:IssueDateTime><udt:DateTimeString format="102">2)0/, "$1\u{10D40}"))
  expect([r.valid, r.complete]).toEqual([false, true])
  expect(r.findings.map((f) => f.ruleId)).toEqual(expect.arrayContaining(["CII-DT-097", "BR-TMP-7"]))
})

it.each([
  ["xs:dateTime(v[1]) - xs:dateTime(v[2])", ["2026-01-01T01:00:00.0001+01:00", "2026-01-01T00:00:00Z"]],
  ["matches(v, '\\p{L}')", ["ა"]],
  ["count(distinct-values((xs:float(v), xs:decimal(v))))", ["16777217"]],
])("does not guess: %s", (expr, values) => expect(() => evaluate(expr, values)).toThrow())

it.each([
  ["zeros after the point", (n: number) => `0.${"0".repeat(n)}1`],
  ["zeros inside", (n: number) => `1${"0".repeat(n)}1`],
  ["digits", (n: number) => "7".repeat(n)],
  ["blanks inside", (n: number) => `1${" ".repeat(n)}1`],
])("reads long values in linear time: %s", (_, value) => {
  const read = (n: number) => {
    const start = performance.now()
    try {
      evaluate("xs:decimal(v) > 0", [value(n)])
    } catch {
      // Too many digits, or no number.
    }
    return performance.now() - start
  }
  read(1000)
  // With a square, half a million would take minutes.
  expect(read(500_000)).toBeLessThan(2000)
})

it("leaves URIs in the user's own schema to libxml2", async () => {
  const xsd = '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="a" type="xs:anyURI"/></xs:schema>'
  const { ruleSet } = customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: {} })
  const own = { ruleSet: { ...ruleSet, steps: [{ kind: "xsd" as const, name: "own", schema: "own.xsd", files: ["own.xsd"] }] }, files: { "own.xsd": xsd } }
  const errors = async (uri: string) => (await createValidator({ customRuleSets: [own] }).validate(`<a>${uri}</a>`, { ruleSet: "own" })).findings.length
  expect([await errors("http://example.com/a"), await errors("http://x?a=[b]")]).toEqual([0, 1])
})

it("reads XML like KoSIT's validator also where that is unusual", async () => {
  const ubl = readFileSync(new URL("./fixtures/en16931.ubl.xml", import.meta.url), "utf8")
  const v = createValidator()
  const version = (n: string, xml = ubl) => xml.replace('version="1.0"', `version="${n}"`)
  expect((await v.validate(version("1.1"))).valid).toBe(true)
  await expect(v.validate(version("1.2"))).rejects.toThrow(/XML version 1.2/)
  await expect(v.validate(version("1.1", ubl.replace("<cbc:DocumentCurrencyCode", "<cbc:Note>\u0090</cbc:Note>$&")))).rejects.toThrow(/control characters/)
  await expect(v.validate(ubl.replace("<cbc:DocumentCurrencyCode", "<?\u0370 a?>$&"))).rejects.toThrow(/not supported in names/)
})
