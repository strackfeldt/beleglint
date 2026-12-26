// Values that JavaScript treats differently than the KoSIT validator (Saxon and Xerces) unless told otherwise.
// packages/conformance compares many more of them with it.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import { BAIL, begin, compileXPath, finish, joined } from "../src/fast/xpath.ts"
import { namesOf } from "../src/schematron/program.ts"
import { createValidator, customRuleSet } from "../src/index.ts"
import { decodeXml } from "../src/input.ts"
import { isAnyURI, lowerCase, translatePattern, upperCase } from "../src/fast/text.ts"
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
  const version = (n: string) => ubl.replace('version="1.0"', `version="${n}"`)
  for (const n of ["1.1", "1.2"]) await expect(v.validate(version(n))).rejects.toThrow(`XML ${n} is not supported`)
  await expect(v.validate(ubl.replace("<cbc:DocumentCurrencyCode", "<?\u0370 a?>$&"))).rejects.toThrow(/does not allow in names/)
})

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const encodings: Readonly<Record<string, (xml: string) => string | Uint8Array>> = {
  text: (xml) => xml,
  "text with a mark": (xml) => "\ufeff" + xml,
  "UTF-8": (xml) => new TextEncoder().encode(xml),
  "UTF-8 with a mark": (xml) => new TextEncoder().encode("\ufeff" + xml),
  "UTF-16LE": (xml) => new Uint8Array(Buffer.from("\ufeff" + xml.replace("UTF-8", "UTF-16"), "utf16le")),
  "UTF-16BE": (xml) => new Uint8Array(Buffer.from("\ufeff" + xml.replace("UTF-8", "UTF-16"), "utf16le").swap16()),
  "ISO-8859-1": (xml) => new Uint8Array(Buffer.from(xml.replace("UTF-8", "ISO-8859-1"), "latin1")),
}
it.each(Object.keys(encodings))("looks at the XML version and control characters in %s", async (name) => {
  const v = createValidator()
  const check = (version: string, note: string) => v.validate(encodings[name]!(fixture("en16931.ubl.xml").replace('version="1.0"', `version="${version}"`).replace("<cbc:DocumentCurrencyCode", `<cbc:Note>${note}</cbc:Note>$&`)))
  expect((await check("1.0", "a\x7f")).valid).toBe(true)
  for (const n of ["1.1", "1.2"]) await expect(check(n, "a")).rejects.toThrow(`XML ${n} is not supported`)
})

it("rejects a second byte order mark", async () => {
  for (const encode of Object.values(encodings).slice(0, 4)) await expect(createValidator().validate(encode("\ufeff\ufeff" + fixture("en16931.ubl.xml")))).rejects.toThrow(/byte order mark/)
})

it.each(["UTF-16", "ISO-8859-1", "x-none"])("ignores that text says it is %s", async (encoding) => {
  // Longer in UTF-8, and not valid for a schema that reads it as something else.
  const xml = fixture("en16931.ubl.xml").replace("UTF-8", encoding).replace(/(<cbc:IssueDate>)([^<]*)/, "$1 $2")
  expect((await createValidator().validate(xml)).valid).toBe(true)
  const r = await createValidator().validate(xml.replace(/<cbc:IssueDate>[^<]*/, "<cbc:IssueDate>ä"))
  expect(r.findings.map((f) => f.message).join()).toContain("'ä'")
})

