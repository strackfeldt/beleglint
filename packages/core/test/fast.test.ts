import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { compileRuleSet, filesOf, type CompiledRuleSet } from "../src/engine.ts"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import { parseTree, treeOf, type Tree } from "../src/fast/tree.ts"
import { BAIL, begin, compileXPath, enterRule, finish } from "../src/fast/xpath.ts"
import { schemaErrors } from "../src/libxml2.ts"
import { programOf, namesOf } from "../src/schematron/program.ts"
import type { Manifest } from "../src/types.ts"
import { parseXmlDocument } from "../src/xml.ts"
import { evaluateXPath, evaluateXPathToBoolean, evaluateXPathToString } from "../src/xpath.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const rules = new URL("../../rules/", import.meta.url)
const { ruleSets } = JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")) as Manifest
const compiled = new Map<string, CompiledRuleSet>()
const compile = (id: string) => {
  const ruleSet = ruleSets.find((r) => r.id === id)!
  if (!compiled.has(id)) compiled.set(id, compileRuleSet(ruleSet, new Map(filesOf(ruleSet).map((p) => [p, readFileSync(new URL(`data/${p}`, rules))]))))
  return compiled.get(id)!
}

describe("parseTree", () => {
  const rows = (t: Tree) =>
    Array.from({ length: t.size }, (_, i) => ({ ...t.nameOf(t.name[i]!), written: t.lexical[t.qname[i]!], parent: t.parent[i], end: t.end[i], attributes: t.attrs[i], value: t.value(i) }))

  it.each([
    "<a/>",
    '<a b="1&amp;2"> x <c>1</c><!-- - --><c><![CDATA[<2>]]></c>&#x20;&lt;y </a>',
    '<?xml version="1.0" encoding="UTF-8"?>\r\n<p:a xmlns:p="urn:1" p:b="x\ty"><b xmlns="urn:2"><p:c xmlns:p="urn:3"/></b><b/></p:a>\n<!-- end -->',
    "<a><?pi some?>1<b>2</b>3</a>",
    fixture("en16931.ubl.xml"),
    fixture("xrechnung.cii.xml"),
  ])("reads the same document as the full parser: %#", (xml) => {
    const tree = parseTree(xml)
    expect(tree).toBeDefined()
    expect(rows(tree!)).toEqual(rows(treeOf(parseXmlDocument(xml))))
  })

  it.each(["", "<a>", "<a></b>", "<a/><b/>", "<a b='1' b='2'/>", "<a b=1/>", "<p:a/>", "<a>&nope;</a>", "<a>]]></a>", "<a><!-- -- --></a>", "<a>\u0001</a>", "<a b='<'/>", "<!DOCTYPE a><a/>", '<a xmlns:x="u" xmlns:y="u" x:b="1" y:b="2"/>'])(
    "leaves %j to the full parser",
    (xml) => {
      expect(parseTree(xml)).toBeUndefined()
    },
  )
})

