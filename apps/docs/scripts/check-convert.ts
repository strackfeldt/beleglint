// The viewer converts as strictly as `beleglint convert`: the same files, the same differences, and nothing
// to save if the result is not valid or a difference is not on the page.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { globSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { promisify } from "node:util"
import { build } from "esbuild"
import { validate } from "beleglint"
import { readInvoice, type Difference, type ReadResult } from "beleglint/read"
import { convertInvoice, type Converted, type Target } from "../src/components/viewer/convert.ts"
import type { checkErrorText as CheckErrorText, convertInSteps as ConvertInSteps, refusalText as RefusalText, Result } from "../src/components/viewer/convert-panel.tsx"
import { drawPdf } from "../src/components/viewer/pdf.ts"

const root = join(import.meta.dirname, "..")
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { renderToStaticMarkup } from "react-dom/server"
      import { checkErrorText, convertInSteps, refusalText, Result } from "./src/components/viewer/convert-panel"
      export { checkErrorText, convertInSteps, refusalText }
      export * from "./src/components/viewer/fields"
      export { text } from "./src/components/viewer/text"
      export const render = (props) => renderToStaticMarkup(<Result heading={(title) => <h3>{title}</h3>} name="x.xml" to="cii" {...props} />)`,
    loader: "tsx",
    resolveDir: root,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  define: { "import.meta.url": '"file:///x"' },
  logLevel: "error",
})
const module = { exports: {} as typeof import("../src/components/viewer/fields.ts") & Pick<typeof import("../src/components/viewer/text.ts"), "text"> & { checkErrorText: typeof CheckErrorText; convertInSteps: typeof ConvertInSteps; refusalText: typeof RefusalText; render: (props: Pick<Parameters<typeof Result>[0], "converted" | "report" | "locale" | "original"> & Partial<Pick<Parameters<typeof Result>[0], "pdf" | "to" | "isUnchanged">>) => string } }
new Function("module", "exports", "require", outputFiles[0]!.text)(module, module.exports, process.getBuiltinModule("module").createRequire(import.meta.url))
const { render, text, fieldOf, checkErrorText, refusalText, convertInSteps } = module.exports

const cli = join(root, "../../packages/core/src/cli.ts")
/** What the command says: its messages are JSON in standard error. */
const command = async (file: string, to: Target): Promise<{ readonly code: number; readonly xml: string; readonly said: string }> => {
  const args = ["--conditions=source", cli, "convert", "--to", to, "--json", file]
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, args, { maxBuffer: 2 ** 28 })
    return { code: 0, xml: stdout, said: stderr }
  } catch (e) {
    const { code, stdout, stderr } = e as { code: number; stdout: string; stderr: string }
    return { code, xml: stdout, said: stderr }
  }
}
const plain = (differences: ReadonlyArray<Difference>) => JSON.parse(JSON.stringify(differences, (_, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v))) as unknown

const names = process.argv.slice(2)
const files = names.length ? names : ["valid.xml", "broken.xml"].map((name) => join(root, "public/samples", name))
const outcomes = new Set<string>()
for (const file of files) {
  const bytes = readFileSync(file)
  const original = await readInvoice(bytes)
  for (const to of ["ubl", "cii"] as const) {
    const [converted, expected] = await Promise.all([convertInvoice(bytes, to), command(file, to)])
    const report = converted.xml === undefined ? undefined : await validate(converted.xml)
    const isAllowed = report !== undefined && report.valid && report.complete
    const name = `${basename(file)} to ${to}`
    assert.notEqual(expected.code, 2, `${name}: ${expected.said}`)
    const said = expected.said.trim() ? (JSON.parse(expected.said) as { differences?: unknown }) : {}
    assert.deepEqual(plain(converted.differences), said.differences ?? [], name)
    assert.equal(isAllowed && !converted.differences.length, expected.code === 0, name)
    if (expected.code === 0) assert.equal(converted.xml, expected.xml, name)
    for (const locale of ["en", "de"] as const) {
      const html = render({ converted, original, ...(report ? { report } : {}), locale })
      const t = text[locale].convert
      assert.equal(html.includes(t.save("CII")), isAllowed && !converted.differences.length, name)
      assert.equal(html.includes(t.saveDifferent), isAllowed && converted.differences.length > 0, name)
      assert.equal(html.split('<th scope="row">').length - 1, converted.differences.length, name)
      if (report) assert.ok(html.includes(text[locale].convert.checked("CII")), `${name}: the result of the check is not shown`)
      if (isAllowed) assert.ok(html.includes(t.keep("CII")), `${name}: does not say which file to keep`)
      assert.ok(!/undefined|\[object|NaN/.test(html), name)
    }
    outcomes.add(converted.xml === undefined ? "impossible" : !isAllowed ? "invalid" : converted.differences.length ? "different" : "same")
  }
}
console.log(`Convert: ${files.length} files like the command (${[...outcomes].join(", ")})`)

// Every field has a name.
const unnamed = new Set<string>()
const visit = (value: unknown, path: ReadonlyArray<string | number>) => {
  if (typeof path.at(-1) === "string") for (const locale of ["en", "de"] as const) if (fieldOf(path, locale).split(", ").at(-1) === path.at(-1)) unnamed.add(String(path.at(-1)))
  if (typeof value === "object" && value !== null && !(value instanceof Uint8Array)) for (const [key, item] of Object.entries(value)) visit(item, [...path, Array.isArray(value) ? Number(key) : key])
}
for (const file of globSync(join(root, "../../packages/conformance/{generated,targeted}/**/*.xml"))) {
  const { invoice, totals } = await readInvoice(readFileSync(file)).catch(() => ({ invoice: {}, totals: {} }))
  visit(invoice, ["invoice"])
  visit(totals, ["totals"])
}
assert.deepEqual([...unnamed], [])

// What only EXTENDED has a field for is a difference, not a reason to refuse.
{
  const { createInvoice } = await import("beleglint/create")
  const { invoice } = await readInvoice(readFileSync(join(root, "public/samples/valid.xml")))
  const lines = invoice.lines.map((l) => ({ ...l, orderReference: { number: "PO-1" }, deliveryNoteReference: { number: "LS-7", lineId: "3" } }))
  const { xml } = await createInvoice<"extended">({ ...invoice, orderReference: "PO-1", deliveryNoteReference: { number: "LS-7" }, lines } as never, { syntax: "cii", profile: "extended", validate: false })
  for (const to of ["ubl", "cii"] as const) {
    const converted = await convertInvoice(new TextEncoder().encode(xml), to)
    assert.ok(converted.xml !== undefined && (await validate(converted.xml)).valid)
    assert.equal(converted.differences.length, 1 + 2 * lines.length)
    for (const locale of ["en", "de"] as const) for (const { path } of converted.differences) assert.ok(!/Reference|lineId/.test(fieldOf(path, locale)), fieldOf(path, locale))
  }
}

// There and back, both ways: whatever converts without a difference still pays the same amount to the same
// account of the same payee, with the same files. The invoices are those that the tests of the package use.
const sources = [join(root, "public/samples/valid.xml"), ...globSync(join(root, "../../packages/conformance/{generated,targeted}/**/*.xml")), ...globSync(join(root, "../../packages/core/test/fixtures/*.xml"))]
const sampleXml = readFileSync(join(root, "public/samples/valid.xml"), "utf8")
const pdf = "%PDF-1.4 äöü"
const attached = (inside: string, id = "A1") => `<cac:AdditionalDocumentReference><cbc:ID>${id}</cbc:ID><cbc:DocumentDescription>Zeiten</cbc:DocumentDescription><cac:Attachment>${inside}</cac:Attachment></cac:AdditionalDocumentReference>`
const embedded = (name: string, type: string, content: string) => `<cbc:EmbeddedDocumentBinaryObject mimeCode="${type}" filename="${name}">${Buffer.from(content).toString("base64")}</cbc:EmbeddedDocumentBinaryObject>`
const change = (xml: string, ...changes: ReadonlyArray<readonly [string | RegExp, string]>) =>
  changes.reduce((text, [from, to]) => {
    const changed = text.replace(from, to)
    assert.notEqual(changed, text, `the sample no longer has ${from}`)
    return changed
  }, xml)
const withPayee = ["<cac:PaymentMeans>", '<cac:PayeeParty><cac:PartyIdentification><cbc:ID schemeID="0088">4012345000009</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Factoring AG</cbc:Name></cac:PartyName></cac:PayeeParty>$&'] as const
const withFile = ["<cac:AccountingSupplierParty>", `${attached(embedded("Zeiten.pdf", "application/pdf", pdf))}$&`] as const
const everything = change(sampleXml, withPayee, withFile)
/** What the files of the repository do not have, or only with something that cannot be converted. */
const variants: Readonly<Record<string, string>> = {
  "payee and attachment": everything,
  "several attachments": change(sampleXml, ["<cac:AccountingSupplierParty>", `${attached(embedded("a.csv", "text/csv", "a;b\n1;2\n"))}${attached("<cac:ExternalReference><cbc:URI>https://files.example/b</cbc:URI></cac:ExternalReference>", "A2")}$&`]),
  "account with bank, owner and reference": change(sampleXml, withPayee, [/(<cbc:PaymentMeansCode>58<\/cbc:PaymentMeansCode>)/, "$1<cbc:PaymentID>RF18 539</cbc:PaymentID>"], [/(<cbc:ID>DE02120300000000202051<\/cbc:ID>)/, "$1<cbc:Name>Factoring AG</cbc:Name><cac:FinancialInstitutionBranch><cbc:ID>BYLADEM1001</cbc:ID></cac:FinancialInstitutionBranch>"]),
  "prepaid": change(sampleXml, withFile, [/<cbc:PayableAmount currencyID="EUR">1297.00/, '<cbc:PrepaidAmount currencyID="EUR">297.00</cbc:PrepaidAmount><cbc:PayableAmount currencyID="EUR">1000.00']),
}
const both = await Promise.all(Object.entries(variants).map(async ([name, xml]) => [[name, Buffer.from(xml)] as const, [name, Buffer.from((await convertInvoice(Buffer.from(xml), "cii")).xml!)] as const]))
const documents: ReadonlyArray<readonly [name: string, bytes: Uint8Array]> = [...both.flat(), ...[...sources, ...names].map((file) => [basename(file), readFileSync(file)] as const)]
const survived = { trips: 0, ubl: 0, cii: 0, payee: 0, account: 0, attachment: 0, file: 0 }
const essence = ({ invoice, totals }: ReadResult) => ({
  totals: [totals.lineTotal, totals.net, totals.vat, totals.gross, totals.prepaid, totals.due].map((n) => (n === undefined || Number(n) === 0 ? "0" : n.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""))),
  currency: invoice.currency,
  typeCode: invoice.typeCode,
  dueDate: invoice.dueDate,
  payee: invoice.payee,
  // CII cannot say whose creditor identifier it is; compareInvoices reports it if that matters.
  payment: { ...invoice.payment, creditorIdOwner: undefined },
  attachments: invoice.attachments,
})
for (const [name, bytes] of documents) {
  const first = await readInvoice(bytes).catch(() => undefined)
  if (!first) continue
  const from: Target = first.document.syntax === "cii" ? "cii" : "ubl"
  const there = await convertInvoice(bytes, from === "cii" ? "ubl" : "cii")
  if (name in variants) assert.deepEqual(there.differences, [], name)
  if (there.xml === undefined || there.differences.length) continue
  const back = await convertInvoice(new TextEncoder().encode(there.xml), from)
  assert.ok(back.xml !== undefined, `${name}: there, but not back`)
  assert.deepEqual(back.differences, [], `${name}: changed on the way back`)
  const last = await readInvoice(back.xml)
  assert.equal(last.document.syntax === "cii" ? "cii" : "ubl", from)
  assert.deepEqual(essence(last), essence(first), name)
  survived.trips++
  survived[from]++
  const { payee, payment, attachments } = first.invoice
  if (payee) survived.payee++
  if (payment && ("iban" in payment || "accountId" in payment)) survived.account++
  if (attachments) survived.attachment++
  if (attachments?.some((a) => a.content)) survived.file++
}
console.log(`There and back: ${JSON.stringify(survived)}`)
for (const [what, count] of Object.entries(survived)) assert.ok(count >= 3, `too few invoices with ${what} to show anything`)
// The same without comparing two readings: every version is valid and says what was put in.
{
  const there = await convertInvoice(Buffer.from(everything), "cii")
  const back = await convertInvoice(Buffer.from(there.xml!), "ubl")
  for (const xml of [there.xml!, back.xml!]) {
    const checked = await validate(xml)
    assert.ok(checked.valid && checked.complete)
    const { invoice, totals } = await readInvoice(xml)
    assert.equal(invoice.payee?.name, "Factoring AG")
    assert.equal(totals.due, "1297.00")
    assert.ok(invoice.payment?.method === "transfer" && invoice.payment.iban === "DE02120300000000202051")
    assert.equal(Buffer.from(invoice.attachments![0]!.content!).toString(), pdf)
  }
}

// A file that contradicts itself: the new one would look certain. That is said first, and saving needs a second step.
{
  const sample = sampleXml
  const payee = (name: string) => `<cac:PayeeParty><cac:PartyName><cbc:Name>${name}</cbc:Name></cac:PartyName></cac:PayeeParty>`
  const cases = {
    payee: sample.replace("<cac:PaymentMeans>", `${payee("Alpha")}${payee("Beta")}$&`),
    kind: sample.replace(/(<cbc:InvoiceTypeCode>)380/, "$1381"),
    amount: sample.replace(/<cbc:PayableAmount.*?<\/cbc:PayableAmount>/, '$&<cbc:PayableAmount currencyID="EUR">5.00</cbc:PayableAmount>'),
    account: sample.replace(/<cac:PayeeFinancialAccount>.*?<\/cac:PayeeFinancialAccount>/s, (a) => a + a.replace(/DE\d+/, "DE75512108001245126199")),
    due: sample.replace(/<cbc:DueDate>.*?<\/cbc:DueDate>/, "$&<cbc:DueDate>2027-01-15</cbc:DueDate>"),
  }
  for (const [topic, xml] of Object.entries(cases)) {
    assert.notEqual(xml, sample)
    const original = await readInvoice(xml)
    const converted = await convertInvoice(Buffer.from(xml), "cii")
    assert.ok(converted.differences.length, `${topic}: converted silently`)
    if (converted.xml === undefined) continue
    const report = await validate(converted.xml)
    for (const locale of ["en", "de"] as const) {
      const html = render({ converted, original, report, locale })
      const t = text[locale]
      const warning = html.indexOf(t.conflict[topic as "payee"])
      assert.ok(warning > 0 && warning < html.indexOf("<table"), `${topic}: not said before the differences`)
      if (report.valid) assert.match(html, /<button[^>]* disabled=""/, topic)
    }
  }
  // The original is clear, but the new file says something else about the payment.
  const changes = {
    amount: change(sample, [/(<cbc:PayableAmount[^>]*>)1297.00/, "$1-1297.00"]),
    kind: change(sample, [/<cbc:DueDate>.*?<\/cbc:DueDate>/, ""], [/<cbc:InvoiceTypeCode>.*?<\/cbc:InvoiceTypeCode>/, ""], [/Invoice-2/g, "CreditNote-2"], [/(<\/?)Invoice\b/g, "$1CreditNote"], [/InvoiceLine/g, "CreditNoteLine"], [/InvoicedQuantity/g, "CreditedQuantity"]),
    payee: change(sample, ["<cac:PaymentMeans>", "<cac:PayeeParty><cac:PartyLegalEntity><cbc:RegistrationName>Alpha</cbc:RegistrationName></cac:PartyLegalEntity></cac:PayeeParty>$&"]),
    due: change(sample, [/<cbc:DueDate>.*?<\/cbc:DueDate>/, ""], [/<cac:PaymentTerms>.*?<\/cac:PaymentTerms>|(?=<cac:TaxTotal>)/s, "<cac:PaymentTerms><cbc:Note>Bald</cbc:Note><cbc:PaymentDueDate>2026-12-31</cbc:PaymentDueDate></cac:PaymentTerms>"]),
    "due in a wrong form": change(sample, [/<cbc:DueDate>.*?<\/cbc:DueDate>/, "<cbc:DueDate>31.12.2026</cbc:DueDate>"], [/<cac:PaymentTerms>.*?<\/cac:PaymentTerms>|(?=<cac:TaxTotal>)/s, "<cac:PaymentTerms><cbc:Note>Bald</cbc:Note></cac:PaymentTerms>"]),
  }
  for (const [name, xml] of Object.entries(changes)) {
    const topic = name.split(" ")[0]!
    const original = await readInvoice(xml)
    const converted = await convertInvoice(Buffer.from(xml), "cii")
    assert.ok(converted.xml !== undefined, topic)
    assert.deepEqual(converted.changed, [topic])
    const report = await validate(converted.xml)
    assert.ok(report.valid, topic)
    for (const locale of ["en", "de"] as const) {
      const html = render({ converted, original, report, locale })
      const warning = html.indexOf(text[locale].convert.changed[topic as "payee"])
      assert.ok(warning > 0 && warning < html.indexOf("<table"), `${topic}: not said before the differences`)
      assert.ok(!html.includes(text[locale].convert.contradictory), topic)
      assert.match(html, /<button[^>]* disabled=""/, topic)
    }
  }
  // An amount in the terms is no due date, so nothing about the payment changes.
  const terms = change(sample, [/<cbc:DueDate>.*?<\/cbc:DueDate>/, ""], [/<cac:PaymentTerms>.*?<\/cac:PaymentTerms>|(?=<cac:TaxTotal>)/s, '<cac:PaymentTerms><cbc:Note>Bald</cbc:Note><cbc:Amount currencyID="EUR">1297.00</cbc:Amount></cac:PaymentTerms>'])
  const quiet = await convertInvoice(Buffer.from(terms), "cii")
  assert.ok(quiet.xml !== undefined && quiet.differences.length === 1)
  assert.deepEqual(quiet.changed, [])
  // Two amounts that differ only in the currency
  const currencies = change(sample, [/<cbc:PayableAmount.*?<\/cbc:PayableAmount>/, '$&<cbc:PayableAmount currencyID="USD">1297.00</cbc:PayableAmount>'])
  assert.match(render({ converted: await convertInvoice(Buffer.from(currencies), "cii"), original: await readInvoice(currencies), locale: "en" }), /1297\.00 \(currencyID USD\)/)
  // Only listed: a bank that is not in the expected form.
  const typo = change(sample, [/(<cbc:ID>DE02120300000000202051<\/cbc:ID>)/, "$1<cac:FinancialInstitutionBranch><cbc:ID>[BIC]</cbc:ID></cac:FinancialInstitutionBranch>"])
  const listed = await convertInvoice(Buffer.from(typo), "cii")
  const page = render({ converted: listed, original: await readInvoice(typo), report: await validate(listed.xml!), locale: "en" })
  assert.ok(page.includes("[BIC]") && page.includes(text.en.convert.saveDifferent) && !page.includes("checkbox"))
  const original = await readInvoice(sample)
  const converted = await convertInvoice(Buffer.from(sample), "cii")
  const html = render({ converted, original, report: await validate(converted.xml!), locale: "en" })
  assert.ok(!html.includes("disabled") && !html.includes("checkbox"))
}
console.log("Contradictions: ok")

// What no sample has.
const original = await readInvoice(readFileSync(join(root, "public/samples/valid.xml")))
const report = await validate((await convertInvoice(readFileSync(join(root, "public/samples/valid.xml")), "cii")).xml!)
const many: Converted = { xml: "<x/>", changed: [], differences: Array.from({ length: 1001 }, (_, i) => ({ path: ["invoice", "notes", i], before: "<img src=x>" })) }
const html = render({ converted: many, original, report, locale: "en" })
assert.ok(html.includes(text.en.convert.showAll(1001)) && !html.includes(text.en.convert.saveDifferent) && !html.includes("<img"))
const one: Converted = { xml: "<x/>", changed: [], differences: many.differences.slice(0, 1) }
assert.ok(render({ converted: one, original, report, locale: "en" }).includes(text.en.convert.saveDifferent))
assert.ok(!render({ converted: one, original, report: { ...report, valid: false }, locale: "en" }).includes("<button"))
assert.ok(!render({ converted: one, original, report: { ...report, complete: false }, locale: "en" }).includes("<button"))
assert.ok(!render({ converted: one, original, locale: "en" }).includes("<button"))
assert.equal(fieldOf(["invoice", "lines", 1, "unitPrice"], "en"), "Line 2, Unit price")
assert.equal(fieldOf(["totals", "net"], "de"), "Gesamt ohne Umsatzsteuer")
assert.equal(fieldOf([], "en"), "Invoice")

// The PDF: the invoice inside is valid and says the same, and an invoice with errors never becomes one.
{
  const unchanged: Converted = { xml: "", changed: [], differences: [] }
  const invoice = await convertInvoice(Buffer.from(everything), "cii")
  assert.ok(invoice.xml !== undefined && !invoice.differences.length)
  const cii = Buffer.from(invoice.xml)
  const original = await readInvoice(cii)
  const id = original.document.specificationId!
  for (const locale of ["en", "de"] as const) {
    const t = text[locale].convert
    const drawn = await drawPdf(cii, locale, id)
    assert.ok("pdf" in drawn)
    const checked = await validate(drawn.pdf)
    assert.ok(checked.valid && checked.complete)
    const inside = await readInvoice(drawn.pdf)
    assert.equal(inside.document.source, "pdf")
    assert.deepEqual([inside.invoice, inside.totals, inside.unmapped], [original.invoice, original.totals, original.unmapped])

    const report = await validate(cii)
    const page = render({ converted: unchanged, original, report, pdf: drawn.pdf, isUnchanged: true, to: "pdf", locale })
    assert.ok(page.includes(t.save(t.names.pdf)) && page.includes(t.pdf.attachments) && page.includes(t.pdf.pages))
    // Not without the PDF, with errors, or if it was not fully checked.
    for (const props of [{ report }, { report: { ...report, valid: false } }, { report: { ...report, complete: false, valid: false } }]) assert.ok(!render({ converted: unchanged, original, ...props, isUnchanged: true, to: "pdf", locale }).includes("<button"))
    assert.ok(render({ converted: unchanged, original, report: { ...report, valid: false }, isUnchanged: true, to: "pdf", locale }).includes(t.pdf.invalidText))
    // From UBL, what is lost is said before saving.
    const typo = change(sampleXml, [/(<cbc:ID>DE02120300000000202051<\/cbc:ID>)/, "$1<cac:FinancialInstitutionBranch><cbc:ID>[BIC]</cbc:ID></cac:FinancialInstitutionBranch>"])
    const lossy = render({ converted: await convertInvoice(Buffer.from(typo), "cii"), original: await readInvoice(typo), report, pdf: drawn.pdf, to: "pdf", locale })
    assert.ok(lossy.includes("[BIC]") && lossy.includes(t.saveDifferent))

    const refusals: Readonly<Record<string, string>> = {
      characters: change(invoice.xml, ["<ram:Name>Factoring AG", "<ram:Name>Factoring \u2265 \u6f22 AG"]),
      size: change(invoice.xml, ["<ram:Name>Factoring AG", `<ram:Name>${"a".repeat(5_000_001)}`]),
      zugferd20: change(invoice.xml, [id, "urn:cen.eu:en16931:2017#compliant#urn:zugferd.de:2p0:basic"]),
      profile: change(invoice.xml, [id, "urn:cen.eu:en16931:2017#compliant#urn:example.com:other"]),
    }
    for (const [reason, xml] of Object.entries(refusals)) {
      const refused = await drawPdf(xml, locale, /<ram:GuidelineSpecified[^]*?<ram:ID>(.*?)</.exec(xml)?.[1])
      assert.ok("refusal" in refused, reason)
      assert.equal(refused.refusal.reason, reason)
      if (refused.refusal.reason === "characters") assert.deepEqual(refused.refusal.characters, ["\u2265", "\u6f22"])
      assert.ok(refusalText(refused.refusal, locale).length > 40)
    }
  }
}
// An original with errors never becomes a PDF, also if converting it would repair them.
{
  const draw = async (xml: Uint8Array) => {
    const drawn = await drawPdf(xml, "en", undefined)
    assert.ok("pdf" in drawn)
    return drawn.pdf
  }
  const run = async (to: Target | "pdf", xml: string, isCii: boolean) => {
    const done = await convertInSteps(to, Buffer.from(xml), isCii, { check: validate, convert: (target) => convertInvoice(Buffer.from(xml), target), draw })
    assert.ok(done?.phase === "done")
    return done
  }
  const swapped = change(sampleXml, [/(<cbc:ID>.*?<\/cbc:ID>)(\s*)(<cbc:IssueDate>.*?<\/cbc:IssueDate>)/, "$3$2$1"])
  assert.equal((await run("cii", swapped, false)).report?.valid, true) // so it does repair this one
  const broken = await run("pdf", swapped, false)
  assert.equal(broken.report?.valid, false)
  assert.ok(broken.isUnchanged && !broken.pdf)
  assert.ok(render({ ...broken, original: await readInvoice(swapped), to: "pdf", locale: "en" }).includes(text.en.convert.pdf.incompleteText))
  const cii = (await convertInvoice(Buffer.from(sampleXml), "cii")).xml!
  const [fromUbl, fromCii] = [await run("pdf", sampleXml, false), await run("pdf", cii, true)]
  assert.ok(fromUbl.pdf && !fromUbl.isUnchanged && fromCii.pdf && fromCii.isUnchanged)
}
// Nobody is told to choose rules, which only the checker offers.
for (const locale of ["en", "de"] as const)
  assert.equal(checkErrorText({ kind: "NoMatchingRuleSet", message: "" } as Parameters<typeof CheckErrorText>[0], locale), text[locale].noRuleSet)
console.log("ZUGFeRD PDF: ok")
