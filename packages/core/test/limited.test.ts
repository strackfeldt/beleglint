// What a report has room for. xml-odd.test.ts says that it is enough for files made to break it.
import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { chunks, jsonOf } from "../src/cli/output.ts"
import { createInvoice } from "../src/create.ts"
import * as Beleglint from "../src/effect.ts"
import { parseDocument, treeOfDocument } from "../src/fast/documents.ts"
import { createValidator, customRuleSet, InputError, validate } from "../src/index.ts"
import { Kept, MAX_FINDINGS, MAX_LENGTH, MAX_LIST, Places, shorten, shortenError } from "../src/limited.ts"
import { readInvoice } from "../src/read.ts"
import { minimal } from "./helpers/invoices.ts"
import { makePdf } from "./helpers/pdf.ts"
import { fixture } from "./helpers/read.ts"

const ubl = fixture("en16931.ubl.xml")
const cii = fixture("xrechnung.cii.xml")
const LONG = `urn:${"x".repeat(9000)}`

describe("shorten", () => {
  it("cuts only what is too long, and no character in half", () => {
    expect(shorten("a".repeat(1000))).toBe("a".repeat(1000))
    expect(shorten("a".repeat(1001))).toBe(`${"a".repeat(1000)}…`)
    expect(shorten("ab😀c", 3)).toBe("ab…")
    expect(shorten("ab😀c", 4)).toBe("ab😀…")
  })
})

describe("a shortened schema error", () => {
  it("does not keep the whole one in memory", () => {
    setFlagsFromString("--expose-gc")
    const gc = runInNewContext("gc") as () => void
    const used = () => (gc(), process.memoryUsage().heapUsed / 2 ** 20)
    const before = used()
    // As one text, like those of libxml2.
    const errors = Array.from({ length: 1000 }, (_, i) => shortenError(Buffer.from(`Element '${"x".repeat(100_000)}${i}': This element is not expected. Expected is ( b ).`).toString("latin1")))
    expect(used() - before).toBeLessThan(20) // of 95 MB
    expect(errors[999]).toBe(`Element '${"x".repeat(991)}…': This element is not expected. Expected is ( b ).`)
  })
})

describe("what is kept", () => {
  const add = (kept: Kept<string>, severity: "error" | "warning" | "information", count: number, text: string = severity) => {
    for (let i = 0; i < count; i++) kept.add(severity, () => text)
  }

  it("is everything, in its order, if there is room", () => {
    const kept = new Kept<string>((s) => s.length)
    for (const s of ["warning", "error", "information", "error"] as const) add(kept, s, 1)
    expect(kept.items()).toEqual(["warning", "error", "information", "error"])
    expect(kept.counts).toEqual({ error: 2, warning: 1, information: 1 })
  })

  it("is errors before warnings before others, and everything is counted", () => {
    const kept = new Kept<string>((s) => s.length)
    add(kept, "information", 10)
    add(kept, "warning", MAX_FINDINGS)
    add(kept, "error", 5)
    add(kept, "information", 1)
    const items = kept.items()
    expect(items.length).toBe(MAX_FINDINGS)
    expect(items.filter((s) => s === "error").length).toBe(5)
    expect(items.includes("information")).toBe(false)
    expect(kept.counts).toEqual({ error: 5, warning: MAX_FINDINGS, information: 11 })
  })

  it("is not longer than allowed", () => {
    const kept = new Kept<string>((s) => s.length)
    const text = "x".repeat(1_000_000)
    add(kept, "warning", 10, text)
    add(kept, "error", 100, text)
    expect(kept.items().length).toBe(MAX_LENGTH / 1_000_000)
    expect(kept.counts).toEqual({ error: 100, warning: 10, information: 0 })
  })
})