it.each([
  ["Czech", "účetnictví", "ČísloObjednávky"],
  ["Polish", "poł", "NumerZamówienia"],
  ["Hungarian", "könyvelés", "űrlapőr"],
  ["Greek", "λογιστήριο", "ΑριθμόςΤιμολογίου"],
  ["Ukrainian", "облік", "НомерРахунку"],
])("reads names in %s", async (_, prefix, name) => {
  const v = createValidator()
  const ubl = fixture("en16931.ubl.xml")
  const extended = (uri: string) =>
    ubl.replace(
      /<(?:\w+:)?Invoice\b[^>]*>/,
      `$&<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent><${prefix}:${name} xmlns:${prefix}="${uri}" ${prefix}:${name}="1" ${name}="2"/></e:ExtensionContent></e:UBLExtension></e:UBLExtensions>`,
    )
  for (const xml of [ubl.replace("<cbc:DocumentCurrencyCode", `<?${name} a?>$&`), ubl.replace("<cbc:DocumentCurrencyCode", `<cbc:Note xmlns:${prefix}="urn:a">a</cbc:Note>$&`), extended("urn:a"), extended(`http://example.com/${name}`), extended("a b")])
    expect((await v.validate(xml)).valid).toBe(true)
  expect((await v.validate(fixture("xrechnung.cii.xml").replace(/<rsm:ExchangedDocument>/, `<?${name} a?>$&`))).valid).toBe(true)
})

describe("text that means something elsewhere", () => {
  const TEXTS = ["]]&gt;", "&amp;", "&amp;lt;", "&lt;", "&lt;/v>", "&gt;", "&quot;", "&apos;", "' is not a valid value of the atomic type 'xs:date'.", "&#9;", "&#10;", "&#13;", "\x7f", "&#x85;", "{$x}(:", "$1$&amp;\\1", "<![CDATA[<a>&]]>"]
  it.each(["en16931.ubl.xml", "xrechnung.cii.xml"])("does not get in the way of the check of %s", { timeout: 60_000 }, async (name) => {
    const v = createValidator()
    const xml = fixture(name)
    const places = [...xml.matchAll(/>([^<>\s][^<>]*)<\/|\s(?!xmlns|version|encoding)[\w:]+="([^"]*)"/g)]
    expect(places.length).toBeGreaterThan(20)
    for (const [i, m] of places.entries()) {
      const value = m[1] ?? m[2]!
      const at = m.index + m[0].indexOf(m[1] === undefined ? `"${value}"` : `>${value}`) + 1
      // Every place gets every text over time, with and without the old value and blanks around.
      for (const [j, text] of TEXTS.entries()) {
        if (m[1] === undefined && text.includes("<")) continue
        const changed = [text, ` ${text} `, ` ${value}${text} `][(i + j) % 3]!
        const report = await v.validate(xml.slice(0, at) + changed + xml.slice(at + value.length)).catch((e: Error) => e)
        // The specification identifier decides about the rule set.
        if (report instanceof Error) expect(report.name).toBe("beleglint/NoMatchingRuleSet")
        else expect(report.problems).toEqual([])
      }
    }
  })

  it.each(TEXTS)("is no date: %j", async (text) => {
    const r = await createValidator().validate(fixture("en16931.ubl.xml").replace(/(<cbc:IssueDate>)([^<]*)/, (_, tag: string, v: string) => `${tag} ${v}a${text} `))
    expect([r.valid, r.findings.some((f) => f.ruleId === "XSD")]).toEqual([false, true])
  })

  it("is an input error if it is too much for the XML Schema check", async () => {
    const deep = fixture("en16931.ubl.xml").replace("<cbc:DocumentCurrencyCode", `<cbc:Note>${"<a>".repeat(400)}${"</a>".repeat(400)}</cbc:Note>$&`)
    const result = await createValidator().validate(deep).catch((e: Error) => e)
    if (result instanceof Error) expect(result.name).toBe("beleglint/InputError")
    else expect(result.valid).toBe(false)
  })
})

it("does not take an xml:id for more than any attribute", async () => {
  const xml = fixture("en16931.ubl.xml").replace(
    /<(?:\w+:)?Invoice\b[^>]*>/,
    '$&<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent><p:a xmlns:p="urn:p" xml:id="1 2"><p:a xml:id="b"/><p:a xml:id="b"/></p:a></e:ExtensionContent></e:UBLExtension></e:UBLExtensions>',
  )
  expect((await createValidator().validate(xml)).valid).toBe(true)
})

const ownSchema = (test: string, functions = "") => `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><ns prefix="u" uri="urn:u"/><ns prefix="xs" uri="http://www.w3.org/2001/XMLSchema"/>${functions}
  <pattern><rule context="/*"><assert id="OWN" test="${test}">not ok</assert></rule></pattern></schema>`

