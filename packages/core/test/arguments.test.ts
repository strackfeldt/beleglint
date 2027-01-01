// Mistakes in the code that calls beleglint: a TypeError, never a bad invoice, and never ignored.
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { Cause, Effect, Exit, Layer } from "effect"
import { describe, expect, it } from "vitest"
import * as Beleglint from "../src/effect.ts"
import { calculateTotals, createInvoice, InvoiceInputError } from "../src/create.ts"
import { createValidator, customRuleSet, InputError, rulesFromMemory, rulesFromUrl, validate } from "../src/index.ts"
import { extractInvoiceFromPdf, listAttachments } from "../src/pdf/extract.ts"
import { createDraftPdf, createInvoicePdf, embedInvoice, PdfInputError } from "../src/pdf.ts"
import { loadPeppolRules, peppolRules, readPeppolRules } from "../src/peppol.ts"
import { readInvoice } from "../src/read.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const ubl = fixture("en16931.ubl.xml")
const cii = fixture("xrechnung.cii.xml")
const invoice = JSON.parse(JSON.stringify((await readInvoice(cii)).invoice)) as never
const { pdf } = await createInvoicePdf(cii, { language: "de" })

/** Whatever it is called with, as from JavaScript. */
const loose = (f: unknown) => f as (...args: unknown[]) => unknown
const errorOf = async (f: () => unknown): Promise<unknown> => {
  try {
    await f()
  } catch (e) {
    return e
  }
  return undefined
}
const messageOf = async (f: () => unknown) => {
  const error = await errorOf(f)
  expect(error).toBeInstanceOf(TypeError)
  // Not one of the runtime about our code.
  expect((error as Error).message).not.toMatch(/is not a function|Cannot read|undefined \(/)
  return (error as Error).message
}

const NOT_AN_INVOICE: ReadonlyArray<readonly [unknown, string]> = [
  [undefined, "undefined."],
  [null, "null."],
  [{}, "an object."],
  [5, "5."],
  [[60, 97, 47, 62], "an array."],
  [new Blob([ubl]), "a Blob. Pass the result of its arrayBuffer(), awaited."],
  [new Response("<a/>"), "a Response. Pass the result of its arrayBuffer(), awaited."],
  [Promise.resolve(ubl), "a Promise. Await it first."],
  [new DataView(new ArrayBuffer(4)), "a DataView."],
  [new Uint16Array(4), "a Uint16Array."],
]

describe("the invoice", () => {
  const functions: Readonly<Record<string, (input: unknown) => unknown>> = {
    validate: loose(validate),
    readInvoice: loose(readInvoice),
    embedInvoice: (input) => loose(embedInvoice)(new Uint8Array(4), input),
    createInvoicePdf: (input) => loose(createInvoicePdf)(input, { language: "de" }),
    createDraftPdf: (input) => loose(createDraftPdf)(input, { language: "de" }),
  }
  it.each(Object.entries(functions))("must be text or bytes for %s", async (name, f) => {
    for (const [input, end] of NOT_AN_INVOICE) expect(await messageOf(() => f(input))).toBe(`${name} needs the invoice as a string, Uint8Array or ArrayBuffer, not ${end}`)
  })

  it("can be what an empty or broken file has", async () => {
    for (const input of ["", new Uint8Array(), new ArrayBuffer(0), "<a>"]) expect(await errorOf(() => validate(input))).toBeInstanceOf(InputError)
  })

  it("can be bytes of any kind, also from a frame or a test runner", async () => {
    const elsewhere = runInNewContext("[new Uint8Array(given), new Uint8Array(given).buffer]", { given: [...ubl] }) as [Uint8Array, ArrayBuffer]
    expect(elsewhere[0] instanceof Uint8Array).toBe(false)
    for (const input of [ubl, new Uint8Array(ubl), new Uint8Array(ubl).buffer, ubl.toString(), ...elsewhere]) {
      expect((await validate(input)).valid).toBe(true)
      expect((await readInvoice(input)).document.syntax).toBe("ubl-invoice")
    }
  })

  it("is a defect in the Effect API", async () => {
    const live = Beleglint.Validator.layer().pipe(Layer.provide(Beleglint.RuleFiles.layer(Beleglint.RuleFiles.fromPackage())))
    const calls = [
      Effect.flatMap(Beleglint.Validator.Service, (v) => v.validate(undefined as never)),
      Effect.flatMap(Beleglint.Validator.Service, (v) => v.validate(ubl, { rulset: "xx" } as never)),
      Beleglint.readInvoice(undefined as never),
      Beleglint.createInvoice(invoice, { syntax: "cii", validate: false } as never),
    ]
    for (const call of calls) {
      const exit = await Effect.runPromiseExit(Effect.provide(call as Effect.Effect<unknown, unknown, Beleglint.Validator.Service>, live))
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause) && Cause.squash(exit.cause)).toBeInstanceOf(TypeError)
    }
    const wrong = Beleglint.Validator.layer({ cacheCapacity: 0 }).pipe(Layer.provide(Beleglint.RuleFiles.layer(Beleglint.RuleFiles.fromPackage())))
    const exit = await Effect.runPromiseExit(Effect.provide(Beleglint.Validator.Service, wrong))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(TypeError)
  })
})