describe("places", () => {
  const placesOf = (xml: string) => {
    const tree = treeOfDocument(parseDocument(xml))
    return { places: new Places(tree, new Map([["urn:a", "a"]])), last: tree.size - 1 }
  }

  it("are written out with our prefixes", () => {
    const { places, last } = placesOf('<x:r xmlns:x="urn:a"><b/><b><c xmlns="urn:other" d="1"/></b></x:r>')
    expect(places.location(0)).toBe("/")
    expect(places.location(last)).toBe("/a:r[1]/b[2]/Q{urn:other}c[1]/@d")
    expect(places.lastStep(last)).toBe("/…/@d")
  })

  it("stay different when they are shortened", () => {
    const { places } = placesOf(`<r><b xmlns="${LONG}1"/><b xmlns="${LONG}2"/><${"n".repeat(500)}1/><${"n".repeat(500)}2/></r>`)
    const names = [2, 3, 4, 5].map((row) => places.name(row))
    expect(new Set(names).size).toBe(4)
    for (const name of names) expect(name.length).toBeLessThan(320)
  })

  it("stay different from names that look as if they were shortened", () => {
    const start = `urn:${"x".repeat(295)}`
    const { places } = placesOf(`<r>${[`${start}…`, `${start}😀bar`, `${start}😀baz`, `${start}…2`, "urn:…", "urn:……"].map((ns) => `<b xmlns="${ns}"/>`).join("")}</r>`)
    expect(new Set([2, 3, 4, 5, 6, 7].map((row) => places.name(row))).size).toBe(6)
  })

  it("leave out the outer elements if they are very deep", () => {
    const { places, last } = placesOf(`<r>${`<${"n".repeat(200)}>`.repeat(200)}<b/>${`</${"n".repeat(200)}>`.repeat(200)}</r>`)
    expect(places.location(last)).toMatch(/^\/…\/n{200}\[1\]\/.*\/b\[1\]$/)
    expect(places.location(last).length).toBeLessThan(4500)
  })
})

