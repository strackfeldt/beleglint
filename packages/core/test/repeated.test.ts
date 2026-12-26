// Rules that look at the same thing again for every line or every element, which took minutes for small files.
// The work is counted instead of the time: twice as much input may only take about twice as much.
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createCore } from "../src/core.ts"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import type { Tree } from "../src/fast/tree.ts"
import { BAIL, begin, compileXPath, enterRule, finish } from "../src/fast/xpath.ts"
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

/** Counts how often the engine looks at a node, or reads the value of one. */
const counting = (tree: Tree) => {
  const work = { count: 0 }
  const columns = new Map(
    (["name", "parent", "end", "attrs", "flags"] as const).map((key): [PropertyKey, unknown] => [
      key,
      new Proxy(tree[key], {
        get: (column, i) => {
          if (typeof i === "string" && /^\d/.test(i)) work.count++
          const v = Reflect.get(column, i) as unknown
          return typeof v === "function" ? v.bind(column) : v
        },
      }),
    ]),
  )
  columns.set("value", (row: number) => (work.count++, tree.value(row)))
  return { work, tree: new Proxy(tree, { get: (t, key, self) => columns.get(key) ?? Reflect.get(t, key, self) }) }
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
  const workOf = (expr: string, xml: string) => {
    const { work, tree } = counting(treeOfDocument(parseDocument(xml)))
    const e = compileXPath(expr, namesOf(namespaces), () => undefined)!
    begin(tree)
    enterRule(1)
    work.count = 0
    try {
      e.test(1)
      return work.count
    } finally {
      finish()
    }
  }

  it.each(RULES)("is looked for without going through all of them each time: %s", (expr) => {
    const xml = (n: number) => `<r>${Array.from({ length: n }, (_, i) => `<a><b f="${i}"/><c>${i}</c></a>`).join("")}</r>`
    expect(workOf(expr, xml(2000)) / workOf(expr, xml(500))).toBeLessThan(5)
  })

  // Found by a review: one element with another inside made all later searches go through all of them.
  it.each([...RULES, "count(//c[not(preceding-sibling::c/. = .)]) <= 1", "count(//c[not(. = preceding-sibling::c)]) = 3"])("also if one of them has another element inside: %s", (expr) => {
    const xml = (n: number) => `<r><a><b f="x"><d/></b><c><d/></c><c>y<d>z</d></c></a>${Array.from({ length: n }, (_, i) => `<a><b f="${i}"/><c>${i}</c></a>`).join("")}<a>${Array.from({ length: n }, (_, i) => `<c>${i}${i === 0 ? "<d>1</d>" : ""}</c>`).join("")}</a></r>`
    expect(workOf(expr, xml(2000)) / workOf(expr, xml(500))).toBeLessThan(5)
    const [fast, full] = both(expr, xml(40))
    expect(fast).toBe(full)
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

// Only exact shapes are remembered. Whatever is close to them has to be as if nothing were: a review found that
// repeated nodes, a step back up, `self::*` on an attribute and long computed values were not.
describe("what is remembered is as if it were not", () => {
  type Outcome = string | typeof BAIL
  /** The results for each node, all in one run or each in a run of its own, in which nothing is remembered yet. */
  const evaluate = (expr: string, tree: Tree, work: { count: number }, apart: boolean): { outcomes: Outcome[]; work: number } | undefined => {
    const e = compileXPath(expr, namesOf(namespaces), () => undefined)
    if (!e) return undefined
    const outcomes: Outcome[] = []
    begin(tree)
    work.count = 0
    for (let row = 1; row < tree.size; row++) {
      enterRule(row)
      try {
        outcomes.push(e.all(row).map((v) => `${typeof v} ${v}`).join("|"))
      } catch (error) {
        if (error !== BAIL) throw error
        outcomes.push(BAIL)
      }
      if (apart) {
        finish()
        begin(tree)
      }
    }
    const count = work.count
    finish()
    return { outcomes, work: count }
  }
  /** @param times how often a loop around the expression repeats it */
  const compare = (expr: string, xml: string, times: number) => {
    const { work, tree } = counting(treeOfDocument(parseDocument(xml)))
    tree.named(0)
    const alone = evaluate(expr, tree, work, true)
    if (!alone) return undefined
    const together = evaluate(times > 0 ? `for $i in (${Array(times).fill("1").join(", ")}) return ${expr}` : expr, tree, work, false)
    const repeated = alone.outcomes.map((o) => (times === 0 || o === BAIL || o === "" ? o : Array(times).fill(o).join("|")))
    if (!together) return undefined
    expect(together.outcomes, `${expr} in ${xml.slice(0, 400)}`).toEqual(repeated)
    // What is remembered is made once, from each node once; and each time takes a few looks to find it.
    expect(together.work, `${expr}, ${tree.size} nodes`).toBeLessThanOrEqual(alone.work * Math.max(times, 1) * 1.05 + 10 * tree.size + 4 * times * tree.size)
    return { bailed: alone.outcomes.includes(BAIL), faster: together.work < alone.work * Math.max(times, 1) * 0.6 }
  }

  it.each<readonly [string, string, number]>([
    ["((., .)[.])/name()", "<a/><b/>", 2],
    ["((b, a)[.])/name()", "<a/><b/>", 2],
    ["count((., @x)/self::*)", '<a x=""/>', 2],
    ["(., @x)/self::* = .", '<a x=""/>', 2],
    ["@x/self::* = preceding::z", `${"<a/>".repeat(8)}<a x=""/>`, 0],
    ["b[position()] = preceding::z", `<z/>${"<a/>".repeat(8)}<a><b/><b/></a>`, 0],
    ["../a = preceding::z", `<z/>${"<a/>".repeat(300)}`, 0],
    ["../a = ''", "<a/>".repeat(300), 2],
    ["concat(@x, ../a[1]/@x) = preceding::z", `<z/><a x="${"x".repeat(17_000)}"/>${Array.from({ length: 50 }, (_, i) => `<a x="${i}"/>`).join("")}`, 0],
    [". = preceding::a", `${"<a><a>1</a><b/></a>".repeat(20)}<a>1</a>`, 0],
    ["@x = preceding::a/@x", Array.from({ length: 20 }, (_, i) => `<a x="${i}"><a x="${i}"/><b x="${i}"/></a>`).join(""), 0],
  ])("%s", (expr, inside, times) => {
    expect(compare(expr, `<r>${inside}</r>`, times)).toBeDefined()
  })

  it("the text of elements inside each other is not read for each of them", () => {
    const xml = `${"<a>".repeat(100)}${"x".repeat(5000)}${"</a>".repeat(100)}`
    const tree = treeOfDocument(parseDocument(xml))
    let read = 0
    const { value } = tree
    tree.value = (row) => {
      const text = value.call(tree, row)
      read += text.length
      return text
    }
    expect(evaluate("count(//a[preceding-sibling::a = @x])", tree, { count: 0 }, false)?.outcomes[0]).toBe("number 0")
    expect(read).toBeLessThanOrEqual(5000)
  })

  it("the text of earlier elements inside each other is not read for each of them", () => {
    const depth = 100
    const xml = `${"<a><a>1</a><a>".repeat(depth)}${"x".repeat(5000)}${"</a><a>2</a></a>".repeat(depth)}`
    const readBy = (expr: string, apart: boolean) => {
      const tree = treeOfDocument(parseDocument(`<r>${xml}</r>`))
      let read = 0
      const { value } = tree
      tree.value = (row) => {
        const text = value.call(tree, row)
        read += text.length
        return text
      }
      return { outcomes: evaluate(expr, tree, { count: 0 }, apart)?.outcomes, read }
    }
    for (const expr of [". = preceding-sibling::a", ". = preceding::a", ". = preceding-sibling::a/a"]) {
      const [together, alone] = [readBy(expr, false), readBy(expr, true)]
      expect(together.outcomes).toEqual(alone.outcomes)
      expect(together.read, expr).toBeLessThanOrEqual(alone.read * 1.05 + xml.length)
    }
  })

  /** The third is how often the characters of the document may be read, to get a value or to find it again. */
  it.each<readonly [string, string, number, (n: number) => string]>([
    ["a value that no node can have", "count(a[some $i in b satisfies b/@x = preceding::z])", 0, (n) => `<z/><a>${"<b/>".repeat(n)}</a>`],
    ["a value that no node can have, among siblings", "count(a[some $i in b satisfies b/@x = preceding-sibling::z])", 0, (n) => `<z/><a>${"<b/>".repeat(n)}</a>`],
    ["nothing earlier", "count(//a[. = preceding-sibling::a])", 0, (n) => `${"<a>".repeat(n)}${"x".repeat(n * 100)}${"</a>".repeat(n)}`],
    ["earlier elements without a value", "count(//a[. = preceding::z/c])", 0, (n) => `<z/>${"<a>".repeat(n)}${"x".repeat(n * 100)}${"</a>".repeat(n)}`],
    ["nodes that come before those of earlier searches", "count((b, //a)[. = preceding::z])", 1, (n) => `${"<a>".repeat(n)}${"x".repeat(n * 100)}${"</a>".repeat(n)}<z>1</z>${"<b/>".repeat(7)}`],
    ["what comes much later", "count(//b[. = preceding::a])", 0, (n) => `${"<b/>".repeat(20)}${`<a>${"x".repeat(100)}</a>`.repeat(n)}`],
    ["long texts that differ at the end", "count(a[some $i in b satisfies @x = preceding::z])", 3, (n) => `<z>${"9".repeat(n * 100)}</z><a x="${"9".repeat(n * 100)}0">${"<b/>".repeat(n)}</a>`],
  ])("takes no more work because of %s: %s", (_, expr, times, make) => {
    const xml = `<r>${make(200)}</r>`
    const source = treeOfDocument(parseDocument(xml))
    let characters = 0
    const read = new Set<number>()
    const { value } = source
    source.value = (row) => {
      const text = value.call(source, row)
      if (!read.has(row)) characters += text.length
      read.add(row)
      return text
    }
    const { work, tree } = counting(source)
    const e = compileXPath(expr, namesOf(namespaces), () => undefined)!
    const { slice } = String.prototype
    const spy = vi.spyOn(String.prototype, "slice").mockImplementation(function (this: string, from, to) {
      const part = slice.call(this, from, to)
      characters += part.length
      return part
    })
    begin(tree)
    enterRule(1)
    work.count = 0
    try {
      expect(e.one(1)).toBe(0)
      expect(work.count).toBeLessThan(30 * tree.size)
      expect(characters).toBeLessThanOrEqual(times * xml.length)
    } finally {
      finish()
      spy.mockRestore()
    }
  })

  it("random expressions and documents", { timeout: 60_000 }, () => {
    const next = random(Number(process.env["FUZZ_SEED"] ?? 1))
    const pick = <A>(of: ReadonlyArray<A>) => of[Math.floor(next() * of.length)]!
    const often = <A>(usual: ReadonlyArray<A>, odd: ReadonlyArray<A>) => pick(next() < 0.35 ? odd : usual)
    const PLACE = ["", "", "[1]", "[last()]", "[2]"]
    const ODD = ["[position()]", "[. = 'a']", "[.]", "[b]", "[last() - 1]", "['a']", "[position() > 1]", "[xs:decimal(.) > 1]"]
    const START = ["b", "a", "a/b", "./b"]
    const ODD_START = ["../a", "..", "//a", "(b, a)", "(., .)", "(., @x)", "a/..", "(b | a)", "preceding::a", "*", ".//b", "('a', 'b')"]
    const SPLIT = ["tokenize(., ' ')", "tokenize(., '[0-9]')"]
    const ODD_SPLIT = ["tokenize(., @x)", "tokenize(@x, 'a')", "self::*", "name()", ".", "string(.)", "concat(@x, ../@x)", "xs:decimal(.)", "text()"]
    const OWN = [".", "@x", "b", "./b/@x", "a/b", "b/.", "b/@y", "y"]
    const ODD_OWN = ["../a", "../@x", "@x/self::*", "b[1]", "b[position()]", "(b, a)", "(., .)", "concat(@x, ../@x)", "string(.)", ".//b", "*", "b/..", "'a'", "xs:decimal(@x)"]
    const BELOW = ["", "/.", "/@x", "/b", "/b/@x"]
    const ODD_BELOW = ["/..", "/../@x", "[1]", "[@x]", "//b", "/self::*", "/string(.)", "/(@x, b)", "/b[1]"]
    const split = () => `${often(START, ODD_START)}${often(PLACE, ODD)}/${often(SPLIT, ODD_SPLIT)}${often(PLACE, ODD)}`
    const earlier = () => {
      const [own, others] = [often(OWN, ODD_OWN), `preceding${pick(["", "-sibling"])}::${pick(["a", "b", "c", "y"])}${often(BELOW, ODD_BELOW)}`]
      return next() < 0.5 ? `${own} = ${others}` : `${others} = ${own}`
    }
    const element = (deep: number, values: number): string => {
      const value = () => pick(["", "a", "a b", "b 1 a", ...Array.from({ length: 4 }, () => String(Math.floor(next() * values))), ...(next() < 0.02 ? ["x".repeat(16_500) + pick(["1", "2"])] : [])])
      const name = pick(["a", "a", "b", "b", "c"])
      const inside = deep < 3 ? Array.from({ length: Math.floor(next() * 4) }, () => element(deep + 1, values)).join("") : ""
      return `<${name}${next() < 0.7 ? ` x="${value()}"` : ""}>${next() < 0.7 ? value() : ""}${inside}</${name}>`
    }
    let [compared, bailed, faster] = [0, 0, 0]
    for (let i = 0; i < 40; i++) {
      const values = pick([2, 5, 1000])
      const xml = `<r x="a">${Array.from({ length: pick([3, 12, 30]) }, () => element(1, values)).join("")}</r>`
      for (let j = 0; j < 40; j++) {
        const inLoop = next() < 0.5
        const c = compare(inLoop ? split() : earlier(), xml, inLoop ? 4 : pick([0, 0, 12]))
        if (!c) continue
        compared++
        if (c.bailed) bailed++
        if (c.faster) faster++
      }
    }
    // The comparison is worth something only if all of this occurs.
    expect(compared).toBeGreaterThan(700)
    expect(bailed).toBeGreaterThan(50)
    expect(faster).toBeGreaterThan(100)
  })
})