describe("options", () => {
  const validator = createValidator()
  const functions: Readonly<Record<string, { readonly call: (options: unknown) => unknown; readonly good: object; readonly wrong: Readonly<Record<string, unknown>> }>> = {
    validate: { call: (o) => loose(validate)(ubl, o), good: {}, wrong: { rulset: "xx", ruleSet: "", schematronAfterXsdErrors: "false", date: "", maxTags: 0 } },
    readInvoice: { call: (o) => loose(readInvoice)(ubl, o), good: {}, wrong: { maxTag: 5, maxTags: "5" } },
    createValidator: { call: loose(createValidator), good: {}, wrong: { customRulesets: [], customRuleSets: {}, rules: "/rules", cacheCapacity: 0 } },
    createInvoice: { call: (o) => loose(createInvoice)(invoice, o), good: { syntax: "cii", validate: false }, wrong: { profil: "peppol", validate: "false", validator: {}, syntax: "xml", profile: "x" } },
    calculateTotals: { call: (o) => loose(calculateTotals)(invoice, o), good: {}, wrong: { profil: "peppol", profile: "x", syntax: "xml" } },
    embedInvoice: { call: (o) => loose(embedInvoice)(pdf, cii, o), good: {}, wrong: { allowNonconformant: true, allowNonConformant: 1, date: new Date("x"), outputProfile: new Uint8Array(4) } },
    createInvoicePdf: { call: (o) => loose(createInvoicePdf)(cii, o), good: { language: "de" }, wrong: { langauge: "de", language: "fr", date: "2026-12-31", fonts: "Arial", design: "letter" } },
    createDraftPdf: { call: (o) => loose(createDraftPdf)(cii, o), good: { language: "de" }, wrong: { desing: {}, fonts: [] } },
    rulesFromUrl: { call: (o) => loose(rulesFromUrl)("https://example.com", o), good: {}, wrong: { fetsh: fetch, fetch: "x" } },
    loadPeppolRules: { call: loose(loadPeppolRules), good: { fetch: () => Promise.reject(new Error("offline")) }, wrong: { timeout: 5, fetch: "x", signal: new EventTarget() } },
  }

  it.each(Object.entries(functions))("of %s must be known and right", async (name, { call, good, wrong }) => {
    expect(await errorOf(() => call({ ...good, notThere: undefined }))).not.toBeInstanceOf(TypeError)
    for (const [key, value] of Object.entries(wrong)) expect(await messageOf(() => call({ ...good, [key]: value })), key).toMatch(new RegExp(key === "syntax" || key === "profile" || key === "design" || key === "language" ? key : `^(${name} has no option ${key}\\. There (is|are) |The option ${key} must be |outputProfile must be )`))
    for (const options of [null, "x", [], true, new Map([["ruleSet", "x"]]), Promise.resolve({ ruleSet: "x" })]) expect(await messageOf(() => call(options))).toMatch(new RegExp(`^The options of ${name} must be an object, not `))
  })

  it("say what was meant", async () => {
    expect(await messageOf(() => loose(validate)(ubl, { rulset: "xx" }))).toBe("validate has no option rulset. There are ruleSet, date, schematronAfterXsdErrors, maxTags.")
    expect(await messageOf(() => loose(validate)(ubl, { ruleSet: "" }))).toBe('The option ruleSet must be a string that is not empty, not "".')
    expect(await messageOf(() => Promise.all([ubl].map(loose(validate))))).toBe("The options of validate must be an object, not 0. In a map, write (x) => validate(x).")
    expect(await messageOf(() => loose(createValidator)({ customRuleSets: Promise.resolve([]) }))).toBe("The option customRuleSets must be an array of rule sets, such as customRuleSet returns, not a Promise. Await it first.")
    expect(await messageOf(() => loose(createValidator)({ customRuleSets: [Promise.resolve()] }))).toBe("The option customRuleSets must be an array of rule sets, such as customRuleSet returns, but it has a Promise. Await it first.")
  })

  it("are no less strict for what only looks right", async () => {
    for (const profile of [["xrechnung"], 5]) expect(await messageOf(() => loose(calculateTotals)(invoice, { profile }))).toMatch(/^The option profile must be a string, not /)
    expect(await messageOf(() => loose(embedInvoice)(pdf, cii, { outputProfile: "" }))).toBe('The option outputProfile must be a Uint8Array, not "".')
  })

  it("may be inherited, and are as strict then", async () => {
    const own = (chosen: string) =>
      new (class {
        get ruleSet() {
          return chosen
        }
      })()
    expect(await messageOf(() => loose(validate)(ubl, own("")))).toBe('The option ruleSet must be a string that is not empty, not "".')
    expect((await loose(validate)(ubl, own("en16931-ubl-invoice")) as { ruleSet: { selection: string } }).ruleSet.selection).toBe("manual")
    expect(await messageOf(() => loose(validate)(ubl, Object.create({ rulset: "xx" })))).toMatch(/^validate has no option rulset\./)
  })

  it("must have whole rule sets", async () => {
    const own = customRuleSet({ id: "own", syntax: "ubl-invoice", schematron: { "own.sch": "<schema/>" } })
    expect(loose(createValidator)({ customRuleSets: [{ ...own, ruleSet: { ...own.ruleSet, validUntil: undefined } }] })).toBeTruthy()
    const { steps: _, ...withoutSteps } = own.ruleSet
    for (const wrong of [{ ruleSet: {}, files: {} }, { ...own, ruleSet: withoutSteps }, { ruleSet: own.ruleSet }, { ...own, files: { "own.sch": 5 } }, { ...own, files: Object.create({ "own.sch": 5 }) }, { ...own, ruleSet: { ...own.ruleSet, severityOverrides: Object.create({ X: "fatal" }) } }, { ...own, ruleSet: { ...own.ruleSet, steps: Array(1) } }])
      expect(await messageOf(() => loose(createValidator)({ customRuleSets: [own, wrong] }))).toBe("The option customRuleSets must be an array of rule sets, such as customRuleSet returns, but it has an object.")
    expect(await messageOf(() => loose(createValidator)({ customRuleSets: Array(1) }))).toMatch(/but it has undefined\.$/)
  })

  it("may be null where there is no value", async () => {
    expect((await loose(validate)(ubl, { ruleSet: null, date: null }) as { valid: boolean }).valid).toBe(true)
    const nothing = loose(createValidator)({ rules: null, customRuleSets: null, cacheCapacity: null }) as typeof validator
    expect((await nothing.validate(ubl)).valid).toBe(true)
  })

  it("of createInvoice also fit calculateTotals, which works in a map", () => {
    const { due } = calculateTotals(invoice)
    expect(loose(calculateTotals)(invoice, { syntax: "cii", profile: "xrechnung", validate: false, validator })).toMatchObject({ due })
    expect([invoice, invoice].map(loose(calculateTotals))).toMatchObject([{ due }, { due }])
  })

  it("of the finished PDF also fit a draft", async () => {
    expect((await createDraftPdf(cii, { language: "de", date: new Date(0) } as never)).pdf.length).toBeGreaterThan(1000)
  })
})