it("tells functions apart that differ only in white space", async () => {
  const functions = (blank: string) => `<xsl:function name="u:ok" as="xs:boolean"><xsl:param name="x"/><xsl:sequence select="normalize-space('${blank}') = ''"/></xsl:function>`
  for (const [blank, valid] of [[" ", true], [NBSP, false], [" ", true], ["\u3000", false]] as const) {
    const own = customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "own.sch": ownSchema("u:ok(.)", functions(blank)) } })
    expect((await createValidator({ customRuleSets: [own] }).validate(fixture("en16931.ubl.xml"), { ruleSet: "own" })).valid).toBe(valid)
  }
})

it("is neither valid nor complete if a rule could not be evaluated", async () => {
  const own = customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "own.sch": ownSchema("matches('Σ', '\\p{Lu}')") } })
  const r = await createValidator({ customRuleSets: [own] }).validate(fixture("en16931.ubl.xml"), { ruleSet: "own" })
  expect([r.valid, r.complete, r.problems.map((p) => p.ruleId)]).toEqual([false, false, ["OWN"]])
})

it("says so if it cannot tell whether a rule set is for the document", async () => {
  const xpath = "matches('Σ', '\\p{Lu}')"
  const own = customRuleSet({ id: "en16931-ubl-invoice", syntax: "ubl-invoice", match: { xpath, namespaces: {} }, schematron: { "own.sch": ownSchema("false()") } })
  const v = createValidator({ customRuleSets: [own] })
  const r = await v.validate(fixture("en16931.ubl.xml"))
  expect([r.valid, r.complete]).toEqual([false, false])
  expect(r.problems).toEqual([{ step: "selection", ruleId: undefined, expr: xpath, error: expect.stringContaining(`${own.ruleSet.id}@${own.ruleSet.version}`) }])
  // Nothing else is for this document.
  await expect(v.validate("<a/>")).rejects.toThrow(/en16931-ubl-invoice@.*matches\(/)
  // Whoever asks for a rule set does not need the match.
  expect((await v.validate(fixture("en16931.ubl.xml"), { ruleSet: `${own.ruleSet.id}@${own.ruleSet.version}` })).problems).toEqual([])
})

it.each([
  ["xs:dateTime(v[1]) > xs:dateTime(v[2])", ["2026-01-01T00:00:00.999999999Z", "2026-01-01T00:00:01Z"]],
  ["xs:dateTime(v[1]) - xs:dateTime(v[2])", ["2026-01-01T00:00:00.999999999Z", "2026-01-01T00:00:00Z"]],
  ["xs:time(v[1]) - xs:time(v[2])", ["00:00:00.999999999Z", "00:00:00Z"]],
  ["xs:time(v[1]) = xs:time(v[2])", ["00:00:00.0000001Z", "00:00:00Z"]],
])("does not round times: %s", (expr, values) => expect(() => evaluate(expr, values)).toThrow(/milliseconds/))

it("calculates with every millisecond", () => {
  for (let i = 0; i < 1000; i++) {
    const fraction = `0.${String(i).padStart(3, "0")}`
    const expected = i === 0 ? "PT0S" : `PT${String(i / 1000)}S`
    expect(evaluate("xs:time(v[1]) - xs:time(v[2])", [`00:00:0${fraction}Z`, "00:00:00Z"])).toBe(expected)
  }
})

it.each([
  ["http://[::ffff:192.168.01.01]", true],
  ["http://[::ffff:192.168.001.255]", true],
  ["http://[1:2:3:4:5:6:1.2.3.4]:80/", true],
  ["http://[1:2:3:4:5:6:7::]", true],
  ["http://[::]", true],
  ["http://[::ffff:192.168.1.256]", false],
  ["http://[::ffff:192.168.0001.1]", false],
  ["http://[1:2:3:4:5:6:7:1.2.3.4]", false],
  ["http://[1:2:3:4:5:6:7:8::]", false],
  ["http://[1::2::3]", false],
  ["http://[1.2.3.4]", false],
  ["http://[::00001]", false],
])("knows whether %s is an address", (uri, valid) => expect(isAnyURI(uri)).toBe(valid))

it("does not ask JavaScript about upper and lower case", () => {
  // What a newer version of Node could know.
  const [upper, lower] = [String.prototype.toUpperCase, String.prototype.toLowerCase]
  try {
    String.prototype.toUpperCase = function () { return /[^\0-\x7f]/.test(this as string) ? "?" : upper.call(this) }
    String.prototype.toLowerCase = function () { return /[^\0-\x7f]/.test(this as string) ? "?" : lower.call(this) }
    expect([upperCase("aßéσςǆ\u{10428}ა"), lowerCase("AÉΣİǅ\u{10400}ᲐᲐ")]).toEqual(["ASSÉΣΣǄ\u{10400}ა", "aéσi̇ǆ\u{10428}ᲐᲐ"])
  } finally {
    String.prototype.toUpperCase = upper
    String.prototype.toLowerCase = lower
  }
})

const declares = (declaration: string, xml = fixture("en16931.ubl.xml")) => xml.replace(/^<\?xml[^>]*\?>/, declaration)
const latin1 = (xml: string) => new Uint8Array(Buffer.from(xml, "latin1"))
it.each(["US-ASCII", "ASCII", "ANSI_X3.4-1968"])("finds bytes that %s does not have", async (encoding) => {
  const xml = (note: string) => latin1(declares(`<?xml version="1.0" encoding="${encoding}"?>\r\n`).replace(/[^\0-\x7f]/g, "?").replace("<cbc:DocumentCurrencyCode", `<cbc:Note>${note}</cbc:Note>$&`))
  expect((await createValidator().validate(xml("a"))).valid).toBe(true)
  await expect(createValidator().validate(xml("\xe4"))).rejects.toThrow(/not valid for encoding/)
})

it("rejects a declaration that cannot be true, and names that only browsers know", async () => {
  const v = createValidator()
  const says = (encoding: string) => declares(`<?xml version="1.0" encoding="${encoding}"?>`).replace(/[^\0-\x7f]/g, "?")
  const utf16 = (s: string) => new Uint8Array(Buffer.from(s, "utf16le"))
  for (const bytes of [utf16("\ufeff" + says("UTF-16")), utf16(says("UTF-16")), utf16("\ufeff" + says("utf-16le")), latin1("\xef\xbb\xbf" + says("ISO-8859-1"))]) expect((await v.validate(bytes)).valid).toBe(true)
  for (const bytes of [utf16("\ufeff" + says("UTF-8")), utf16("\ufeff" + says("UTF-16BE")), latin1(says("UTF-16")), latin1("\xef\xbb\xbf" + says("UTF-16"))]) await expect(v.validate(bytes)).rejects.toThrow(/declares/)
  const bare = utf16(says("UTF-16").replace(/^<\?xml[^>]*\?>\s*(?:<!--[^]*?-->\s*)*/, ""))
  for (const bytes of [bare, new Uint8Array(Buffer.from(bare).swap16())]) await expect(v.validate(bytes)).rejects.toThrow(/well-formed/)
  for (const name of ["macintosh", "x-user-defined", "x-none"]) await expect(v.validate(latin1(says(name)))).rejects.toThrow(/encoding/)
})

it("reads a long declaration", async () => {
  const xml = (encoding: string) => declares(`<?xml version="1.0"${" ".repeat(220)}encoding="${encoding}"?>`).replace("<cbc:DocumentCurrencyCode", "<cbc:Note>\xe4</cbc:Note>$&")
  expect((await createValidator().validate(xml("UTF-16"))).valid).toBe(true)
  const bytes = latin1(xml("ISO-8859-1").replace(/[^\0-\xff]/g, "?"))
  expect((await createValidator().validate(bytes)).valid).toBe(true)
  expect(decodeXml(bytes)).toContain("<cbc:Note>ä</cbc:Note>")
})

it("accepts any number of namespaces that are no URIs", async () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => `xmlns:p${i}="a b ${i}"`).join(" ")
  const v = createValidator()
  for (const count of [100, 101, 5000]) {
    const { findings } = await v.validate(fixture("en16931.ubl.xml").replace(/<\/(\w+:)?Invoice>\s*$/, (end) => `<x ${many(count)}/>${end}`))
    expect(findings.map((f) => f.message)).toEqual([expect.stringMatching(/x': This element is not expected/)])
  }
})
it("reads all other namespaces as they are beside many that are no URIs", async () => {
  const extension = (inside: string) =>
    fixture("en16931.ubl.xml").replace(/<(?:\w+:)?Invoice\b[^>]*>/, (start) => `${start}<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent>${inside}</e:ExtensionContent></e:UBLExtension></e:UBLExtensions>`)
  const messages = async (item: string, count: number) => {
    const many = Array.from({ length: count }, (_, i) => ` xmlns:p${i}="a b ${i}"`).join("")
    return (await createValidator().validate(extension(item).replace(/<(?:\w+:)?Invoice\b/, `$&${many}`))).findings.map((f) => f.message)
  }
  for (const item of ['<item xmlns="">data</item>', '<item xmlns="https://example.org/schema?v=1">data</item>', '<item xmlns="a b">data</item>']) {
    const few = await messages(item, 1)
    for (const count of [99, 100, 300]) expect(await messages(item, count), item).toEqual(few)
  }
  expect(await messages('<item xmlns="">data</item>', 300)).not.toEqual([])
})
it("accepts one that is no URI for libxml2 however often it is there", async () => {
  for (const count of [99, 100, 300]) {
    const many = Array.from({ length: count }, (_, i) => ` xmlns:p${i}="http://example.org:abc"`).join("")
    for (const other of ["", ' xmlns:q="http://example.org:abcd"']) expect((await createValidator().validate(fixture("en16931.ubl.xml").replace(/<(?:\w+:)?Invoice\b/, `$&${many}${other}`))).valid).toBe(true)
  }
})
it.each(["a b", "http://foo#b#c", "%zz", "it&apos;s &quot;&lt;&amp;"])("accepts the namespace %j that is no URI", async (uri) => {
  const v = createValidator()
  const xml = fixture("en16931.ubl.xml").replace(/<(?:\w+:)?Invoice\b/, `$& xmlns:p="${uri}"`)
  for (const s of [xml, xml.replace(/"urn:oasis:/g, '"urn&#58;oasis:')]) {
    expect((await v.validate(s)).valid).toBe(true)
    expect((await v.validate(s.replace(/<cbc:IssueDate>[^<]*/, "<cbc:IssueDate>x"))).findings.map((f) => f.message).join()).toContain("'x' is not a valid value")
  }
})

it.each(["UTF-16", "ISO-8859-1"])("says in which line of %s a mistake is", async (encoding) => {
  const xml = declares(`<?xml\nversion="1.0"\r\nencoding="${encoding}"?>`).replace(/<cbc:IssueDate>[^<]*/, "<cbc:IssueDate>x")
  const bytes = encoding === "UTF-16" ? new Uint8Array(Buffer.from("\ufeff" + xml, "utf16le")) : latin1(xml.replace(/[^\0-\xff]/g, "?"))
  expect((await createValidator().validate(bytes)).findings.find((f) => f.ruleId === "XSD")?.line).toBe(xml.slice(0, xml.indexOf("<cbc:IssueDate>")).split("\n").length)
})

describe("patterns for texts in ASCII", () => {
  const ascii = Array.from({ length: 128 }, (_, c) => String.fromCharCode(c))
  it.each([..."sdwicSDWIC"])("have the same characters in \\%s as those for all texts", (set) => {
    for (const pattern of [`^\\${set}$`, `^[^\\${set}]$`, `^[x\\${set}]$`]) {
      const [fast, full] = [translatePattern(pattern, "", true)!, translatePattern(pattern)!]
      expect(ascii.filter((c) => fast.test(c))).toEqual(ascii.filter((c) => full.test(c)))
    }
  })
})