describe("a report", () => {
  const rules = (asserts: string) =>
    createValidator({
      customRuleSets: [
        customRuleSet({
          id: "own",
          syntax: "ubl-invoice",
          schematron: { "own.sch": `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><ns prefix="x" uri="urn:x"/><pattern>${asserts}</pattern></schema>` },
        }),
      ],
    })
  const inside = (xml: string) => ubl.replace(/<\/(\w+:)?Invoice>\s*$/, (end) => xml + end)

  it("says how many findings it leaves out, and still knows about the last error", async () => {
    const validator = rules('<rule context="x:w"><assert id="W" flag="warning" test="false()">w</assert></rule><rule context="x:e"><assert id="E" flag="fatal" test="false()">e</assert></rule>')
    const report = await validator.validate(inside(`<a xmlns="urn:x">${"<w/>".repeat(100_005)}<e/></a>`), { ruleSet: "own" })
    expect(report).toMatchObject({ valid: false, complete: true, counts: { error: 1, warning: 100_005 }, omittedFindings: 6 })
    expect(report.findings.length).toBe(100_000)
    expect(report.findings.at(-1)).toMatchObject({ ruleId: "E", location: "/Q{urn:oasis:names:specification:ubl:schema:xsd:Invoice-2}Invoice[1]/x:a[1]/x:e[1]" })
    expect(report.steps).toMatchObject([{ status: "failed" }])
  })

  it("is valid with any number of warnings", async () => {
    const validator = rules('<rule context="x:w"><assert id="W" flag="warning" test="false()">w</assert></rule>')
    const report = await validator.validate(inside(`<a xmlns="urn:x">${"<w/>".repeat(100_005)}</a>`), { ruleSet: "own" })
    expect(report).toMatchObject({ valid: true, complete: true, omittedFindings: 5 })
  })

  it("says how many rules could not be evaluated", async () => {
    const validator = rules(`<rule context="x:w"><assert id="W" flag="warning" test="matches('a{', 'a{')">w</assert></rule>`)
    const report = await validator.validate(inside(`<a xmlns="urn:x">${"<w/>".repeat(10_005)}</a>`), { ruleSet: "own" })
    expect(report).toMatchObject({ valid: false, complete: false, omittedProblems: 5 })
    expect(report.problems.length).toBe(10_000)
  })

  it("counts problems of the selection among them", async () => {
    const own = (id: string, match: string, test: string) =>
      customRuleSet({
        id,
        syntax: "ubl-invoice",
        match: { xpath: match },
        schematron: { "own.sch": `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><ns prefix="x" uri="urn:x"/><pattern><rule context="x:w"><assert id="W" test="${test}">w</assert></rule></pattern></schema>` },
      })
    const validator = createValidator({ customRuleSets: [own("unclear", "matches('a{', 'a{')", "true()"), own("chosen", "true()", "matches('a{', 'a{')")] })
    const report = await validator.validate(inside(`<a xmlns="urn:x">${"<w/>".repeat(10_000)}</a>`).replace(/(<cbc:CustomizationID>)[^<]*/, "$1urn:own"))
    expect(report).toMatchObject({ valid: false, complete: false, ruleSet: { id: "chosen" }, omittedProblems: 1 })
    expect(report.problems.length).toBe(10_000)
    expect(report.problems[0]).toMatchObject({ step: "selection" })
  })

  it("shortens long values, visibly", async () => {
    const validator = rules('<rule context="x:w"><assert id="W" flag="warning" test="false()">it is <value-of select="."/>!</assert></rule>')
    const message = async (value: string) => (await validator.validate(inside(`<w xmlns="urn:x">${value}</w>`), { ruleSet: "own" })).findings[0]!.message
    expect(await message("y".repeat(1000))).toBe(`it is ${"y".repeat(1000)}!`)
    expect(await message("y".repeat(5000))).toBe(`it is ${"y".repeat(1000)}…!`)
  })

  it("never cuts the list of elements that a schema expects", async () => {
    // libxml2 lists up to 10. Whatever the schemas say about their order, no list is longer than that of the longest names.
    const dir = join(dirname(createRequire(import.meta.url).resolve("@beleglint/rules/manifest.json")), "data")
    const names = new Set<string>()
    for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".xsd"))) {
      const xsd = readFileSync(join(dir, f), "utf8")
      const namespace = /targetNamespace="([^"]*)"/.exec(xsd)?.[1] ?? ""
      for (const [, name] of xsd.matchAll(/<(?:\w+:)?element\b[^>]*?\sname="([^"]*)"/g)) names.add(`{${namespace}}${name}`)
    }
    expect(names.size).toBeGreaterThan(1000)
    const longest = [...names].sort((a, b) => b.length - a.length).slice(0, 10)
    expect(`Element '${longest[0]}': This element is not expected. Expected is one of ( ${longest.join(", ")}, ... ).`.length).toBeLessThan(MAX_LIST / 1.5)

    // Neither does a long name from the invoice.
    const about = async (name: string) => (await validate(ubl.replace("<cbc:DocumentCurrencyCode", `<${name}/>$&`))).findings[0]!.message
    const list = (message: string) => message.slice(message.indexOf("': This"))
    const short = await about("x")
    expect(list(short).length).toBeGreaterThan(900)
    for (const length of [900, 2500, 3100, 9000]) {
      const message = await about("x".repeat(length))
      expect(list(message)).toBe(list(short))
      expect(message.length).toBeLessThan(1010 + list(short).length)
    }

    const profile = (id: string) => cii.replace(/(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/, `$1${id}`)
    const profiles = ["urn:factur-x.eu:1p0:minimum", "urn:factur-x.eu:1p0:basicwl", "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic", "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended"]
    let most = 0
    for (const xml of [ubl, cii, ...profiles.map(profile)]) {
      // Something unexpected before and after each element.
      const places = [...xml.matchAll(/(?<=>)\s*(?=<\/?\w+:)/g)].map((m) => m.index).slice(1)
      for (const at of places) {
        const { findings } = await validate(`${xml.slice(0, at)}<unexpected/>${xml.slice(at)}`).catch(() => ({ findings: [] }))
        for (const { message } of findings.filter((f) => f.message.includes("Expected is"))) {
          expect(message).toMatch(/ \)\.$/)
          most = Math.max(most, message.length)
        }
      }
    }
    expect(most).toBeGreaterThan(1200)
  })

  it("accepts a CDATA section without text between elements, and reports one with text once", async () => {
    for (const [xml, tag] of [[ubl, "cbc:DocumentCurrencyCode"], [cii, "ram:InvoiceCurrencyCode"]] as const) {
      const errors = async (s: string) => (await validate(xml.replace(`<${tag}`, () => `${s}<${tag}`))).findings.filter((f) => f.severity === "error").length
      for (const s of ["<![CDATA[]]>", "<![CDATA[ ]]>", "<![CDATA[\n]]>"]) expect(await errors(s), s).toBe(0)
      for (const s of ["x<![CDATA[]]>", "<![CDATA[ ]]>x", "x<![CDATA[y]]>z"]) expect(await errors(s), s).toBe(1)
    }
  })

  it("has neither field if nothing is left out", async () => {
    const report = await validate(inside("<x/>"))
    expect(report.findings.length).toBe(1)
    expect(Object.keys(report)).not.toContain("omittedFindings")
    expect(Object.keys(report)).not.toContain("omittedProblems")
  })

  it("counts all schema errors", async () => {
    const report = await validate(ubl.replace(/<cac:InvoiceLine>[^]*<\/cac:InvoiceLine>/, "<cac:InvoiceLine/>".repeat(100_005)))
    expect(report.findings.length).toBe(100_000)
    expect(report.omittedFindings).toBe(report.counts.error - 100_000)
    expect(report.omittedFindings).toBeGreaterThanOrEqual(5)
  })

  it("shortens a long specification identifier, also in the error", async () => {
    const xml = ubl.replace(/(<cbc:CustomizationID[^>]*>)[^<]*/, `$1${"i".repeat(5_000_000)}`)
    const error = (await validate(xml).catch((e: unknown) => e)) as Error & { specificationId: string }
    expect(error.name).toContain("NoMatchingRuleSet")
    expect(error.specificationId).toBe(`${"i".repeat(1000)}…`)
    expect(error.message.length).toBeLessThan(1500)
  })
})

