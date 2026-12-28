// A search among many elements that is made again and again: after a few times, the fast engine sorts the elements once
// (`Indexed` in fast/xpath.ts). That may change neither a result nor an error, and may never take more work.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createInvoice } from "../src/create.ts"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import { NumberError } from "../src/exact.ts"
import { BAIL, begin, compileXPath, enterRule, finish } from "../src/fast/xpath.ts"
import type { Tree } from "../src/fast/tree.ts"
import { validate } from "../src/index.ts"
import { compileSchematron } from "../src/schematron/compile.ts"
import { namesOf } from "../src/schematron/program.ts"
import { runSchematron } from "../src/schematron/run.ts"
import { evaluateXPath } from "../src/xpath.ts"

const XS = "http://www.w3.org/2001/XMLSchema"
/** Counts how often the engine looks at a node, instead of measuring time. */
const counting = (tree: Tree) => {
  const work = { count: 0 }
  const columns = new Map(
    (["name", "parent", "end", "attrs", "flags"] as const).map((key) => [
      key as string | symbol,
      new Proxy(tree[key], {
        get: (column, i) => {
          if (typeof i === "string" && /^\d/.test(i)) work.count++
          const v = Reflect.get(column, i) as unknown
          return typeof v === "function" ? v.bind(column) : v
        },
      }),
    ]),
  )
  return { work, tree: new Proxy(tree, { get: (t, key, self) => columns.get(key) ?? Reflect.get(t, key, self) }) }
}
/** The result of an expression in a run of its own, and the work it took. */
const run = (expr: string, xml: string): { result: unknown; work: number } | undefined => {
  const e = compileXPath(expr, namesOf({ xs: XS }), () => undefined)
  if (!e) return undefined
  const { work, tree } = counting(treeOfDocument(parseDocument(xml)))
  begin(tree)
  enterRule(1)
  // Names that are new to the document were looked for, which is not what is counted.
  work.count = 0
  try {
    return { result: e.all(1).map(String), work: work.count }
  } catch (error) {
    // Numbers too long for a calculation are an error of their own, which is reported like the others.
    if (error !== BAIL && !(error instanceof NumberError)) throw error
    return { result: "left to fontoxpath", work: work.count }
  } finally {
    finish()
  }
}

const line = (n: number, inside: string) => `<l n="${n}"><c>${n % 3 ? "S" : "Z"}</c>${inside}<v>${n}.${n % 10}</v></l>`
const lines = (count: number, rates: ReadonlyArray<string>) => Array.from({ length: count }, (_, n) => line(n, `<p>${rates[n % rates.length]}</p>`)).join("")
const document = (inside: string, wanted: ReadonlyArray<string>) => `<r>${inside}${wanted.map((k) => `<k>${k}</k>`).join("")}</r>`

/**
 * What `for $k in <each of the document's k> return …` yields must be what each search yields that has the value itself
 * in the place of `$k`. An index is only made for a variable, so these are certainly evaluated as usual.
 */
const compare = (search: string, xml: string, wanted: number, type: "string" | "xs:decimal", wrap = (s: string) => s) => {
  const together = run(wrap(`for $k in /r/k/${type}(.) return ${search}`), xml)
  if (!together) return undefined
  const values = [...xml.matchAll(/<k>([^<]*)<\/k>/g)].map(([, v]) => (type === "string" ? `'${v}'` : `xs:decimal('${v}')`))
  expect(values).toHaveLength(wanted)
  const alone = values.map((v) => run(wrap(search.replaceAll("$k", v)), xml)!)
  if (alone.some((a) => !a)) return undefined
  const failed = alone.some((a) => a.result === "left to fontoxpath")
  return {
    together: together.result,
    alone: failed ? "left to fontoxpath" : alone.flatMap((a) => a.result as string[]),
    work: together.work,
    workAlone: alone.reduce((n, a) => n + a.work, 0),
  }
}

