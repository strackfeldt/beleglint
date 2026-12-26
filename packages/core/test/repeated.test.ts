// Rules that look at the same thing again for every line or every element, which took minutes for small files.
// The work is counted instead of the time: twice as much input may only take about twice as much.
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createCore } from "../src/core.ts"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import type { Tree } from "../src/fast/tree.ts"
import { begin, compileXPath, enterRule, finish } from "../src/fast/xpath.ts"
import { imageFile } from "../src/image/image.ts"
import { createImages } from "../src/image/write.ts"
import { readManifest } from "../src/manifest.ts"
import { namesOf } from "../src/schematron/program.ts"
import { evaluateXPathToBoolean } from "../src/xpath.ts"
import "../src/eager.ts"

const rules = new URL("../../rules/", import.meta.url)
const manifest = readManifest(JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")))!
const read = (path: string) => new Uint8Array(readFileSync(new URL(`data/${path}`, rules)))
const cii = readFileSync(new URL("./fixtures/xrechnung.cii.xml", import.meta.url), "utf8")

const random = (seed: number) => () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x80000000
const namespaces = { xs: "http://www.w3.org/2001/XMLSchema" }
const options = { namespaceResolver: (p: string | null) => (p === "xs" ? namespaces.xs : null) }
/** The rule about an element, as fast XPath and as fontoxpath see it. */
const both = (expr: string, xml: string) => {
  const doc = parseDocument(xml)
  const fast = compileXPath(expr, namesOf(namespaces), () => undefined)!
  begin(treeOfDocument(doc))
  enterRule(1)
  try {
    return [fast.test(1), evaluateXPathToBoolean(expr, doc.documentElement as never, null, null, options)]
  } finally {
    finish()
  }
}

describe("the lines of the payment terms (BR-DE-18)", () => {
  afterEach(() => vi.restoreAllMocks())
  const LINE = "#SKONTO#TAGE=14#PROZENT=2.00#\n"
  const withTerms = (terms: string) => cii.replace(/(<ram:SpecifiedTradePaymentTerms><ram:Description>)[^<]*/, (_, start: string) => start + terms)

  // The package has the rules as images, which say less about each expression than the files.
  it.each(["images", "files"])("are split once, not for every line: with the %s of the rules", async (from) => {
    const images = from === "images" ? new Map([...createImages(manifest.ruleSets, read)].map(([path, image]) => [path, imageFile(image)])) : undefined
    const core = createCore({ rules: { manifest: async () => manifest, file: async (path) => read(path), ...(images ? { image: (path: string) => images.get(path) } : {}) } })
    let characters = 0
    const { matchAll } = String.prototype
    vi.spyOn(String.prototype, "matchAll").mockImplementation(function (this: string, pattern) {
      characters += this.length
      return matchAll.call(this, pattern as RegExp) as ReturnType<typeof matchAll>
    })
    const work = async (lines: number) => {
      const xml = withTerms(LINE.repeat(lines))
      characters = 0
      expect((await core.validate(xml, { ruleSet: "xrechnung-cii" })).valid).toBe(true)
      return characters
    }
    await work(1)
    const few = await work(100)
    expect(few).toBeGreaterThanOrEqual(2 * 100 * LINE.length)
    expect(await work(1000)).toBeLessThan(few * 11)
  })

  it("give fontoxpath's result, whatever they are", () => {
    const next = random(1)
    const pick = <A>(of: ReadonlyArray<A>) => of[Math.floor(next() * of.length)]!
    const regex = "(^|\\r?\\n)#(SKONTO)#TAGE=([0-9]+#PROZENT=[0-9]+\\.[0-9]{2})(#BASISBETRAG=-?[0-9]+\\.[0-9]{2})?#$"
    const expr = `every $line in p/n[1]/tokenize(. , '(\\r?\\n)')[starts-with( normalize-space(.) , '#')] satisfies matches ( normalize-space ($line), '${regex}') and matches( p/n[1]/tokenize(. ,  '#.+#')[last()], '^\\s*\\n' )`
    const good = ["#SKONTO#TAGE=14#PROZENT=2.00#", " #SKONTO#TAGE=7#PROZENT=3.50#BASISBETRAG=-10.00# ", "", "  ", "text"]
    const lines = [...good, "#SKONTO#TAGE=14#PROZENT=2.0#", "#SKONTO#TAGE=1", "#", "##", "#a#b", "&#9;#a#", "\u00a0#a#", "\u2028#a#"]
    const ends = ["\n", "\n", "\n", "&#13;\n", "\n\n", "&#13;", " \n", ""]
    const seen = new Set<unknown>()
    for (let i = 0; i < 400; i++) {
      const from = i % 2 ? good : lines
      const text = Array.from({ length: 1 + Math.floor(next() * 12) }, () => pick(from) + (i % 2 ? pick(["\n", "&#13;\n"]) : pick(ends))).join("")
      const [fast, full] = both(expr, `<r><p><n>${text}</n></p></r>`)
      expect(fast, JSON.stringify(text)).toBe(full)
      seen.add(fast)
    }
    expect(seen.size).toBe(2)
  })
})

describe("a loop inside a predicate", () => {
  // Values in a sequence have no place in the document that could tell them apart.
  it.each([
    "count(('a', 'b')[some $i in ('a', 'c') satisfies .[1] = $i]) = 1",
    "count(('a', 'b')[every $i in ('a', 'a') satisfies .[1] = $i]) = 1",
    "count(tokenize('a b c', ' ')[some $i in ('b', 'c') satisfies .[last()] = $i]) = 2",
    "count(('a', 'b')[some $i in ('a', 'c') satisfies .[. = $i]]) = 1",
    "count(('a', 'b')[some $i in ('a', 'c') satisfies tokenize(., ' ')[1] = $i]) = 1",
    "count(p/n[some $i in ('a', 'c') satisfies tokenize(., ' ')[1] = $i]) = 2",
  ])("sees each item: %s", (expr) => {
    expect(both(expr, "<r><p><n>a</n><n>b</n><n>c d</n></p></r>")).toEqual([true, true])
  })
})

describe("a value that earlier elements may have, too", () => {
  /** The rules BR-DE-22 of XRechnung for UBL and CII, and UBL-SR-44 of EN 16931. */
  const RULES = [
    "count(a) = count(a[not(./b/@f = preceding-sibling::a/b/@f)])",
    "count(//a) = count(//a[not(./b/@f = preceding-sibling::a/b/@f)])",
    "count(//c[not(preceding::c/. = .)]) <= 1",
    "count(//c[not(. = preceding::c)]) = 3",
    "count(//b[not(@f = preceding::b/@f)]) > 5",
  ]
  /** Counts how often a node is looked at. */
  const workOf = (expr: string, xml: string) => {
    let work = 0
    const tree = treeOfDocument(parseDocument(xml))
    const columns = new Map(
      (["name", "parent", "end", "attrs", "flags"] as const).map((key): [PropertyKey, unknown] => [
        key,
        new Proxy(tree[key], {
          get: (column, i) => {
            if (typeof i === "string" && /^\d/.test(i)) work++
            const v = Reflect.get(column, i) as unknown
            return typeof v === "function" ? v.bind(column) : v
          },
        }),
      ]),
    )
    const e = compileXPath(expr, namesOf(namespaces), () => undefined)!
    begin(new Proxy(tree, { get: (t, key, self) => columns.get(key) ?? Reflect.get(t, key, self) }) as Tree)
    enterRule(1)
    work = 0
    try {
      e.test(1)
      return work
    } finally {
      finish()
    }
  }

  it.each(RULES)("is looked for without going through all of them each time: %s", (expr) => {
    const xml = (n: number) => `<r>${Array.from({ length: n }, (_, i) => `<a><b f="${i}"/><c>${i}</c></a>`).join("")}</r>`
    expect(workOf(expr, xml(2000)) / workOf(expr, xml(500))).toBeLessThan(5)
  })

  it.each(RULES)("gives fontoxpath's result: %s", (expr) => {
    const next = random(2)
    const pick = <A>(of: ReadonlyArray<A>) => of[Math.floor(next() * of.length)]!
    const seen = new Set<unknown>()
    for (let i = 0; i < 200; i++) {
      const values = pick([1, 2, 3, 1000])
      const value = () => pick(["", " ", "a", "A", "x".repeat(16_500)].slice(0, i % 20 === 0 ? 5 : 4)) + Math.floor(next() * values)
      const element = (deep: number): string => {
        const inside = deep < 3 && next() < 0.2 ? some(3, deep + 1) : ""
        const c = next() < 0.5 ? `<c>${value()}${deep < 3 && next() < 0.1 ? `<c>${value()}</c>` : ""}${next() < 0.1 ? "<!-- -->1" : ""}</c>` : ""
        const b = Array.from({ length: pick([0, 1, 1, 1, 2]) }, () => (next() < 0.1 ? "<b/>" : `<b f="${value()}"/>`)).join("")
        return `<a>${pick([b + inside, inside + b])}${c}</a>${next() < 0.1 ? "<d/>" : ""}`
      }
      const some = (n: number, deep: number): string => Array.from({ length: n }, () => element(deep)).join("")
      const xml = `<r>${some(pick([1, 4, 12, 40]), 0)}</r>`
      const [fast, full] = both(expr, xml)
      expect(fast, xml.slice(0, 500)).toBe(full)
      seen.add(fast)
    }
    expect(seen.size).toBe(2)
  })
})
