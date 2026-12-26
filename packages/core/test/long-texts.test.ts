// Long texts are changed part by part (see inParts). The result must be the same as if they were changed at once.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { Element } from "../src/dom.ts"
import { lineBreaks, lowerCase, normalizeSpace, substring, trim, upperCase, withSpaces } from "../src/fast/text.ts"
import { parseTree } from "../src/fast/tree.ts"
import { validate } from "../src/index.ts"
import { parseInput } from "../src/input.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const ubl = fixture("en16931.ubl.xml")
/** Where texts are cut. */
const PART = 65_536

const CHARACTERS = [" ", " ", "\t", "\n", "\r", "\r\n", "a", "Z", "0", "é", "ß", "ŉ", "İ", "ﬃ", "€", "\u00a0", "\u0085", "\u{10428}", "😀"]
/** The same text for the same seed. */
const text = (seed: number, length: number) => {
  let state = seed
  const random = (n: number) => (state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0) % 65_521 % n
  let s = ""
  while (s.length < length) s += CHARACTERS[random(CHARACTERS.length)]!.repeat(random(20) === 0 ? random(300) : 1)
  return s
}
const texts = [...Array.from({ length: 100 }, (_, i) => text(i, i)), ...Array.from({ length: 6 }, (_, i) => text(1000 + i, 2.5 * PART)), ...[-2, -1, 0, 1].flatMap((d) => ["\r\n", " \n ", "😀", "ß", "\r\r"].map((c) => `${"a".repeat(PART + d)}${c}b`))]

describe("long texts", () => {
  it("are changed like short ones", () => {
    const cases = (s: string, change: (c: string) => string) => Array.from(s, change).join("")
    // A character at a time is never cut.
    const upper = cases(texts.join(""), upperCase)
    const lower = cases(texts.join(""), lowerCase)
    expect(upperCase(texts.join("")) === upper).toBe(true)
    expect(lowerCase(texts.join("")) === lower).toBe(true)
    for (const s of texts) {
      const words = s.replace(/[ \t\n\r]+/g, " ")
      expect(normalizeSpace(s) === words.replace(/^ | $/g, "")).toBe(true)
      expect(trim(s) === s.slice(/^[ \t\n\r]*/.exec(s)![0].length).split("").reverse().join("").replace(/^[ \t\n\r]*/, "").split("").reverse().join("")).toBe(true)
      expect(lineBreaks(s) === s.replace(/\r\n?/g, "\n")).toBe(true)
      expect(withSpaces(s) === s.replace(/[\t\n]/g, " ")).toBe(true)
      for (const [from, length] of [[1, 5], [3, undefined], [-2, 6], [PART - 3, 9], [40, PART]] as const)
        expect(substring(s, from, length) === [...s].slice(Math.max(from - 1, 0), length === undefined ? undefined : Math.max(from + length - 1, 0)).join("")).toBe(true)
    }
  })

  // "é" is left to the full parser.
  it.each(["r", "é"])("have the line breaks that XML wants: <%s>", (name) => {
    for (const [breaks, long] of [["\r\n\r\r\n\n\r", 10], ["\r\n\r\r\n\n\r", 30_000], ["\ta\r", 700_000]] as const) {
      const raw = breaks.repeat(long)
      const lines = raw.replace(/\r\n?/g, "\n")
      const xml = `<${name} a="${raw}&#13;&#10;&#9;">${raw}&#13;<![CDATA[${raw}&#13;]]><!--${raw}&#13;--></${name}>`
      expect(parseTree(xml) !== undefined).toBe(name === "r")
      const parsed = parseInput(xml)
      if (!parsed.ok) throw new Error(parsed.error)
      const root = parsed.value.doc.documentElement as Element
      expect(root.attributes[0]!.value === `${lines.replace(/[\t\n]/g, " ")}\r\n\t`).toBe(true)
      expect(root.textContent === `${lines}\r${lines}&#13;`).toBe(true)
      expect(root.lastChild!.nodeValue === `${lines}&#13;`).toBe(true)
    }
  })

  it("do not move the place of an error", () => {
    for (const eol of ["\n", "\r\n", "\r"])
      for (const count of [10, 1_100_000]) {
        const error = (tail: string) => parseInput(`<a>${eol}<b c='1' d="${eol.repeat(count)}xy"${tail}`)
        expect(error("e='1'/></a>")).toEqual({ ok: false, error: `not well-formed XML: expected whitespace, ">" or "/>" at line ${count + 2}, column 4` })
        expect(error("")).toEqual({ ok: false, error: `not well-formed XML: unterminated start tag at line 2, column 1` })
        expect(error(`/>${eol}${eol} </c>`)).toEqual({ ok: false, error: `not well-formed XML: end tag </c> does not match <a> at line ${count + 4}, column 2` })
      }
  })

  it("are read in ISO-8859-1", () => {
    const value = "\u0085\u0096é\u009f".repeat(10_000)
    const parsed = parseInput(Buffer.from(`<?xml version="1.0"\r\n\rencoding="ISO-8859-1"?>\r<a>${value}</a>`, "latin1"))
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.value.doc.documentElement!.textContent === value).toBe(true)
    // For libxml2, each line stays where it is.
    expect(new TextDecoder().decode(parsed.value.bytes).slice(0, 44)).toBe('<?xml version="1.0" encoding="UTF-8"?>\n\n\r<a>')
  })

  it("mean the same to libxml2 if the document has to be written anew", async () => {
    const without = async (xml: string) => {
      const { durationMs: _, steps, findings, ...report } = await validate(xml)
      return { ...report, steps: steps.map(({ durationMs: _, ...s }) => s), findings: findings.map(({ line: _, ...f }) => f) }
    }
    // The wrong element makes libxml2 look, and the values are ones that its messages repeat.
    const values = ["]]&gt;", "]]<!-- -->&gt;", "]<!-- -->]&gt;x", "a&#13;b", "&lt;&amp;]]&gt;&#13;", "<![CDATA[<&]]]]><![CDATA[>]]>", "&quot;'&quot;", "''&quot;", "\n\t", "&#10;&#9;"]
    for (const value of values) {
      const xml = ubl
        .replace(/(<cbc:IssueDate>)[^<]*/, (_, tag: string) => tag + value)
        .replace("<cbc:DocumentCurrencyCode", (tag) => `<cbc:Note>${value}</cbc:Note>${value.includes("<") ? "" : `<cbc:Note languageID="${value}">x</cbc:Note><cbc:Note languageLocaleID="${value}" wrong="${value}">x</cbc:Note>`}${tag}`)
      expect(await without(xml.replace(/<(?:\w+:)?Invoice\b/, (tag) => `${tag} xmlns:odd="a b ["`))).toEqual(await without(xml))
    }
  })

  it("of too many lines are not checked by the rule for payment terms, and the report says so", async () => {
    const terms = (lines: number) => fixture("xrechnung.cii.xml").replace(/(<ram:Description>)[^<]*/, (_, tag: string) => `${tag}${"\n".repeat(lines)}`)
    expect((await validate(terms(999_999))).problems).toEqual([])
    const report = await validate(terms(1_000_000))
    expect(report).toMatchObject({ valid: false, complete: false })
    expect(report.problems).toMatchObject([{ ruleId: "BR-DE-18", error: "the text has more than 1,000,000 lines or other parts that the rule looks at one by one" }])
  })
})
