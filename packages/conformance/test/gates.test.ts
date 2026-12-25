import assert from "node:assert/strict"
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"
import { strToU8, zipSync } from "fflate"
import type { CorpusItem } from "../src/corpus.ts"
import { assertUnique, isEqual, isReached, KOSIT_GROUPS, missingGroups, partOf, reachOf, ZUGFERD_GROUPS, type Group } from "../src/gates.ts"
import { TEXTS } from "../src/gen/values.ts"
import { unpack } from "../src/kosit.ts"
import { PROFILES, zugferdUnusual } from "../src/zugferd.ts"

const good: Group = { documents: 2, schema: 2, rules: 2, accepted: 1 }
const all = (names: ReadonlyArray<string>) => Object.fromEntries(names.map((n) => [n, good]))

describe("gates", () => {
  it("need every group, and an accepted sample of each profile", () => {
    for (const expected of [KOSIT_GROUPS, ZUGFERD_GROUPS]) {
      assert.deepEqual(missingGroups(all(expected), expected), [])
      assert.equal(missingGroups({}, expected).length, expected.length)
      for (const name of expected) {
        assert.deepEqual(missingGroups({ ...all(expected), [name]: { ...good, rules: 0 } }, expected), [`${name}: none reaches the rules`])
        const rejected = missingGroups({ ...all(expected), [name]: { ...good, accepted: 0 } }, expected)
        assert.deepEqual(rejected, name.startsWith("upstream ") ? [`${name}: no sample is accepted`] : [])
      }
    }
    // One mutant of BASIC and nothing else.
    assert.equal(missingGroups({ "mutated zugferd-basic": good }, ZUGFERD_GROUPS).length, ZUGFERD_GROUPS.length - 1)
    assert.equal(missingGroups({ ...all(KOSIT_GROUPS), "new ubl": good }, KOSIT_GROUPS).length, 1)
  })

  it("do not count no comparison as success", () => {
    assert.deepEqual([isEqual(0, 0, false), isEqual(0, 0, true), isEqual(5, 0, false), isEqual(5, 1, false), isEqual(5, 1, true)], [false, true, true, false, false])
  })

  it("tell asserts that are gone from those that are covered now", () => {
    const baseline = { asserts: 3, neverFailed: ["a", "b"], neverHeld: ["b"] }
    const covered = new Map([["a", { pass: 1, fail: 1 }], ["b", { pass: 1, fail: 0 }], ["c", { pass: 1, fail: 1 }]])
    const some = reachOf(new Set(["a", "b", "c"]), covered, {}, baseline)
    assert.deepEqual([some.closedGaps, some.gone, some.newGaps, isReached(some, 3)], [["a (never failed)", "b (never held)"], [], [], true])
    const none = reachOf(new Set(), covered, {}, baseline)
    assert.deepEqual([none.closedGaps, none.gone, none.fewer, isReached(none, 0)], [[], ["a", "b"], 3, false])
    // One that the baseline does not name.
    assert.equal(isReached(reachOf(new Set(["a", "b"]), covered, {}, baseline), 2), false)
    assert.equal(isReached(reachOf(new Set(["a", "b", "c", "d"]), covered, {}, baseline), 4), false)
  })

  it("do not ask for the impossible, and notice if it happens", () => {
    const none = { asserts: 0, neverFailed: [], neverHeld: [] }
    const unreachable = { failing: new Set(["b"]), holding: new Set<string>() }
    const held = reachOf(new Set(["b"]), new Map([["b", { pass: 1, fail: 0 }]]), {}, none, unreachable)
    assert.deepEqual([held.newGaps, held.cannotFail, isReached(held, 1)], [[], 1, true])
    const failed = reachOf(new Set(["b"]), new Map([["b", { pass: 1, fail: 1 }]]), {}, none, unreachable)
    assert.deepEqual([failed.happened, isReached(failed, 1)], [["b (failed)"], false])
  })

  it("need a name of its own for each document", () => {
    assertUnique(["a", "b"])
    assert.throws(() => assertUnique(["a", "b", "a"]), /1 names are used more than once: a/)
  })

  it("divide the documents into parts that are all of them", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ name: `${i}.xml` }))
    const parts = [1, 2, 3].map((i) => partOf(items, `${i}/3`))
    assert.deepEqual(new Set(parts.flat()), new Set(items))
    assert.equal(parts.flat().length, items.length)
    for (const part of parts) assert.ok(part.length > 70, `only ${part.length}`)
    // A document of both comparisons is in the same part of each, whatever else they have.
    assert.deepEqual(partOf(items.slice(17), "2/3"), parts[1]!.filter((i) => items.indexOf(i) >= 17))
    for (const wrong of ["0/3", "4/3", "2", "a/b"]) assert.throws(() => partOf(items, wrong))
  })
})

describe("unusual values", () => {
  const item = (id: string): CorpusItem => ({
    name: "x.xml",
    origin: "upstream",
    bytes: new TextEncoder().encode(
      `<rsm:CrossIndustryInvoice xmlns:rsm="r" xmlns:ram="a"><rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${id}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext><ram:Name>Seller</ram:Name></rsm:CrossIndustryInvoice>`,
    ),
  })
  const names = (turns: number, profile: (typeof PROFILES)[number]) => zugferdUnusual([item(profile.guidelines[0])], turns).map((i) => i.name)
  it("are all tried if asked for, each once", () => {
    for (const p of PROFILES) {
      const every = names(Infinity, p)
      assertUnique(every)
      for (const [label] of TEXTS) assert.equal(every.filter((n) => n.endsWith(`/Name=${label}`)).length, 1, `${p.id} ${label}`)
      const some = names(3, p)
      assertUnique(some)
      assert.equal(some.filter((n) => n.includes("/Name=")).length, 1)
    }
  })
})

describe("the files of the reference", () => {
  it("are those of the archive, whatever was there", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "beleglint-unpack-"))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const archive = zipSync({ "a/rules.xslt": strToU8("rules"), "b.xsd": strToU8("schema") })
    unpack(archive, dir)
    appendFileSync(join(dir, "a/rules.xslt"), "<!-- changed -->")
    rmSync(join(dir, "b.xsd"))
    unpack(archive, dir)
    assert.deepEqual([readFileSync(join(dir, "a/rules.xslt"), "utf8"), existsSync(join(dir, "b.xsd"))], ["rules", true])
    writeFileSync(join(dir, "own.xml"), "")
    unpack(archive, dir, ["own.xml"])
    assert.throws(() => unpack(archive, dir), /not from the archive.*own\.xml/)
  })
})

describe("the daemon", () => {
  // It needs Java and the validator, which only the workflow "conformance" has.
  it("is never one that runs already", { skip: !process.env.JAVA_HOME && !process.env.JAVA }, async (t) => {
    const { kositConfigDir, startDaemon } = await import("../src/kosit.ts")
    const { loadManifest } = await import("../src/compare.ts")
    const server = createServer((s) => s.end("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n"))
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    t.after(() => server.close())
    const { tag } = loadManifest().sources.find((s) => s.repo === "itplr-kosit/validator-configuration-xrechnung")!
    const { port } = server.address() as { port: number }
    await assert.rejects(startDaemon(await kositConfigDir(tag), port), new RegExp(`Is port ${port} in use`))
  })
})
