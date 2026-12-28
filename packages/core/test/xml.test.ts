import { describe, expect, it, vi } from "vitest"
import { validate } from "../src/index.ts"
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
    expect(parseInput(`<a>${"< b>< /b>".repeat(300)}</a>`)).toMatchObject({ ok: false, error: expect.stringContaining("not well-formed XML") })
    // "é" is left to the full parser.
    for (const name of ["r", "é"]) {
      const nested = (depth: number) => `<${name}>`.repeat(depth) + `</${name}>`.repeat(depth)
      expect(parseInput(nested(256)).ok).toBe(true)
      const error = { ok: false, error: "XML limit exceeded: elements are nested more than 256 levels deep", tooLarge: true }
      expect(parseInput(nested(257))).toEqual(error)
      // An element without content is a level too.
      const empty = (depth: number) => nested(depth).replace("></", "><b/></")
      expect(parseInput(empty(255)).ok).toBe(true)
      expect(parseInput(empty(256))).toEqual(error)
    }
  })

  it.each(["a", "é"])("limits the length of names and namespaces: %s", (first) => {
    const long = (length: number) => first + "n".repeat(length - 1)
    const uri = (length: number) => "urn:".padEnd(length, "x")
    const xmls = (n: number) => [`<${long(n)}/>`, `<r ${long(n)}=""/>`, `<${first} xmlns="${uri(n)}"/>`, `<${first} xmlns:p='${uri(n)}'/>`]
    for (const xml of xmls(10_000)) expect(parseInput(xml).ok).toBe(true)
    for (const xml of xmls(10_001)) expect(parseInput(xml)).toEqual({ ok: false, error: "XML limit exceeded: a name or namespace has more than 10,000 characters", tooLarge: true })
    // Texts and other values may be longer, also of an attribute whose name only begins like a declaration.
    expect(parseInput(`<${first} xmlnsNote="${uri(10_001)}"/>`).ok).toBe(true)
    expect(parseInput(`<${first} b="${uri(20_000)}">${"n".repeat(20_000)} ${"n".repeat(20_000)}=""<!-- ${"n".repeat(20_000)} --></${first}>`).ok).toBe(true)
  })

  it("says that the option maxTags is wrong, not the invoice", async () => {
    for (const maxTags of [NaN, -1, 0, 1.5, null, "5000", {}] as number[]) {
      expect(() => parseInput("<a/>", { maxTags })).toThrow(new TypeError(`The option maxTags must be a whole number of at least 1, not ${typeof maxTags === "string" ? '"5000"' : String(maxTags)}.`))
      await expect(validate("<a/>", { maxTags })).rejects.toThrow(TypeError)
    }
    expect(parseInput("<a/>", { maxTags: Infinity }).ok).toBe(true)
  })

  it("finds namespaces the same way however many attributes there are", () => {
    const attributes = Array.from({ length: 20 }, (_, i) => `p${i}:a="" xmlns:p${i}="urn:${i}"`).join(" ")
    const { documentElement: root } = parseXmlDocument(`<r xmlns="urn:r" xmlns:q="urn:q" ${attributes}><a q:b=""><q:c xmlns:q="urn:other" xmlns="" q:d=""><e/></q:c></a></r>`)
    expect(root!.attributes.filter((a) => a.localName === "a").map((a) => a.namespaceURI)).toEqual(Array.from({ length: 20 }, (_, i) => `urn:${i}`))
    const a = root!.children[0]!
    const c = a.children[0]!
    for (let twice = 0; twice < 2; twice++) {
      expect([a, c, c.children[0]!].map((e) => ["q", "p3", null, "none"].map((p) => e.lookupNamespaceURI(p)))).toEqual([
        ["urn:q", "urn:3", "urn:r", null],
        ["urn:other", "urn:3", null, null],
        ["urn:other", "urn:3", null, null],
      ])
    }
  })

  // "é" is left to the full parser.
  it.each(["a", "é"])("limits the number of tags and attributes, but not the size: <%s>", (name) => {
    // 1 + 2 + 2 + 1 + 1
    const xml = `<${name}><b c="1"/><b xmlns="urn:b">${"x".repeat(1000)}</b><!-- < --><?p a="b"?></${name}>`
    expect(parseInput(xml, { maxTags: 7 }).ok).toBe(true)
    const error = expect.stringMatching(/^the invoice is too large: it has more than 6 tags and attributes.*maxTags/) as string
    expect(parseInput(xml, { maxTags: 6 })).toEqual({ ok: false, error, tooLarge: true, advice: { code: "raise-max-tags", problem: "the invoice is too large: it has more than 6 tags and attributes." } })
    // The XML declaration does not count, other processing instructions do.
    const declared = `<?xml version="1.0" encoding="UTF-8"?>\n`
    expect(parseInput(declared + xml, { maxTags: 7 }).ok).toBe(true)
    expect(parseInput(declared + xml, { maxTags: 6 })).toEqual({ ok: false, error, tooLarge: true, advice: { code: "raise-max-tags", problem: "the invoice is too large: it has more than 6 tags and attributes." } })
    expect(parseInput(`${declared}<?xml-stylesheet href="a"?>${xml}`, { maxTags: 7 })).toMatchObject({ ok: false, tooLarge: true })
    expect(parseInput(`${declared}<?xml-stylesheet href="a"?>${xml}`, { maxTags: 8 }).ok).toBe(true)
    const many = `<${name}>${"<b/>".repeat(1_500_000)}</${name}>`
    expect(parseInput(many)).toMatchObject({ ok: false, error: expect.stringContaining("more than 1,500,000 tags") as string })
    expect(parseInput(many.replace("<b/><b/>", "")).ok).toBe(true)
  })

  it.each(["a", "é"])("counts references only where they are some: <%s>", (name) => {
    const accepts = (inside: string, maxTags: number) => parseInput(`<${name}${inside}</${name}>`, { maxTags }).ok
    for (const [inside, count] of [
      ["><![CDATA[R&D <!-- & <? &]]>", 2],
      ["><!-- R&D <![CDATA[ & <? -->", 2],
      ["><?p R&D <!-- & <![CDATA[ & ?>", 2],
      ["><!-- & --><![CDATA[&]]>&amp;<?p &?>&amp;", 6],
      [' b="&amp;&lt;">&amp;', 5],
    ] as const) {
      expect(accepts(inside, count), inside).toBe(true)
      expect(accepts(inside, count - 1), inside).toBe(false)
    }
  })

  it.each(["a", "é"])("ends if a comment begins in an attribute, and still counts what is behind it: <%s>", (name) => {
    for (const open of ["<!--", "<?", "<![CDATA["]) {
      expect(parseInput(`<${name} x="${open}"/>`)).toMatchObject({ ok: false })
      expect(parseInput(`<${name} x="${open}" y="${"&amp;".repeat(20)}"/>`, { maxTags: 10 })).toMatchObject({ ok: false, tooLarge: true })
    }
  })

  it("ends for every order of markup, and both parsers count the same", () => {
    const parts = ["<!--", "-->", "<?p ", "?>", "<![CDATA[", "]]>", "&amp;", "&", "<b>", "</b>", "<b/>", '<b x="', '"/>', "'", ">", "<", " ", "x"]
    let seed = 1
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let accepted = 0
    for (let i = 0; i < 20_000; i++) {
      const inside = Array.from({ length: 1 + random(7) }, () => parts[random(parts.length)]).join("")
      const [a, e] = ["a", "é"].map((name) => (maxTags: number) => parseInput(`<${name}>${inside}</${name}>`, { maxTags }).ok) as [(max: number) => boolean, (max: number) => boolean]
      expect(a(100), inside).toBe(e(100))
      if (!a(100)) continue
      accepted++
      // Without what is literal, everything that counts begins with "<" or "&", or is an attribute.
      const plain = inside.replace(/<!--[^]*?-->|<\?[^]*?\?>|<!\[CDATA\[[^]*?\]\]>/g, "<!>")
      const count = 1 + (plain.match(/<(?!\/)|&|=/g) ?? []).length
      if (count > 1) expect([a(count), e(count), a(count - 1), e(count - 1)], inside).toEqual([true, true, false, false])
    }
    expect(accepted).toBeGreaterThan(1000)
  })

  it("stops at the limit, before it reads the rest", () => {
    const xml = `<é>${"<b/>".repeat(10)}${" ".repeat(1_000_000)}</é>`
    const slice = vi.spyOn(String.prototype, "slice")
    try {
      expect(() => parseXmlDocument(xml, 5)).toThrow("more than 5 tags")
      expect(slice.mock.contexts.filter((s) => String(s).length === xml.length)).toHaveLength(0)
    } finally {
      slice.mockRestore()
    }
  })

  it("reads long documents in pieces without splitting anything", () => {
    for (let shift = 0; shift < 16; shift++) {
      const text = `${"x".repeat(65_522 + shift)}\r\n😀<![CDATA[]]>&#x1F600;`
      const { documentElement } = parseXmlDocument(`<a>${text}<b c="😀"/>${text}</a>`)
      expect(documentElement!.textContent === `${"x".repeat(65_522 + shift)}\n😀😀`.repeat(2)).toBe(true)
    }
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
