import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createCore } from "../src/core.ts"
import { parseXPath } from "../src/fast/parse.ts"
import { AstReader, AstWriter } from "../src/image/ast.ts"
import { namesNeeded } from "../src/image/without.ts"
import { imageFile, readImage } from "../src/image/image.ts"
import { createImages } from "../src/image/write.ts"
import { readManifest } from "../src/manifest.ts"
import type { Input, Report } from "../src/types.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const rules = new URL("../../rules/", import.meta.url)
const manifest = readManifest(JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")))!
const read = (path: string) => new Uint8Array(readFileSync(new URL(`data/${path}`, rules)))
const images = new Map([...createImages(manifest.ruleSets, read)].map(([path, image]) => [path, imageFile(image)]))

const core = (file = read, used: string[] = []) =>
  createCore({
    rules: {
      manifest: async () => manifest,
      file: async (path) => file(path),
      image: (path) => {
        used.push(path)
        return images.get(path)
      },
    },
  })
const fromSource = createCore({ rules: { manifest: async () => manifest, file: async (path) => read(path) } })
const withoutTimes = ({ durationMs: _, ...r }: Report) => ({ ...r, steps: r.steps.map(({ durationMs: _, ...s }) => s) })
const ubl = fixture("en16931.ubl.xml")
const cii = fixture("xrechnung.cii.xml")

describe("images of the rule files", () => {
  const elements = (xml: string) => [...xml.matchAll(/<([\w:]+)[^<>]*>[^<>]*<\/\1>/g)]
  const without = (xml: string, n: number) => elements(xml).filter((_, i) => i % 7 === n).reduceRight((s, m) => s.slice(0, m.index) + s.slice(m.index + m[0].length), xml)
  const inputs: Array<[string, Input]> = [ubl, cii].flatMap((xml, i) => [
    [`fixture ${i}`, xml] as [string, Input],
    ...[0, 3, 5].map((n): [string, Input] => [`fixture ${i} with gaps ${n}`, without(xml, n)]),
    // A value that is no number is a dynamic error in many rules.
    [`fixture ${i} with letters for numbers`, xml.replace(/>\d+\.\d+</g, ">x<")],
  ])
  const imaged = core()

  it.each(inputs)("give the same report as the files: %s", async (_, input) => {
    for (const { id, version } of manifest.ruleSets.filter((r) => (r.syntax === "cii") === String(input).includes("CrossIndustryInvoice"))) {
      const options = { ruleSet: `${id}@${version}`, schematronAfterXsdErrors: true }
      expect(withoutTimes(await imaged.validate(input, options))).toEqual(withoutTimes(await fromSource.validate(input, options)))
    }
  })

  it("are read once for all rule sets with the same step", async () => {
    const used: string[] = []
    const c = core(read, used)
    await c.validate(cii, { ruleSet: "xrechnung-cii" })
    await Promise.all([c.validate(cii, { ruleSet: "xrechnung-cvd-cii" }), c.validate(cii, { ruleSet: "xrechnung-extension-cii" }), c.validate(cii, { ruleSet: "en16931-cii" })])
    expect(used).toHaveLength(3)
  })

  it("are ignored for files that have changed", async () => {
    const broken = cii.replace(/<ram:BuyerReference>[^<]*<\/ram:BuyerReference>/, "")
    const messages = async (c: ReturnType<typeof core>) => (await c.validate(broken)).findings.map((f) => f.message).join("\n")
    expect(await messages(core())).toContain("[BR-DE-15]")
    const used: string[] = []
    const changed = core((path) => (path.endsWith(".sch") ? new TextEncoder().encode(new TextDecoder().decode(read(path)).replaceAll("[BR-DE-15]", "[changed]")) : read(path)), used)
    expect(await messages(changed)).toContain("[changed]")
    expect(used.length).toBeGreaterThan(0)
  })
})

it("the image of another file is not used, nor what is no image", async () => {
  const broken = ubl.replace(/<cbc:PayableAmount([^>]*)>[^<]*/, "<cbc:PayableAmount$1>1")
  const expected = withoutTimes(await fromSource.validate(broken))
  expect(expected.valid).toBe(false)
  const other = [...images].find(([path]) => path.includes("cii") && path.endsWith(".sch"))![1]
  for (const bytes of [other, ...["", "null", "{}", "[1", " ".repeat(12)].map((s) => new TextEncoder().encode(s))]) {
    const c = createCore({ rules: { manifest: async () => manifest, file: async (path) => read(path), image: (path) => (path.endsWith(".sch") ? bytes : images.get(path)) } })
    expect(withoutTimes(await c.validate(broken))).toEqual(expected)
  }
})

it("the image of a file is not used for another phase of it, nor for another list of files", async () => {
  const base = manifest.ruleSets.find((r) => r.id === "en16931-ubl-invoice")!
  const [xsd, sch] = [base.steps.find((s) => s.kind === "xsd")!, base.steps.find((s) => s.kind === "schematron")!]
  const withSteps = (steps: typeof base.steps, image: boolean) =>
    createCore({
      rules: { manifest: async () => manifest, file: async (path) => (path.endsWith("UBL-CommonExtensionComponents-2.1.xsd") ? new TextEncoder().encode("<broken") : read(path)), ...(image ? { image: (path: string) => images.get(path) } : {}) },
      customRuleSets: [{ ruleSet: { ...base, id: "mix", steps }, files: {} }],
    }).validate(ubl, { ruleSet: "mix" })
  await expect(withSteps([sch, { ...sch, phase: "missing" }], true)).rejects.toThrow(/phase "missing" not found/)
  // The fast check has no use for that file, but libxml2 cannot compile the schema without it.
  for (const image of [true, false]) await expect(withSteps([xsd], image)).rejects.toThrow(/CommonExtensionComponents/)
})

it("a damaged image is not used", () => {
  const [path, file] = [...images].find(([path]) => path.endsWith("XRechnung-UBL-validation.sch"))!
  const read = (bytes: Uint8Array) => readImage(bytes, "schematron", path)
  expect(read(file)).toBeDefined()
  expect(read(file.subarray(0, -1))).toBeUndefined()
  for (const at of [0, 5, 11, 12, 500, file.length >> 1, file.length - 1]) expect(read(file.with(at, file[at]! ^ 1)), `byte ${at}`).toBeUndefined()
  // Still JSON of the right shape, but without rules.
  const { patterns: _, ...rest } = read(file) as Extract<ReturnType<typeof read>, { kind: "schematron" }>
  const other = imageFile({ ...rest, patterns: [] })
  other.set(file.subarray(0, 12))
  expect(read(other)).toBeUndefined()
})

describe("syntax trees as text", () => {
  it.each([
    "a:b/@c",
    "not(a:b/c/@d)",
    "//a[1]/text()[normalize-space(.) != ''] | /*/x:*",
    "if (a) then 'é' else -1.50 * (2, 1e3)",
    "every $x in a/b satisfies $x = '1' and count(../ancestor::c) >= 2",
    "a ! f:g(string(.), \"it's\")",
  ])("%s survives", (source) => {
    const ast = parseXPath(source)!
    expect(ast).toBeDefined()
    const writer = new AstWriter()
    writer.write({ kind: "root" })
    const at = writer.write(ast)
    const plain = (a: unknown) => JSON.parse(JSON.stringify(a, (k, v) => (k === "text" ? undefined : v)))
    expect(plain(new AstReader(writer.code, writer.strings).read(at))).toEqual(plain(ast))
  })
})

describe("names a test needs", () => {
  const needs = (source: string, expected = true) => namesNeeded(parseXPath(source)!, expected).map((m) => (m.attribute ? "@" : "") + m.test.local)
  it.each([
    ["not(a/b/@c)", ["a", "b", "@c"]],
    ["count(a/b) <= 1", ["a", "b"]],
    ["not(a) or b", ["a"]],
    ["not(a) and not(b)", []],
    ["exists(a) or true()", ["a"]],
    ["exists(a)", []],
    ["every $x in a/b satisfies $x = 1", ["a", "b"]],
    // The predicate may fail before b is looked for.
    ["not(a[xs:decimal(c) = 1]/b)", ["a"]],
  ])("%s", (source, names) => {
    expect(needs(source)).toEqual(names)
  })
  it("is about the expected result", () => {
    expect(needs("a and b", false)).toEqual(["a"])
  })
})