describe("a search among many elements, again and again", () => {
  const names = namesOf({ xs: XS })
  const options = { namespaceResolver: (p: string | null) => (p === "xs" ? XS : null) }
  const rows = (rates: ReadonlyArray<string>) => lines(60, rates)
  const evaluate = (expr: string, inside: string) => {
    const doc = parseDocument(document(inside, ["19", "7", "3", "19", "7", "3", "19", "7", "3", "19", "7", "3"]))
    begin(treeOfDocument(doc))
    try {
      return [compileXPath(expr, names, () => undefined)!.one(0), evaluateXPath(expr, doc as never, null, null, evaluateXPath.ANY_TYPE, options)]
    } finally {
      finish()
    }
  }

  it.each([
    "sum(for $k in /r/k/xs:decimal(.) return sum(/r/l[c = 'S' and xs:decimal(p) = $k]/xs:decimal(v)) * $k)",
    "sum(for $k in /r/k/xs:decimal(.) return count(/r/l[c = 'S'][xs:decimal(p) = $k]/v))",
    "sum(for $k in /r/k/xs:decimal(.) return count(/r/l[xs:decimal(p) = $k][c = 'S']))",
    "sum(for $k in /r/k/string(.) return count(//l[p = $k]))",
    "sum(for $k in /r/k/xs:decimal(.) return sum(/r/l[xs:decimal(p) = $k]/preceding-sibling::l/xs:decimal(v)))",
    "every $k in /r/k/xs:decimal(.) satisfies exists(/r/l[xs:decimal(p) = $k])",
  ])("%s gives fontoxpath's result", (expr) => {
    for (const rates of [["19", "7"], ["19.00", " 7 ", "+3", "019"], ["19", "19.0000000000000001"]]) {
      const [fast, full] = evaluate(expr, rows(rates))
      expect(fast).toEqual(full)
    }
  })

  it("does not hide a number that cannot be read, nor report one that nobody asks for", () => {
    const expr = "sum(for $k in /r/k/xs:decimal(.) return count(/r/l[c = 'S' and xs:decimal(p) = $k]))"
    expect(evaluate(expr, rows(["19", "7"]) + line(60, "<p>x</p>"))).toEqual([160, 160])
    expect(() => evaluate(expr, rows(["19", "7"]) + line(61, "<p>x</p>"))).toThrow(BAIL as never)
  })

  it("starts anew where the search begins at another element", () => {
    const groups = [["19", "7"], ["7"], ["3", "19"]].map((rates) => `<g>${lines(40, rates)}</g>`).join("")
    for (const expr of [
      "sum(for $k in /r/k/string(.) return sum(/r/g/l[@n = '1']/count(../l[p = $k])))",
      "sum(for $k in /r/k/string(.) return sum(/r/g/l/v/count(../../l[p = $k])))",
      "sum(/r/g/l[@n = '1']/sum(for $k in /r/k/string(.) return count(../l[p = $k])))",
    ]) {
      const [fast, full] = evaluate(expr, groups)
      expect(fast).toEqual(full)
    }
  })

  const WANTED = Array.from({ length: 12 }, (_, i) => String(i))
  it.each<readonly [string, "string" | "xs:decimal"]>([
    ["count(/r/l[p = $k])", "string"],
    ["count(/r/l[$k = xs:decimal(p)]/v)", "xs:decimal"],
    ["sum(/r/l[c = 'S' and xs:decimal(p) = $k]/xs:decimal(v))", "xs:decimal"],
    ["sum(/r/l[c = 'S'][p/xs:decimal(.) = $k]/v/xs:decimal(.))", "xs:decimal"],
    ["count(//l[not(x) and (c = ('S', 'T') or c = 'Z') and normalize-space(p) = $k])", "string"],
    ["count(/r[not(x)]/l[@n = $k]/v)", "string"],
    ["exists(/r/l/p[xs:decimal(.) = $k])", "xs:decimal"],
    ["sum(/r/l[xs:decimal(p) = $k]/xs:decimal(v[1]))", "xs:decimal"],
    ["(for $c in 'S', $none in '' return sum(/r/l[not(x) and xs:decimal(p) = $k and c = $c and normalize-space(x) = $none]/xs:decimal(v)))", "xs:decimal"],
  ])("looks at each node only once: %s", (search, type) => {
    const { together, alone, work, workAlone } = compare(search, document(lines(200, WANTED), WANTED), 12, type)!
    expect(together).toEqual(alone)
    // Six searches as usual, and one for the index.
    expect(work).toBeLessThan(workAlone * 0.75)
    // As many searches as lines take work in proportion to their number, not to its square.
    const values = (n: number) => Array.from({ length: n }, (_, i) => String(i))
    const workFor = (n: number) => run(`for $k in /r/k/${type}(.) return ${search}`, document(lines(n, values(n)), values(n)))!.work
    expect(workFor(800) / workFor(200)).toBeLessThan(5)
  })

  // The rules for the VAT categories without a rate, for a rate, and for a line with several categories.
  const numbers = (n: number) => Array.from({ length: n }, (_, i) => String(i))
  const taxes = (n: number, rates: (i: number) => string) => `<l><v>1</v>${numbers(n).map((_, i) => `<t><c>S</c><p>${rates(i)}</p></t>`).join("")}</l>`
  it.each<readonly [string, string, (n: number) => string]>([
    ["a sum that is the same for all", "for $s in /r/k return $s/sum(../l[c = 'S']/xs:decimal(v))", (n) => document(lines(n, ["19"]), numbers(n))],
    ["a sum from further up", "/r/g/k/sum(../../l[c = 'S'][x = 'y' or not(x)]/xs:decimal(v))", (n) => `<r>${lines(n, ["19"])}<g>${"<k>1</k>".repeat(n)}</g></r>`],
    ["the same rate", "for $k in /r/k/xs:decimal(.) return sum(/r/l[c = 'S' and xs:decimal(p) = $k]/xs:decimal(v))", (n) => document(lines(n, ["19"]), Array<string>(n).fill("19"))],
    ["the same rate with many digits", "for $k in /r/k/xs:decimal(.) return sum(/r/l[c = 'S' and xs:decimal(p) = $k]/xs:decimal(v))", (n) => document(lines(n, ["19.00000000000001"]), Array<string>(n).fill("19.000000000000010"))],
    ["rates with many digits", "for $k in /r/k/xs:decimal(.) return count(/r/l[c = 'S'][xs:decimal(p) = $k]/v)", (n) => document(lines(n, numbers(n).map((i) => `${i}.00000000000001`)), numbers(n).map((i) => `${i}.000000000000010`))],
    ["rates of which there is always one, but late", "for $k in /r/k/xs:decimal(.) return exists(/r/l[c = 'S'][xs:decimal(p) = $k])", (n) => document(lines(n, ["99"]) + lines(n, numbers(n)), numbers(n))],
    ["many rates in one line", "for $k in /r/k/xs:decimal(.) return exists(/r/l[t/c = 'S'][t/xs:decimal(p) = $k])", (n) => document(taxes(n, String), numbers(n))],
    ["many rates in one line, none of which is looked for", "for $k in /r/k/xs:decimal(.) return sum(/r/l[t/c = 'S'][t/xs:decimal(p) = $k]/xs:decimal(v))", (n) => document(taxes(n, () => "99"), numbers(n))],
  ])("takes work in proportion to the size for %s", (_, expr, xml) => {
    const works = [400, 1600].map((n) => run(expr, xml(n))!.work)
    expect(works[1]! / works[0]!).toBeLessThan(5)
    const doc = parseDocument(xml(90))
    const full = evaluateXPath(expr, doc as never, null, null, evaluateXPath.ANY_TYPE, options) as unknown[]
    expect(run(expr, xml(90))!.result).toEqual([full].flat().map(String))
  })

  it("finds each line once for each of its rates, and in order", () => {
    const some = numbers(40).map((n) => `<l n="${n}"><p>${+n % 3}</p><p>1.0</p><p>${+n % 5}</p><p>1</p></l>`).join("")
    // Six searches that find nothing, then there is an index.
    const wanted = ["6", "7", "8", "9", "10", "11", "1", "2", "0", "4"]
    const { together, alone } = compare("/r/l[p/xs:decimal(.) = $k]/string(@n)", document(some, wanted), wanted.length, "xs:decimal")!
    expect(together).toEqual(alone)
    expect((together as string[]).slice(0, 40)).toEqual(numbers(40))
  })

  it("goes on as usual if a line has an unreadable rate behind the one that is looked for", () => {
    // `//g` collects its nodes while each of them searches. An index that is given up must not disturb that.
    const groups = "<g><g><g/></g></g>".repeat(40)
    const xml = (last: string) => `<r><l><p>1</p><p>${last}</p></l><l><p>2</p></l>${groups}</r>`
    const expr = "count(//g[every $k in xs:decimal('1') satisfies count(/r/l[p/xs:decimal(.) = $k]) = 1]/ancestor::g)"
    const search = "for $k in (1, 1, 1, 1, 1, 1, 1, 1, 1) return count(/r/l[p/xs:decimal(.) = $k])"
    for (const last of ["2", "x", "1".repeat(5001)]) {
      const once = run("count(/r/l[p/xs:decimal(.) = 1])", xml(last))!.result
      if (last === "2") expect(once).toEqual(["1"])
      expect(run(search, xml(last))!.result).toEqual(Array.isArray(once) ? Array(9).fill("1") : once)
      expect(run(expr, xml(last))!.result).toEqual(Array.isArray(once) ? ["80"] : once)
    }
  })

  it("adds up again for another place or another rate", () => {
    const places = numbers(3).map((n) => `<g>${lines(10 + +n, ["1", "2"])}<k>1</k><k>2</k><k>1</k></g>`).join("")
    for (const expr of ["/r/g/k/sum(../l[c = 'S']/xs:decimal(v))", "for $k in ('1', '2', '1', '3') return /r/g/k/sum(../l[p = $k]/xs:decimal(v))", "(/r/g[1]/k[1], /r/g[2]/k[1], /r/g[1]/k[2]) ! sum(../l/xs:decimal(v))"]) {
      const full = evaluateXPath(expr, parseDocument(`<r>${places}</r>`) as never, null, null, evaluateXPath.ANY_TYPE, options) as unknown[]
      const fast = run(expr, `<r>${places}</r>`)
      if (fast) expect(fast.result).toEqual(full.map(String))
    }
  })

  it("does not search all nodes again if few or none of them are of the kind that is looked for", () => {
    const values = (n: number) => Array.from({ length: n }, (_, i) => String(i))
    const workFor = (n: number) => run("for $k in /r/k/string(.) return count(/r/l[c = 'X'][p = $k])", document(lines(n, values(n)), values(n)))!
    expect(workFor(800).work / workFor(200).work).toBeLessThan(5)
  })

  // Found by a review of the first version, which made an index for more than these simple paths.
  const usual = (s: string) => s
  const same = ["", "", "", "", "", ""]
  it.each<readonly [string, string, string, ReadonlyArray<string>, (s: string) => string]>([
    ["nodes that occur twice", "count((l[1], l)[. = $k])", "<l/>".repeat(31), same, usual],
    ["nodes that occur twice, as values", "count((l, l)[. = $k]/string(.))", "<l/>".repeat(16), same, usual],
    ["another focus than a node", "count((if (. = 'A') then () else /r/l)[. = $k])", "<l/>".repeat(32), same, (s) => `'A' ! (${s})`],
    ["a node that occurs twice next to itself", "count((/r/l, /r/l[last()])[p = $k])", lines(32, ["1"]), ["1", "1", "1", "1", "1", "1", "1", "1"], usual],
    ["several strings as the focus", "('x', 'y') ! count((if (. = 'x') then () else /r/l)/p[. = $k])", lines(32, ["1"]), ["1", "1", "1", "1", "1", "1", "1", "1"], usual],
    ["an error in a later predicate", "count(l[. = $k][substring('x', xs:decimal(.))])", "<l>9007199254740993</l>".repeat(32), same, usual],
    ["steps back up", "count(l[. = $k]/../l)", "<l/>".repeat(300), same, usual],
    ["a last step in parentheses", "exists(/r/l[. = $k]/(v))", "<l/>", same, usual],
    ["a last step in parentheses, of nodes inside each other", "(//l[@n = $k]/(v)) ! string(.)", '<l n="1"><l n="1"><v>1</v></l><v>2</v></l>', ["1", "1", "1", "1", "1", "1", "1", "1"], usual],
    ["a comparison of all pairs in a predicate, behind an earlier match", "exists(/r/l[p != q and @n = $k])", `<l n="1">${"<p>1</p>".repeat(100)}<q>2</q>${"<q>1</q>".repeat(100)}</l>`, ["1", "1", "1", "1", "1", "1", "1", "1"], usual],
    ["a condition that the first of many nodes fulfils", "count(/r/l[../l/@n = '1'][@n = $k])", lines(100, ["1"]).replaceAll(/n="\d+"/g, 'n="1"'), ["1", "1", "1", "1", "1", "1", "1", "1"], usual],
    ["a key that reads the neighbours", "exists(l[../l/@n = $k])", lines(300, ["1"]), ["0", "0", "0", "0", "0", "0"], usual],
  ])("is as usual for %s", (_, search, inside, wanted, wrap) => {
    for (const from of ["", "/r/"]) {
      const absolute = search.replace(/\bl(?=\[|, l\))/g, `${from}l`)
      const c = compare(absolute, document(inside, wanted), wanted.length, "string", wrap)
      if (!c) continue
      expect(c.together).toEqual(c.alone)
      expect(c.work).toBeLessThanOrEqual(c.workAlone * 1.2 + 3 * treeOfDocument(parseDocument(document(inside, wanted))).size)
    }
    expect(compare(search, document(inside, wanted), wanted.length, "string", wrap)).toBeDefined()
  })

  it("leaves an error to be found that is behind a match", async () => {
    // `exists` in BR-S-08 of UBL finds an allowance with the rate, and behind it one whose rate has 5,001 digits.
    const xml = readFileSync(new URL("./fixtures/unreadable-behind-match.ubl.xml", import.meta.url), "utf8")
    const { valid, complete, problems } = await validate(xml)
    expect([valid, complete, problems.map((p) => p.ruleId)]).toEqual([false, false, ["BR-S-08"]])
    // Here, the line with the rate `x` is in an element that UBL does not know, so only the rules themselves get to see it.
    const rules = compileSchematron(readFileSync(new URL("../../rules/data/en16931/1.3.17/ubl/EN16931-UBL-validation-preprocessed.sch", import.meta.url), "utf8"))
    const doc = parseDocument(readFileSync(new URL("./fixtures/unreadable-elsewhere.ubl.xml", import.meta.url), "utf8"))
    expect(runSchematron(rules, doc).problems.map((p) => p.id)).toContain("BR-S-08")
    for (const [rows, result] of [["<l>1</l>", ["true"]], ["<l>1</l><l>x</l>", "left to fontoxpath"]] as const)
      for (const times of [1, 9]) expect(run(`every $k in (${Array(times).fill(1).join(", ")}) satisfies exists(/r/l[xs:decimal(.) = $k])`, `<r>${rows}</r>`)?.result).toEqual(result)
  })

  it("takes no more work if the place changes all the time, or if nothing needs what is looked for", () => {
    // The same search from as many places as there are groups, each by turns with another.
    const groups = (n: number) => `<r>${`<g>${lines(n, ["1"])}<k>1</k></g>`.repeat(2)}</r>`
    const work = (search: string, n: number) => run(search, groups(n))!.work
    const loop = (times: number) => `for $k in (${Array(times).fill("'1'").join(", ")}) return /r/g/k/count(../l[p = $k])`
    expect(work(loop(20), 200)).toBeLessThanOrEqual(work(loop(1), 200) * 20 * 1.05)
    const missing = (key: string) => `count(/r/g/l[(for $k in count(../l) return count(../missing[xs:decimal(.) = ${key}])) = 0])`
    expect(work(missing("$k"), 100)).toBeLessThanOrEqual(work(missing("1"), 100) * 1.05)
  })

  it("does not take a long value as a key, of which many would be compared with each other", () => {
    const long = Array.from({ length: 40 }, (_, i) => "x".repeat(17_000) + i)
    const work = (values: ReadonlyArray<string>) => {
      const c = compare("count(/r/l[p = $k])", document(lines(40, values), values.slice(0, 12)), 12, "string")!
      expect(c.together).toEqual(c.alone)
      return c.work
    }
    expect(work(long)).toBeGreaterThan(work(long.map((s) => s.slice(-9))) * 1.5)
  })

  // What an index is made for, and what is close to it.
  const START = ["/r/l", "//l", "/r/g/l", "/r/l/p", "/r/g[c = 'S']/l", "//g/l", "/r/l/@n", "/r/k[1]/../l", "../r/l"]
  const ODD_START = ["l", ".//l", "../r/l[1]/../l", "../../r/l", "../..//l", "(l[1], l)", "(l, l)", "(/r/l, /r/l)", "/r/(l, l)", "//l/..", "/r/l/../l", "/r/l[1]/../l", "(if (. = 'A') then () else /r/l)", "/r/*", "/r/l/ancestor-or-self::*", "(//l | /r/l)"]
  const KEY = ["p", ".", "@n", "p/string(.)", "normalize-space(p)", "v", "g/p", "c"]
  const ODD_KEY = ["(@n, p[../q])", "(., @n/self::*)", "g/l/p", "../l/@n", "../l/p", "(p, p)", "(p, c)", "*", ".//p", "p[1]", "p[last()]", "following-sibling::l/p", "/r/l/p", "..", "concat(p, c)", "string(position())"]
  const TEST = ["c = 'S'", "(not(x) or x = '1')", "not(x)", "v", "xs:decimal(v) > 3", "c = ('S', 'T')", "true()", "normalize-space(c) = 'S'"]
  const ODD_TEST = ["exists(for $z in ('S', 'T', '') return count(//l[c = $z]))", "not(//l[c = $k])", "position() > 2", "last()", "2", "../l/c = 'S'", "substring('x', xs:decimal(p))", "count(../l) > 3", "xs:decimal(c) = 1", "$k = '7'", "$k != '2'", "p = $k"]
  const REST = ["", "", "/v", "/p", "/@n", "/string(.)", "/xs:decimal(v)", "/v/xs:decimal(.)", "/g/p", "/xs:decimal(v[1])", "/xs:decimal(v[2])", "/xs:decimal(p[1])"]
  const ODD_REST = ["/(v)", "/(v, p)", "/(.)", "/(p)/..", "/..", "/../l", "/../../r/l", "/ancestor::r/l", "/following-sibling::l", "/preceding-sibling::l/v", "/.//p", "//v", "[1]", "[last()]", "[xs:decimal(p) > 1]", "[substring('x', xs:decimal(.))]", "/(v, v)", "/v[1]", "/xs:decimal(v[last()])", "/xs:decimal((../l/v)[1])", "/xs:decimal(v[1][. > 3])", "/xs:decimal(g/p[1])", "/xs:decimal(v[1.5])", "/xs:decimal(v[0])", "/string-length(c)"]
  /** A second value that has to be equal, of a variable `$c` that is one text, a missing one, several or an error. */
  const SECOND = ["c = $c", "$c = c", "normalize-space(c) = $c", "normalize-space(x) = $c", "v = $c", "@n = $c", "x = $c", "normalize-space(p) = $c"]
  const ODD_SECOND = ["(c, p) = $c", "xs:decimal(p) = $c", "xs:decimal(c) = $c", "../l/c = $c", "c != $c", "c = ($c, 'Z')", "string(position()) = $c", "p[1] = $c"]
  const OF = ["'S'", "'S'", "'Z'", "''", "/r/k[2]/string(.)", "/r/k[3]", "'1\u0000S'"]
  const ODD_OF = ["/r/k[99]/string(.)", "('S', 'Z')", "/r/k[position() < 4]/string(.)", "xs:decimal('1')", "xs:decimal(/r/l[1]/c)", "xs:decimal(/r/k[2])"]
  const WRAP = [(s: string) => `count(${s})`, (s: string) => `exists(${s})`, (s: string) => `empty(${s})`, (s: string) => `sum(${s})`, (s: string) => s, (s: string) => `${s} ! string(.)`, (s: string) => `boolean(${s})`, (s: string) => `not(${s})`]
  const VALUE = ["19", "7", "19.00", " 7 ", "0", "S", "", "3"]

  // Found by a review: the nodes in another order than the document's, and several values, of which not all are read as usual.
  it.each([
    ["some $k in ('', '', '', '', '', '', '1') satisfies exists(//g/l[@n = $k][p/string(.)])", '<g><g><l n="1"><p>1</p></l></g><l n="1"><p/><p/></l></g>', "left to fontoxpath"],
    ["for $k in ('', '', '', '', '', '', '') return count(/r/l[(., @x/self::*) = $k])", '<l x=""/>', Array(7).fill("1")],
    ["for $k in ('', '', '', '', '', '', '') return count(/r/l[p = $k])", "<l><p/><p>x</p></l>", Array(7).fill("1")],
  ])("does not see more or less than the usual way: %s", (expr, inside, expected) => {
    expect(run(expr, `<r>${inside}</r>`)?.result).toEqual(expected)
  })

  // Found by a review: one line with a second tax that has no rate made all searches as slow as without an index.
  it.each(["t/xs:decimal(p)", "xs:decimal(t/p)"])("a second element on the way without a value changes nothing: %s", (key) => {
    const wanted = Array.from({ length: 200 }, (_, i) => String(i))
    const lines = wanted.map((n) => `<l><t><p>${n}</p></t>${n === "0" ? "<t><c>OTH</c></t>" : ""}</l>`).join("")
    const c = compare(`count(/r/l[${key} = $k])`, document(lines, wanted), wanted.length, "xs:decimal")!
    expect(c.together).toEqual(c.alone)
    expect(c.work).toBeLessThan(c.workAlone / 5)
  })

  it.each(["t/normalize-space(p)", "normalize-space(t/p)", "t/p", "t/@p", "t/xs:decimal(p)"])("several elements on the way, with one value, none or several: %s", (key) => {
    const type = key.includes("decimal") ? "xs:decimal" : "string"
    for (const odd of ["<t/>", "<t/><t/>", "<t><p>1</p></t><t/>", '<t/><t p="1"><p>1</p></t>', "<t><p>1</p></t><t><p>2</p></t>", "<t><p>1</p><p>2</p></t>", '<t p="1"/><t p="2"/>', "<t><p/></t><t><p>1</p></t>"]) {
      const lines = `<l><t p="1"><p>1</p></t></l><l>${odd}</l>`.repeat(5)
      const wanted = ["3", "3", "3", "3", "3", "3", "1", "2", ...(type === "string" ? [""] : []), "3"]
      const c = compare(`count(/r/l[${key} = $k])`, document(lines, wanted), wanted.length, type)
      if (c) expect(c.together, odd).toEqual(c.alone)
    }
  })

  it("searches inside a search do not multiply", () => {
    const workOf = (depth: number) => {
      let e = "true()"
      for (let i = 0; i < depth; i++) e = `exists(for $k in ('', '', '', '', '', '') return count(/r/l[${e}][@x = $k]))`
      return run(e, '<r><l x=""/></r>')!.work
    }
    expect(workOf(11)).toBeLessThan(1000)
  })

  it.each(["../l/@x", "../*/@x", "//@x", "preceding-sibling::l/@x"])("does not read all values of a node where the usual way stops at the first: %s", (key) => {
    const xml = document(`<l x="1"/>${"<l/>".repeat(200)}`, Array(9).fill("1"))
    const c = compare(`count(/r/l[${key} = $k])`, xml, 9, "string")!
    expect(c.together).toEqual(c.alone)
    expect(c.work).toBeLessThanOrEqual(c.workAlone * 1.2 + 600)
  })

  it("gives the same result, or the same error, for no more work: one odd part each", { timeout: 120_000 }, () => {
    // Every rate occurs in elements that are inside each other, too, and in groups. In the second document, elements have several.
    const inner = (n: number) => `<l n="${n}"><c>S</c><l n="${n}"><c>${n % 2 ? "S" : "Z"}</c><p>${n % 5}</p><v>${n % 9}</v></l><p>${n % 5}</p><v>${n % 7}</v></l>`
    const several = (n: number) => `<l n="${n}"><c>S</c><p>${n % 5}</p><p>${n % 3}</p><v>${n % 7}</v><v>1</v></l>`
    // Those from the sixth on are found with the index.
    const wanted = ["4", "0", "9", "2", "3", "1", "2", "0", "4"]
    const documents = [inner, several].map((make) => {
      const some = (count: number) => Array.from({ length: count }, (_, i) => make(count + i)).join("")
      return document(`<g><c>S</c>${some(33)}</g>${some(34)}<g>${some(5)}</g>`, wanted)
    })
    const searches = [
      ...START.flatMap((start) => ["", "/v"].map((rest) => [start, "", "p", "", rest])),
      ...REST.map((rest) => ["//l", "", "p", "", rest]),
      ...ODD_START.map((start) => [start, "", "p", "", ""]),
      ...[...KEY, ...ODD_KEY].flatMap((key) => ["/r/l", "//l"].map((start) => [start, "", key, "", ""])),
      ...[...TEST, ...ODD_TEST].flatMap((test) => [[`/r/g[${test}]/l`, "", "p", "", ""], [`//l[${test}]`, "", "p", "", ""], ["//l", `${test} and `, "p", "", ""], ["//l", "", "p", `[${test}]`, ""]]),
      ...ODD_REST.map((rest) => ["//l", "", "p", "", rest]),
      ...[...SECOND, ...ODD_SECOND].map((second) => ["//l", "", "p", "", "/v", second, "'S'"]),
      ...[...OF, ...ODD_OF].map((of) => ["//l", "", "p", "", "/v", "normalize-space(c) = $c", of]),
    ]
    let compared = 0
    for (const xml of documents) {
      const { size } = treeOfDocument(parseDocument(xml))
      for (const type of ["string", "xs:decimal"] as const)
        for (const [start, before, key, after, rest, second, of] of searches)
          for (const make of [(s: string) => `count(${s})`, (s: string) => `${s} ! string(.)`]) {
            const plain = make(`${start}[${before}${type === "string" ? key : `xs:decimal(${key})`} = $k${second ? ` and ${second}` : ""}]${after}${rest}`)
            const search = of ? `(for $c in ${of} return (${plain}))` : plain
            const c = compare(search, xml, wanted.length, type)
            if (!c) continue
            const about = `${search} (${type}) in document ${documents.indexOf(xml)}`
            expect(c.together, about).toEqual(c.alone)
            expect(c.work, about).toBeLessThanOrEqual(c.workAlone * 1.2 + 3 * size)
            compared++
          }
    }
    expect(compared).toBeGreaterThan(400)
  })

  it("gives the same result, or the same error, for no more work: random paths and documents", { timeout: 120_000 }, () => {
    let seed = Number(process.env["FUZZ_SEED"] ?? 1)
    const random = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
      return seed / 0x80000000
    }
    const pick = <A>(of: ReadonlyArray<A>): A => of[Math.floor(random() * of.length)]!
    const often = <A>(usual: ReadonlyArray<A>, other: ReadonlyArray<A>, share = 0.3): A => pick(random() < share ? other : usual)
    const inside = () => {
      const p = () => `<p>${often(VALUE, ["x", "9007199254740993", "19<!-- -->0", "<b>7</b>"], 0.02)}</p>`
      const several = random() < 0.3
      const rate = () => (several && random() < 0.05 ? p() + p() : p()) + (random() < 0.05 ? `<g>${p()}</g>` : "")
      const some = (n: number) => Array.from({ length: n }, (_, i) => (random() < 0.05 ? `<l n="${i}"/>` : line(i % 40, random() < 0.05 ? line(i, rate()) : rate()))).join("")
      return `${some(pick([20, 40, 60]))}<g><c>S</c>${some(pick([5, 40]))}</g><g>${some(40)}</g>`
    }

    let [compared, failed, faster] = [0, 0, 0]
    for (let i = 0; i < 40; i++) {
      const wanted = Array.from({ length: 10 }, () => pick(VALUE.filter((v) => v !== "S" && v !== "")))
      const xml = document(inside(), wanted)
      const size = treeOfDocument(parseDocument(xml)).size
      for (let j = 0; j < 40; j++) {
        const type = pick(["string", "xs:decimal"] as const)
        // Half of them have one odd part or several, the others none.
        const odd = random() < 0.5 ? 0.4 : 0
        const key = often(KEY, ODD_KEY, odd)
        const read = type === "string" ? key : `xs:decimal(${key})`
        const equal = random() < 0.8 ? `${read} = $k` : `$k = ${read}`
        const test = () => often(TEST, ODD_TEST, odd)
        const second = random() < 0.3 ? ` and ${often(SECOND, ODD_SECOND, odd)}` : ""
        const both = random() < 0.5 ? equal + second : second ? `${second.slice(5)} and ${equal}` : equal
        const search = `${often(START, ODD_START, odd)}${random() < 0.3 ? `[${test()}]` : ""}[${random() < 0.5 ? `${test()} and ` : ""}${both}]${random() < odd ? `[${test()}]` : ""}${often(REST, ODD_REST, odd)}`
        const wrap = random() < odd / 4 ? (s: string) => `'A' ! (${s})` : undefined
        const whole = pick(WRAP)(search)
        const c = compare(second ? `(for $c in ${often(OF, ODD_OF, odd)} return (${whole}))` : whole, xml, wanted.length, type, wrap)
        if (!c) continue
        const about = `${whole} (${type}${wrap ? ", 'A'" : ""}) in document ${i}`
        expect(c.together, about).toEqual(c.alone)
        // The index is made after six searches that looked at every node, with the work of one more.
        expect(c.work, about).toBeLessThanOrEqual(c.workAlone * 1.2 + 3 * size)
        compared++
        if (c.alone === "left to fontoxpath") failed++
        if (c.work < c.workAlone * 0.85) faster++
      }
    }
    // The comparison is worth something only if all of this occurs.
    expect(compared).toBeGreaterThan(900)
    expect(failed).toBeGreaterThan(50)
    expect(faster).toBeGreaterThan(200)
  })

  it.each(["ubl", "cii", "extended"])("takes little longer with thousands of VAT rates than with one: %s", { timeout: 120_000 }, async (kind) => {
    const party = { name: "A", vatId: "DE123456789", address: { line1: "B 1", postalCode: "10115", city: "Berlin", country: "DE" }, electronicAddress: { scheme: "EM", value: "a@example.com" }, contact: { name: "C", phone: "+49 30 1234567", email: "a@example.com" } }
    const invoice = async (rates: number) => {
      const vat = (i: number) => ({ category: "S" as const, rate: ((i % rates) + 100) / 100 })
      const items = Array.from({ length: 3000 }, (_, i) => ({ name: "D", quantity: 1, unit: "HUR", unitPrice: "10.00", vat: vat(i) }))
      const allowances = Array.from({ length: 3000 }, (_, i) => ({ amount: "1.00", reason: "E", vat: vat(i) }))
      const { xml } = await createInvoice({ number: "1", issueDate: "2026-12-22", dueDate: "2027-01-05", buyerReference: "1", seller: party, buyer: party, payment: { method: "transfer", iban: "DE02120300000000202051" }, lines: items, allowances }, { syntax: kind === "ubl" ? "ubl" : "cii", validate: false })
      return kind === "extended" ? xml.replace(/urn:cen\.eu:en16931:2017#compliant#[^<]*/, "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended") : xml
    }
    const [one, many] = [await invoice(1), await invoice(3000)]
    const timeOf = async (xml: string) => {
      const start = performance.now()
      const { valid, ruleSet } = await validate(xml)
      expect([valid, ruleSet?.id === "zugferd-extended"]).toEqual([true, kind === "extended"])
      return performance.now() - start
    }
    // The first run loads the rules. Compared by turns, so that whatever else the computer does slows down both.
    await timeOf(one)
    const times = [[], []] as [number[], number[]]
    for (let i = 0; i < 3; i++) {
      times[0].push(await timeOf(one))
      times[1].push(await timeOf(many))
    }
    // About two times as long. If every rate looked at every line, it would be 20 to 100 times.
    expect(Math.min(...times[1]) / Math.min(...times[0])).toBeLessThan(8)
  })
})
