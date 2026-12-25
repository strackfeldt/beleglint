import { describe, expect, it } from "vitest"
import { parseInput } from "../src/input.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { runSchematron } from "../src/schematron/run.ts"
import { parseXmlDocument } from "../src/xml.ts"
import { evaluateXPathToBoolean, evaluateXPathToString } from "../src/xpath.ts"

describe("XML input", () => {
  it.each(["", "<a></b>", "<p:a/>", '<a xmlns:x="urn:a" xmlns:y="urn:a" x:id="1" y:id="2"/>'])(
    "rejects malformed or namespace-invalid XML %s",
    (xml) => {
      expect(parseInput(xml)).toMatchObject({ ok: false, error: expect.stringContaining("not well-formed XML") })
    },
  )

  it("rejects DTDs instead of silently ignoring default attributes", () => {
    const xml = '<!DOCTYPE r [<!ATTLIST r id CDATA "123">]><r/>'
    expect(parseInput(xml)).toMatchObject({ ok: false, error: expect.stringContaining("unsupported XML: DOCTYPE") })
  })

  it("distinguishes the nesting limit from malformed input", () => {
    const xml = "<r>".repeat(1025) + "</r>".repeat(1025)
    expect(parseInput(xml)).toMatchObject({ ok: false, error: expect.stringContaining("XML limit exceeded") })
  })

  it("reads the declared encoding, and has the same in UTF-8", () => {
    const bytes = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><name>Müller</name>', "latin1")
    const parsed = parseInput(bytes)
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.value.doc.documentElement?.textContent).toBe("Müller")
    expect(new TextDecoder().decode(parsed.value.bytes)).toBe('<?xml version="1.0" encoding="UTF-8"?><name>Müller</name>')
  })

  it("accepts a single embedded attachment above the default token limit", () => {
    const base64 = "AAAA".repeat(10 * 1024 * 1024 / 4 + 1)
    const parsed = parseInput(`<EmbeddedDocumentBinaryObject>${base64}</EmbeddedDocumentBinaryObject>`)
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.value.doc.documentElement?.textContent).toHaveLength(base64.length)
  })
})

describe("XML navigation", () => {
  it("resolves scoped namespaces, including unprefixed attributes and default namespace resets", () => {
    const doc = parseXmlDocument(`<r xmlns="urn:root" xmlns:p="urn:outer">
      <p:a id="1" p:id="2" xml:lang="de"/><p:b xmlns:p="urn:inner" p:id="3"><c xmlns=""/></p:b><p:d/>
    </r>`)
    const q = (expr: string) => evaluateXPathToString(expr, doc)
    expect(q("namespace-uri(/*)")).toBe("urn:root")
    expect(q("namespace-uri(/*/*[1]/@id)")).toBe("")
    expect(q("namespace-uri(/*/*[1]/@Q{urn:outer}id)")).toBe("urn:outer")
    expect(q("string(/*/*[1]/@xml:lang)")).toBe("de")
    expect(q("namespace-uri(/*/*[2]/@*)")).toBe("urn:inner")
    expect(q("namespace-uri(/*/*[2]/Q{}c)")).toBe("")
    expect(q("namespace-uri(/*/*[3])")).toBe("urn:outer")
  })

  it("preserves node identity, sibling order, comments, processing instructions and mixed text", () => {
    const doc = parseXmlDocument('<?test before?><r><a/>text&amp;<![CDATA[<]]><!--note--><b id="1"/>tail</r>')
    expect(evaluateXPathToBoolean("/r/a/following-sibling::*[1] is /r/b/@id/..", doc)).toBe(true)
    expect(evaluateXPathToBoolean("/r/b/preceding-sibling::*[1] is /r/a", doc)).toBe(true)
    expect(evaluateXPathToString("string(/processing-instruction('test'))", doc)).toBe("before")
    expect(evaluateXPathToString("string(/r/comment())", doc)).toBe("note")
    expect(evaluateXPathToString("string(/r)", doc)).toBe("text&<tail")
  })

  it("expands nested Schematron includes in order and reports indexed attribute locations", () => {
    const ns = 'xmlns="http://purl.oclc.org/dsdl/schematron"'
    const schema = compileSchematron(`<schema ${ns}><include href="pattern.sch"/></schema>`, {
      resolveInclude: (path) => ({
        path,
        content: path === "pattern.sch"
          ? `<pattern ${ns}><include href="rule.sch"/><rule context="@id"><report id="later" test="true()">later</report></rule></pattern>`
          : `<rule ${ns} context="a/@id"><assert id="first" test=". != '2'">ID <value-of select="."/></assert></rule>`,
      }),
    })
    const doc = parseXmlDocument('<r><a id="1"/> <!--gap--> <b/><a id="2"/></r>')
    const result = runSchematron(schema, doc)
    expect(result.problems).toEqual([])
    expect(result.findings).toMatchObject([{ id: "first", message: "ID 2", location: "/r[1]/a[2]/@id" }])
  })
})