describe("other arguments", () => {
  it("a PDF must be bytes", async () => {
    for (const pdf of [undefined, "invoice.pdf", new Blob()]) expect(await messageOf(() => loose(embedInvoice)(pdf, cii))).toMatch(/^embedInvoice needs the PDF as a Uint8Array or ArrayBuffer, not /)
    expect(await errorOf(() => embedInvoice(new Uint8Array(4), cii))).toBeInstanceOf(PdfInputError)
  })

  it("a PDF to look into must be bytes", async () => {
    for (const f of [extractInvoiceFromPdf, listAttachments])
      for (const wrong of [undefined, "invoice.pdf", Promise.resolve(pdf)]) expect(await messageOf(() => loose(f)(wrong))).toMatch(/needs the PDF as a Uint8Array, not /)
  })

  it("an invoice to create must be awaited, while wrong data is an InvoiceInputError", async () => {
    for (const f of [() => loose(createInvoice)(Promise.resolve(invoice), { syntax: "cii" }), () => loose(calculateTotals)(Promise.resolve(invoice))]) expect(await messageOf(f)).toMatch(/needs the invoice as an object, not a Promise\. Await it first\.$/)
    for (const data of [undefined, null, [], {}]) expect(await errorOf(() => loose(calculateTotals)(data))).toBeInstanceOf(InvoiceInputError)
  })

  it("rule files must be there", async () => {
    for (const url of [undefined, ["https://example.org"], 5]) expect(await messageOf(() => loose(rulesFromUrl)(url))).toMatch(/^rulesFromUrl needs the address as a string or URL, not /)
    expect(rulesFromUrl(new URL("https://example.org"))).toBeTruthy()
    for (const files of [undefined, new Map(), Object.create({ x: 4 }), { x: 4 }, { x: Promise.resolve("") }]) expect(await messageOf(() => loose(rulesFromMemory)({}, files))).toMatch(/^rulesFromMemory needs an object with the content of each rule file as text or a Uint8Array, not /)
    expect(await messageOf(() => loose(rulesFromMemory)(Promise.resolve({}), {}))).toMatch(/^rulesFromMemory needs the manifest as an object, not a Promise\. Await it first\.$/)
    const ownClass = new (class Own {
      ruleSets = []
    })()
    expect(await (loose(rulesFromMemory)(ownClass, {}) as { manifest: () => unknown }).manifest()).toBe(ownClass)
    for (const source of [undefined, Promise.resolve({}), { manifest: () => Promise.resolve({}) }]) expect(await messageOf(() => loose(Beleglint.RuleFiles.fromSource)(source))).toMatch(/^RuleFiles\.fromSource needs an object with the functions manifest and file, not /)
  })

  it("a rule set needs a name", async () => {
    for (const id of [undefined, "", 5]) expect(await messageOf(() => loose(createValidator().warmUp)(id))).toMatch(/^warmUp needs the ID of a rule set as a string, not /)
  })

  it("Peppol rules must be there", async () => {
    for (const files of [undefined, {}, 5, [{}], ["", undefined]]) expect(await messageOf(() => loose(peppolRules)(files))).toMatch(/^peppolRules needs the content of PEPPOL-EN16931-UBL\.sch as text or bytes, or an array of several, not /)
    for (const files of [Promise.resolve(""), [Promise.resolve("")]]) expect(await messageOf(() => loose(peppolRules)(files))).toMatch(/not a Promise\. Await it first\.$/)
    for (const path of [undefined, ""]) expect(await messageOf(() => loose(readPeppolRules)(path))).toMatch(/^readPeppolRules needs the path of a directory or file as a string, not /)
  })
})