describe("the limit of tags", () => {
  const files = async () => [ubl, cii, await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(cii) }])]

  it("also applies to readInvoice, which can raise it", async () => {
    for (const file of await files()) {
      await expect(readInvoice(file, { maxTags: 10 })).rejects.toThrow(/the invoice is too large.*more than 10 tags and attributes.*maxTags/)
      await expect(readInvoice(file, { maxTags: 10 })).rejects.toBeInstanceOf(InputError)
      expect((await readInvoice(file, { maxTags: 1e6 })).invoice.number).toBeDefined()
    }
    const many = ubl.replace(/<\/(\w+:)?Invoice>\s*$/, (end) => `<x>${"<a/>".repeat(1_500_000)}</x>${end}`)
    await expect(readInvoice(many)).rejects.toThrow("more than 1,500,000 tags")
    expect((await readInvoice(many, { maxTags: 2_000_000 })).unmapped).toEqual([])
    for (const maxTags of [0, 1.5, NaN, "5"] as number[]) await expect(readInvoice(ubl, { maxTags })).rejects.toThrow(TypeError)
    expect(await Effect.runPromise(Effect.flip(Beleglint.readInvoice(ubl, { maxTags: 10 })))).toMatchObject({ message: expect.stringContaining("more than 10 tags") })
  })

  it("does not apply to what createInvoice has written", async () => {
    let maxTags
    const { report } = await createInvoice(minimal, { syntax: "ubl" })
    await createInvoice(minimal, { syntax: "ubl", validator: { validate: async (_, options) => ((maxTags = options?.maxTags), report!) } })
    expect(maxTags).toBe(Infinity)
  })
})

describe("readInvoice", () => {
  it("leaves out nothing, only says less exactly where it was", async () => {
    const depth = 100
    const xml = ubl.replace(/<\/(\w+:)?Invoice>\s*$/, (end) => `${`<${"n".repeat(200)}>`.repeat(depth)}${"<b>1</b>".repeat(20_000)}${`</${"n".repeat(200)}>`.repeat(depth)}${end}`)
    const { unmapped } = await readInvoice(xml)
    expect(unmapped.filter((u) => u.location.includes("b[")).length).toBe(20_000)
    expect(unmapped[0]!.location).toMatch(/^\/…\/ubl:n{200}\[1\]\//)
    expect(unmapped.at(-1)!.location).toBe("/…/ubl:b[20000]")
  })
})

describe("JSON in pieces", () => {
  it("is what JSON.stringify writes", () => {
    const values = [1, null, "a\n\"", [], {}, [[]], { a: undefined }, [undefined, 1], { a: [], b: {}, c: [1, { d: "x", e: undefined, f: [2] }], "g\"": true }]
    for (const value of [...values, values, "a😀\n\"".repeat(500_001), { a: `x${"😀".repeat(1_000_001)}` }]) expect([...jsonOf(value)].join("")).toBe(JSON.stringify(value, null, 2))
  })

  it("comes in pieces of a useful size", () => {
    const pieces = Array.from({ length: 3000 }, () => "x".repeat(1000))
    expect([...chunks(pieces)].map((c) => c.length)).toEqual([1_000_000, 1_000_000, 1_000_000])
    expect([...chunks([])]).toEqual([])
  })
})