describe("compiled XPath", () => {
  const doc = parseDocument(
    '<r xmlns="urn:r"><i n="1"><v>0.1</v><v>0.2</v><d>2024-02-29</d></i><i n="2"><v>1.005</v><v/><s> a  B </s><b>true</b></i><i><v>abc</v><i n="3"><v>7</v></i></i></r>',
  )
  const names = namesOf({ r: "urn:r" })

  const at = <A>(row: number, f: () => A): A => {
    begin(treeOfDocument(doc))
    try {
      enterRule(row)
      return f()
    } finally {
      finish()
    }
  }
  const options = { namespaceResolver: (p: string | null) => (p === "r" ? "urn:r" : p === "xs" ? "http://www.w3.org/2001/XMLSchema" : null) }

  it.each([
    "sum(/r:r/r:i[1]/r:v/xs:decimal(.))",
    "xs:decimal(/r:r/r:i[1]/r:v[1]) + xs:decimal(/r:r/r:i[1]/r:v[2]) = 0.3",
    "round(xs:decimal(/r:r/r:i[2]/r:v[1]) * 100) div 100",
    "count(//r:i[@n]) - count(/r:r/r:i)",
    "exists(//r:i[@n = '2'][r:b = true()])",
    "every $v in /r:r/r:i[1]/r:v satisfies xs:decimal($v) < 1",
    "some $v in //r:v satisfies $v = '7'",
    "normalize-space(//r:s)",
    "string-length(//r:s)",
    "upper-case(substring-after(normalize-space(//r:s), ' '))",
    "matches(//r:d, '^\\d{4}-\\d{2}-\\d{2}$')",
    "/r:r/r:i[last()]/r:i/@n = '3'",
    "//r:v[ancestor::r:i[@n = '3']]/../@n = '3'",
    "/r:r/r:i[3]/preceding-sibling::r:i/@n = '2'",
    "contains(concat(' ', 'a b', ' '), ' b ')",
    "if (//r:missing) then 1 else 2",
    "not(//r:missing) and boolean(//r:b)",
    "('1', '2') = //r:i/@n",
    "0 = round(sum(//r:missing) * 10 * 10) div 100",
    "xs:decimal(sum(//r:missing)) = 0",
    "matches('030 – 123', '.*([0-9].*){3,}.*')",
  ])("%s gives fontoxpath's result", (expr) => {
    const result = compileXPath(expr, names, () => undefined)
    expect(result).toBeDefined()
    expect(at(0, () => result!.one(0))).toEqual(evaluateXPath(expr, doc as never, null, null, evaluateXPath.ANY_TYPE, options))
    expect(at(0, () => result!.test(0))).toBe(evaluateXPathToBoolean(expr, doc as never, null, null, options))
  })

  it.each(["xs:decimal(/r:r/r:i[3]/r:v)", "string(//r:v)", "xs:decimal(/r:r/r:i[2]/r:v[2]) = 1", "1 div 0", "//r:v + 1"])("%s is an error, which is left to fontoxpath", (expr) => {
    const result = compileXPath(expr, names, () => undefined)
    if (result) expect(() => at(0, () => result.one(0))).toThrow(BAIL as never)
    expect(() => evaluateXPathToString(expr, doc as never, null, null, options)).toThrow()
  })
})

describe("what fast XPath leaves to fontoxpath", () => {
  // The sum of nothing is an integer, which matters for what is added to it.
  it.each(["sum(//missing) + 0.1", "matches('٣', '^\\d$')", "matches('😀', '^.$')"])("%s", (expr) => {
    const e = compileXPath(expr, namesOf({}), () => undefined)!
    begin(treeOfDocument(parseDocument("<r/>")))
    try {
      expect(() => e.one(0)).toThrow(BAIL as never)
    } finally {
      finish()
    }
  })
})

describe("shipped rule sets", () => {
  it.each(ruleSets.map((r) => [`${r.id}@${r.version}`, r] as const))("%s runs without fontoxpath", (_, ruleSet) => {
    for (const step of compile(ruleSet.id).steps) {
      if (step.kind !== "schematron") continue
      const program = programOf(step.schema)
      for (const rule of step.schema.patterns.flatMap((p) => p.rules)) {
        const { select, test, message } = program(rule)
        if (!select) expect.fail(rule.context)
        rule.asserts.forEach((a, i) => {
          if (!test(i)) expect.fail(a.test)
          a.message.forEach((part, k) => part.kind === "value-of" && !message(i, k) && expect.fail(part.expr))
        })
      }
    }
  })
})

describe("compiled XML Schemas", () => {
  const xsdOf = (id: string) => {
    const step = compile(id).steps.find((s) => s.kind === "xsd")
    if (step?.kind !== "xsd") throw new Error("no schema")
    return step
  }
  it.each([
    ["en16931-ubl-invoice", fixture("en16931.ubl.xml")],
    ["en16931-cii", fixture("xrechnung.cii.xml")],
  ])("%s: accept only what libxml2 accepts", (id, xml) => {
    const step = xsdOf(id)
    const check = (s: string) => {
      const bytes = new TextEncoder().encode(s)
      return { fast: step.isValid!(treeOfDocument(parseDocument(s, bytes))), errors: schemaErrors(step.validator, bytes).length }
    }
    expect(check(xml)).toEqual({ fast: true, errors: 0 })

    // Every element in turn removed, doubled, and with other contents.
    const elements = [...xml.matchAll(/<([\w:]+)([^<>]*)>[^<>]*<\/\1>/g)]
    expect(elements.length).toBeGreaterThan(50)
    let rejected = 0
    for (const { 0: element, 1: name, 2: attributes, index } of elements)
      for (const other of ["", element + element, `<${name}${attributes}>x y</${name}>`, `<${name} bogus="1">1</${name}>`]) {
        const { fast, errors } = check(xml.slice(0, index) + other + xml.slice(index + element.length))
        if (errors) rejected++
        if (fast && errors) expect.fail(`accepted ${other} for ${element}`)
      }
    expect(rejected).toBeGreaterThan(50)
  })
})