describe("customRuleSet", () => {
  const good = { id: "a", syntax: "cii", schematron: { "a.sch": "<schema/>" } }
  const make = (more: object) => () => loose(customRuleSet)({ ...good, ...more })

  it("takes every documented field", () => {
    const all = { version: "1", title: "", match: { xpath: "true()", namespaces: { a: "urn:a" } }, severityOverrides: { "A-1": "warning" } }
    expect(make(all)()).toMatchObject({ ruleSet: { id: "a", version: "1", severityOverrides: { "A-1": "warning" } } })
    expect(make({ schematron: { "a.sch": Buffer.from("<schema/>") } })()).toBeTruthy()
  })

  it.each([
    [{ schematrons: {} }, "customRuleSet has no field schematrons. There are id, version, title, syntax, schematron, match, severityOverrides."],
    [{ id: "" }, 'The field id must be a string that is not empty, not "".'],
    [{ id: undefined }, "customRuleSet needs the field id: a string that is not empty."],
    [{ syntax: "ubl" }, 'The field syntax must be "ubl-invoice" or "ubl-creditnote" or "cii", not "ubl".'],
    [{ schematron: "<schema/>" }, 'The field schematron must be an object with the files as text, not "<schema/>".'],
    [{ schematron: { "a.sch": Promise.resolve("") } }, "The field schematron must be an object with the files as text, but it has a Promise. Await it first."],
    [{ match: "true()" }, 'The field match must be an object such as { xpath: "…" }, not "true()".'],
    [{ match: { xPath: "true()" } }, "customRuleSet has no field match.xPath. There are xpath, namespaces."],
    [{ match: {} }, "customRuleSet needs the field match.xpath: a string that is not empty."],
    [{ severityOverrides: new Map([["A-1", "error"]]) }, 'The field severityOverrides must be an object with "error", "warning" or "information" for each rule ID, not a Map.'],
    [{ severityOverrides: Object.create({ "A-1": "fatal" }) }, 'The field severityOverrides must be an object with "error", "warning" or "information" for each rule ID, not an object that inherits from another.'],
    [{ severityOverrides: { "A-1": "fatal" } }, 'The field severityOverrides must be an object with "error", "warning" or "information" for each rule ID, but it has "fatal".'],
  ])("refuses %o", async (more, message) => {
    expect(await messageOf(make(more))).toBe(message)
  })
})
