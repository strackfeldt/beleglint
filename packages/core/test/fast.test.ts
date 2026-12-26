import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { compileRuleSet, filesOf, type CompiledRuleSet } from "../src/engine.ts"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import { parseTree, treeOf, type Tree } from "../src/fast/tree.ts"
import { BAIL, begin, compileXPath, enterRule, finish } from "../src/fast/xpath.ts"
import { createInvoice } from "../src/create.ts"
import { validate } from "../src/index.ts"
import { parseInput } from "../src/input.ts"
import { schemaErrors } from "../src/libxml2.ts"
import { programOf, namesOf } from "../src/schematron/program.ts"
import { readManifest } from "../src/manifest.ts"
import { parseXmlDocument } from "../src/xml.ts"
import { evaluateXPath, evaluateXPathToBoolean, evaluateXPathToString } from "../src/xpath.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const rules = new URL("../../rules/", import.meta.url)
const { ruleSets } = readManifest(JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")))!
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
    '<a __proto__="1" constructor="2"/>',
    '<p:a xmlns:p="urn:1" xmlns="urn:2"><b xmlns:p="urn:3"><p:c/><c xmlns="urn:4"/></b><p:c/></p:a>',
    fixture("en16931.ubl.xml"),
    fixture("xrechnung.cii.xml"),
  ])("reads the same document as the full parser: %#", (xml) => {
    const tree = parseTree(xml)
    expect(tree).toBeDefined()
    expect(rows(tree!)).toEqual(rows(treeOf(parseXmlDocument(xml))))
  })

  it("reads very large documents", () => {
    const xml = `<a>${'<b c="1">2</b>'.repeat(600_000)}</a>`
    const tree = parseTree(xml)!
    const full = treeOf(parseXmlDocument(xml))
    expect(tree.plain).toBe(true)
    expect(tree.size).toBe(full.size)
    for (const column of ["parent", "end", "attrs"] as const) expect(Buffer.compare(Buffer.from(tree[column].slice(0, tree.size).buffer), Buffer.from(full[column].slice(0, full.size).buffer))).toBe(0)
    expect(tree.value(tree.size - 2)).toBe("2")
  })

  it.each(["", "<a>", "<a></b>", "<a/><b/>", "<a b='1' b='2'/>", "<a b=1/>", "<p:a/>", "<a>&nope;</a>", "<a>]]></a>", "<a><!-- -- --></a>", "<a>\u0001</a>", "<a b='<'/>", "<!DOCTYPE a><a/>", '<a xmlns:x="u" xmlns:y="u" x:b="1" y:b="2"/>', `<a ${Array.from({ length: 40 }, (_, i) => `b${i % 39}="1"`).join(" ")}/>`])(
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
    "round(xs:decimal(sum(/r:r/r:i[1]/r:v)) * xs:decimal(100)) div xs:decimal(100) = 0.3",
    "xs:decimal(/r:r/r:i[1]/r:v[1] - 1) < 0.1",
    "string(1 div 3)",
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
    "for $a in xs:decimal(/r:r/r:i[1]/r:v[1]), $b in $a + 1 return $a * $b",
    "sum(for $v in /r:r/r:i[1]/r:v return xs:decimal($v) * 2)",
    "exists(for $v in //r:missing return true())",
    "count(for $v in /r:r/r:i, $w in $v/r:v return $w)",
    "max((1, xs:decimal(/r:r/r:i[2]/r:v[1]), 0.5))",
    "max((for $i in //r:i return count($i/r:v)))",
    "number(/r:r/r:i[2]/r:v[1]) > 1",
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

describe("a search among many elements, again and again", () => {
  const names = namesOf({ xs: "http://www.w3.org/2001/XMLSchema" })
  const options = { namespaceResolver: (p: string | null) => (p === "xs" ? "http://www.w3.org/2001/XMLSchema" : null) }
  const line = (n: number, rate: string) => `<l n="${n}"><c>${n % 3 ? "S" : "Z"}</c>${rate}<v>${n}.${n}</v></l>`
  const lines = (rates: ReadonlyArray<string>) => Array.from({ length: 60 }, (_, n) => line(n, `<p>${rates[n % rates.length]}</p>`)).join("")
  const wanted = "<k>19</k><k>7</k><k>3</k>".repeat(4)
  const evaluate = (expr: string, xml: string) => {
    const doc = parseDocument(`<r>${xml}${wanted}</r>`)
    begin(treeOfDocument(doc))
    try {
      return [compileXPath(expr, names, () => undefined)!.one(0), evaluateXPath(expr, doc as never, null, null, evaluateXPath.ANY_TYPE, options)]
    } finally {
      finish()
    }
  }

  it.each([
    "sum(for $k in /r/k/xs:decimal(.) return sum(/r/l[c = 'S' and xs:decimal(p) = $k]/xs:decimal(v)) * $k)",
    "sum(for $k in /r/k/xs:decimal(.) return count(/r/l[xs:decimal(p) = $k][c = 'S']))",
    "sum(for $k in /r/k/string(.) return count(/r/l[p = $k]))",
    "sum(for $k in /r/k/xs:decimal(.) return sum(/r/l[xs:decimal(p) = $k]/preceding-sibling::l/xs:decimal(v)))",
    "every $k in /r/k/xs:decimal(.) satisfies exists(/r/l[xs:decimal(p) = $k])",
  ])("%s gives fontoxpath's result", (expr) => {
    for (const rates of [["19", "7"], ["19.00", " 7 ", "+3", "019"], ["19", "19.0000000000000001"]]) {
      const [fast, full] = evaluate(expr, lines(rates))
      expect(fast).toEqual(full)
    }
  })

  it("does not hide a number that cannot be read, nor report one that nobody asks for", () => {
    const expr = "sum(for $k in /r/k/xs:decimal(.) return count(/r/l[c = 'S' and xs:decimal(p) = $k]))"
    expect(evaluate(expr, lines(["19", "7"]) + line(60, "<p>x</p>"))).toEqual([160, 160])
    expect(() => evaluate(expr, lines(["19", "7"]) + line(61, "<p>x</p>"))).toThrow(BAIL as never)
  })

  it.each(["ubl", "cii"] as const)("takes no longer per line with thousands of VAT rates: %s", { timeout: 60_000 }, async (syntax) => {
    const party = { name: "A", vatId: "DE123456789", address: { line1: "B 1", postalCode: "10115", city: "Berlin", country: "DE" }, electronicAddress: { scheme: "EM", value: "a@example.com" }, contact: { name: "C", phone: "+49 30 1234567", email: "a@example.com" } }
    const items = Array.from({ length: 4000 }, (_, i) => ({ name: "D", quantity: 1, unit: "HUR", unitPrice: "10.00", vat: { category: "S" as const, rate: (i + 1) / 100 } }))
    const { xml } = await createInvoice({ number: "1", issueDate: "2026-12-22", dueDate: "2027-01-05", buyerReference: "1", seller: party, buyer: party, payment: { method: "transfer", iban: "DE02120300000000202051" }, lines: items }, { syntax, validate: false })
    const start = performance.now()
    expect((await validate(xml)).valid).toBe(true)
    // Around half a second. If every rate looked at every line, it would be 10 to 40.
    expect(performance.now() - start).toBeLessThan(5000)
  })
})

describe("what fast XPath leaves to fontoxpath", () => {
  it.each(["/r[(1, 2)]", "/r[('', '')]", "('', '') and 1"])("%s, when it is compiled", (expr) => {
    expect(compileXPath(expr, namesOf({}), () => undefined)).toBeUndefined()
  })
  // The sum of nothing is an integer, which matters for what is added to it.
  it.each(["count(/r/v/text())", "empty(/r/w/text())", "matches('a{', 'a{')", "matches('a}', 'a}')", "matches('a]', 'a]')", "matches('a', 'a{,2}')", "matches('0', '[0-\\d]')", "matches('5', '[\\d-z]')", "matches('-', '[a-c-e]')", "matches('-', '[--a]')", "string-length((/r/w, /r/w))", "sum(//missing) + 0.1", "string(1e23)"])("%s", (expr) => {
    const e = compileXPath(expr, namesOf({}), () => undefined)!
    begin(treeOfDocument(parseDocument("<r><v>1<!-- -->2</v><w><![CDATA[]]></w></r>")))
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
      expect(step.schema.shipped).toBe(true)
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
  const countErrors = (validator: Parameters<typeof schemaErrors>[0], bytes: Uint8Array, doc: ReturnType<typeof parseDocument>) => {
    let n = 0
    schemaErrors(validator, bytes, doc, true, () => n++)
    return n
  }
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
      return { fast: step.isValid!(treeOfDocument(parseDocument(s, bytes))), errors: countErrors(step.validator, bytes, parseDocument(s)) }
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

  it("accept nothing that libxml2 cannot read", () => {
    const xml = fixture("en16931.ubl.xml").replace(/^<\?xml.*?\?>\s*/, "")
    const step = xsdOf("en16931-ubl-invoice")
    const name = "n".repeat(60_000)
    const uris = ["urn:%", "urn:bad%ZZ", "urn:a#b#c", "urn:", "x", "http://", "http://a:b/", "http://a b", "http://[a", "//a", "a:b", "mailto:%"]
    const declare = (uri: string) => xml.replace("<cbc:ID", `<cbc:ID xmlns:q="${uri}"`)
    const inputs = [
      ...["\ufeff\ufeff", "\n<?xml version='1.0'?>", "<?xml version='1.1'?>", "<?xml version='1.0' encoding=''?>", "<?xml encoding='UTF-8'?>", "<?XML a?>"].map((s) => s + xml),
      ...["<?xml?>", `<?${name} ?>`, "<a/>", "x", "]]>", "\u0000", "<!-- -- -->"].map((s) => xml + s),
      ...["&#0;", "&#xD800;", "\ufffe", "&", "&x;", "]]>", "<", `<?${name}?>`, "<!--a--->"].map((s) => xml.replace(/<cbc:ID>/, `$&${s}`)),
      ...uris.map(declare),
    ]
    let errors = 0
    for (const input of inputs) {
      const bytes = new TextEncoder().encode(input)
      let fast = false
      let doc: ReturnType<typeof parseDocument>
      try {
        const parsed = parseInput(bytes)
        if (!parsed.ok) throw new Error(parsed.error)
        doc = parsed.value.doc
        fast = step.isValid!(treeOfDocument(doc))
      } catch {
        errors++
        continue
      }
      let readable = true
      try {
        readable = countErrors(step.validator, bytes, doc) === 0
      } catch {
        readable = false
      }
      if (!readable) errors++
      if (fast && !readable) expect.fail(`accepted ${JSON.stringify(input.slice(0, 60))} … ${JSON.stringify(input.slice(-60))}`)
    }
    expect(errors).toBeGreaterThanOrEqual(20)
    // The namespaces that invoices use do not need libxml2.
    for (const uri of ["urn:oasis:names:x:Invoice-2", "http://www.w3.org/2000/09/xmldsig#", "http://uri.etsi.org/01903/v1.3.2#"]) {
      const bytes = new TextEncoder().encode(declare(uri))
      expect(step.isValid!(treeOfDocument(parseDocument(declare(uri), bytes)))).toBe(true)
    }
  })
})
