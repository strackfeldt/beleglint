// Checks the correction of ZUGFeRD PDFs: the pages and the invoice inside must not contradict each other afterwards.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createValidator } from "beleglint"
import { createInvoice } from "beleglint/create"
import { createInvoicePdf, embedInvoice } from "beleglint/pdf"
import { readInvoice } from "beleglint/read"
import { PdfRefusal, WithoutLines, type Change, type Values } from "../src/components/correct/fields.ts"
import { fieldsIn, fixInvoice } from "../src/components/correct/fix.ts"
import { resendMail } from "../src/components/correct/mail.ts"
import { comparePages, fixPdf, textOf, xmlOf } from "../src/components/correct/pages.ts"

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const fixture = (name: string) => readFileSync(join(import.meta.dirname, "../../../packages/core/test/fixtures/pdf", `${name}.pdf`))
const sample = (await readInvoice(readFileSync(join(import.meta.dirname, "../public/samples/valid.xml")))).invoice
// The number that the pages of the fixtures show.
const { xml } = await createInvoice({ ...sample, number: "RE-1" } as never, { syntax: "cii", profile: "xrechnung", validate: false })
const old = sample.buyerReference!
const validator = createValidator()
const errors = async (file: Uint8Array) => (await validator.validate(file)).findings.filter((f) => f.severity === "error").map((f) => `${f.ruleId} ${f.message}`)

// ---- Pages that do not show what changed stay ----

for (const name of ["libreoffice", "react-pdf", "fpdf2"]) {
  const { pdf } = await embedInvoice(fixture(name), xml)
  const before = await textOf(pdf)
  assert.match(before, /RE-1/, name)
  const fields = (await fieldsIn(pdf)) as { values: Values }
  assert.equal(fields.values["BT-10"]?.value, old, name)
  const { file, changes, pages } = await fixInvoice(pdf, { "BT-10": { value: "991-01234-44" } }, "en")
  assert.deepEqual(pages, { kept: true, outdated: [], unsure: [], absent: ["BT-10"] }, name)
  assert.equal(await textOf(file), before, `${name}: the pages`)
  assert.equal(text(await xmlOf(file)), text(await xmlOf(pdf)).replace(`<ram:BuyerReference>${old}<`, "<ram:BuyerReference>991-01234-44<"), `${name}: the invoice`)
  assert.deepEqual(await errors(file), [], name)
  assert.doesNotMatch(resendMail(await readInvoice(pdf), { changes, pages }, "de").body, /Seiten/)
}

// ---- Pages that show an old value, or cannot be kept, are drawn again ----

for (const [language, other] of [["de", "en"], ["en", "de"]] as const) {
  const { pdf } = await createInvoicePdf(xml, { language })
  const { file, changes, pages } = await fixInvoice(pdf, { "BT-10": { value: "991-01234-44" }, "BT-84": { value: "DE75512108001245126199" } }, other)
  assert.deepEqual(pages, { kept: false, outdated: ["BT-10", "BT-84"], unsure: [], absent: [] })
  const after = await textOf(file)
  assert.match(after, language === "de" ? /Rechnung/ : /Invoice/, "in the language of the old pages")
  assert.deepEqual(comparePages(after, "RE-1", changes), { outdated: [], unsure: [], absent: [] }, "only the new values are on the pages")
  assert.deepEqual(await errors(file), [])
  assert.match(resendMail(await readInvoice(pdf), { changes, pages }, "de").body, /Seiten des PDFs wurden neu erstellt/)
}
// Without its font inside, a PDF cannot be PDF/A.
const loose = (await embedInvoice(fixture("reportlab-helvetica"), xml, { allowNonConformant: true })).pdf
const redrawn = await fixInvoice(loose, { "BT-10": { value: "991-01234-44" } }, "en")
assert.equal(redrawn.pages?.kept, false)
assert.deepEqual(redrawn.pages?.outdated, [])
assert.deepEqual(await errors(redrawn.file), [])
// Nothing changes: the same file.
assert.deepEqual((await fixInvoice(loose, { "BT-10": { value: old } }, "en")).file, Uint8Array.from(loose))
// BASIC WL has no lines, so only the old pages show them. They can stay, but new ones would lose them.
const short = new TextEncoder().encode(xml.replace(/(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/, "$1urn:factur-x.eu:1p0:basicwl").replace(/<ram:IncludedSupplyChainTradeLineItem>[^]*<\/ram:IncludedSupplyChainTradeLineItem>/, ""))
const wl = (await embedInvoice(fixture("libreoffice"), short)).pdf
assert.equal((await fixInvoice(wl, { "BT-10": { value: "991-01234-44" } }, "en")).pages?.kept, true)
const wlLoose = (await embedInvoice(fixture("reportlab-helvetica"), short, { allowNonConformant: true })).pdf
await assert.rejects(fixInvoice(wlLoose, { "BT-10": { value: "991-01234-44" } }, "en"), WithoutLines)
// If the invoice has characters the font lacks and needs new pages, the refusal is structured so the UI can localize it.
const rare = (await embedInvoice(fixture("reportlab-helvetica"), xml, { allowNonConformant: true })).pdf
await assert.rejects(fixInvoice(rare, { "BT-41": { value: "Ada ≥" } }, "de"), (e) => e instanceof PdfRefusal && e.refusal.reason === "characters" && e.refusal.characters.includes("≥"))
// If the invoice cannot be in a ZUGFeRD PDF, neither way works.
await assert.rejects(fixPdf(fixture("libreoffice"), new TextEncoder().encode("<a/>"), "RE-1", [], "de"))

// ---- What counts as shown ----

const change = (id: Change["id"], before: string | undefined, after: string): Change => ({ id, ...(before ? { before: { value: before } } : {}), after: { value: after } })
const compared = (pages: string, ...changes: Change[]) => comparePages(`Rechnung RE-1 ${pages}`, "RE-1", changes)
const shows = (pages: string, ...c: Parameters<typeof change>) => compared(pages, change(...c)).outdated.length === 1
const iban = ["BT-84", "DE02120300000000202051", "DE75512108001245126199"] as const
assert.ok(shows("IBAN: DE02 1203 0000 0000 2020 51 BIC", ...iban))
assert.ok(shows("de02120300000000202051", ...iban))
assert.ok(!shows("DE75 5121 0800 1245 1261 99", ...iban))
for (const phone of ["+49 30 1234567", "0049 30 1234567", "030 / 123 45 67", "+49 (0)30 1234-567", "(030) 1234567"]) for (const stated of ["+49 30 1234567", "030 1234567", "+49 (0) 30 1234567"]) assert.ok(shows(`Tel. ${phone}, Fax`, "BT-42", stated, "+49 30 999"), `${stated} as ${phone}`)
assert.ok(!shows("Tel. 030 12345678", "BT-42", "+49 30 1234567", "+49 30 999"))
assert.ok(shows("Kontakt: JÖRG  MÜLLER", "BT-41", "Jörg Müller", "Ada Weiß"))
// The new value contains the old one, and the pages were right all along.
assert.deepEqual(compared("Leitweg-ID 991-01234-44", change("BT-10", "991-01234", "991-01234-44")), { outdated: [], unsure: [], absent: [] })
// The old value contains the new one, so the pages are wrong.
assert.ok(shows("Leitweg-ID 04011000-12345-34", "BT-10", "04011000-12345-34", "04011000-12345"))
// Only the punctuation differs.
assert.ok(shows("E-Mail max-m@firma.example", "BT-43", "max-m@firma.example", "maxm@firma.example"))
assert.ok(!shows("E-Mail maxm@firma.example", "BT-43", "max-m@firma.example", "maxm@firma.example"))
assert.deepEqual(compared("E-Mail max_m@firma.example", change("BT-43", "max-m@firma.example", "maxm@firma.example")).unsure, ["BT-43"])
assert.ok(!shows("IBAN DE02 1203 0000 0000 2020 51", "BT-84", "DE02 1203 0000 0000 2020 51", "DE02120300000000202051"))
// Spacing or capitalization-only edits on names and references flag the field when the page still shows the old spelling.
assert.deepEqual(compared("Kontakt: AnnaMeyer", change("BT-41", "AnnaMeyer", "Anna Meyer")), { outdated: [], unsure: ["BT-41"], absent: [] })
assert.deepEqual(compared("Kontakt: Anna Meyer", change("BT-41", "AnnaMeyer", "Anna Meyer")), { outdated: [], unsure: [], absent: [] })
assert.deepEqual(compared("Referenz AbCd-123", change("BT-10", "AbCd-123", "ABCD-123")), { outdated: [], unsure: ["BT-10"], absent: [] })
assert.deepEqual(compared("IBAN DE02 1203 0000 0000 2020 51", change("BT-84", "DE02 1203 0000 0000 2020 51", "DE02120300000000202051")), { outdated: [], unsure: [], absent: [] })
// Leading/trailing punctuation differences on addresses are caught instead of silently keeping the old address.
assert.deepEqual(compared("E-Mail: +orders@firma.example", change("BT-49", "+orders@firma.example", "orders@firma.example")), { outdated: ["BT-49"], unsure: [], absent: [] })
assert.deepEqual(compared("E-Mail: orders@firma.example", change("BT-49", "+orders@firma.example", "orders@firma.example")), { outdated: [], unsure: [], absent: [] })
assert.deepEqual(compared("E-Mail: orders@firma.example", change("BT-49", "orders@firma.example", "+orders@firma.example")), { outdated: ["BT-49"], unsure: [], absent: ["BT-49"] })
// A changed or added IBAN missing from the text layer may still sit in a letterhead image, so it is flagged as unsure;
// if a different valid IBAN is printed on the page, the pages are outdated and redrawn.
assert.deepEqual(compared("Rechnung ohne Kontodaten im Text", change(...iban)), { outdated: [], unsure: ["BT-84"], absent: ["BT-84"] })
assert.deepEqual(compared("Rechnung ohne Kontodaten im Text", change("BT-84", undefined, "DE75512108001245126199")), { outdated: [], unsure: ["BT-84"], absent: ["BT-84"] })
assert.deepEqual(compared("IBAN: DE02 1203 0000 0000 2020 51", change("BT-84", undefined, "DE75512108001245126199")), { outdated: ["BT-84"], unsure: [], absent: ["BT-84"] })
// Groups that are placed one by one have more space between them.
for (const printed of ["de02 1203 0000 0000 2020 51", "DE02   1203   0000   0000   2020   51"]) assert.deepEqual(compared(`IBAN: ${printed}`, change("BT-84", undefined, "DE75512108001245126199")), { outdated: ["BT-84"], unsure: [], absent: ["BT-84"] }, printed)
assert.deepEqual(compared("IBAN: DE75 5121 0800 1245 1261 99", change("BT-84", undefined, "DE75512108001245126199")), { outdated: [], unsure: [], absent: [] })
// Unrelated text (such as a VAT ID followed by contact words) does not trigger a false IBAN redraw.
assert.deepEqual(compared("USt-IdNr. DE123456789 Kontakt Iris Meyer", change("BT-84", undefined, "DE75512108001245126199")), { outdated: [], unsure: ["BT-84"], absent: ["BT-84"] })
// Non-German international phone numbers starting with 00 match +43 / 0043, and stay distinct from German +49 43….
assert.ok(shows("Tel. 0043 1 1234567", "BT-42", "0043 1 1234567", "0043 1 8888888"))
assert.ok(shows("Tel. +43 1 1234567", "BT-42", "0043 1 1234567", "0043 1 8888888"))
assert.ok(shows("Tel. 0043 1 1234567", "BT-42", "0043 1 1234567", "+49 431 1234567"))
assert.ok(!shows("Tel. +49 431 1234567", "BT-42", "0043 1 1234567", "0043 1 8888888"))
// A number with another country's prefix is not the German one with the same digits, old or new.
for (const printed of ["+43 1 1234567", "0043 1 1234567", "00 43 1 1234567", "0 +43 1 1234567"]) assert.deepEqual(compared(`Tel. ${printed}`, change("BT-42", "0043 1 1234567", "+49 431 1234567")).outdated, ["BT-42"], printed)
for (const printed of ["+43 1 1234567", "00 43 1 1234567", "0 +43 1 1234567"]) assert.deepEqual(compared(`Tel. ${printed}`, change("BT-42", "0431 1234567", "0431 7654321")), { outdated: [], unsure: [], absent: ["BT-42"] }, printed)
assert.ok(shows("Pos. 0 0431 1234567", "BT-42", "0431 1234567", "0431 7654321"))
// Phone comparison stays fast on two-byte Unicode text (e.g. en dashes) without regex backtracking.
{
  const started = performance.now()
  const unicodePage = `Invoice RE-1 — ${"Service – ".repeat(200)}Tel. +49 40 1234567`
  assert.deepEqual(comparePages(unicodePage, "RE-1", [change("BT-42", "+49 40 1234567", "+49 40 1234568")]).outdated, ["BT-42"])
  assert.ok(performance.now() - started < 500, "phone search took too long on two-byte text")
}
// This short reference is the number of the invoice, which every page shows.
assert.deepEqual(compared("", change("BT-10", "RE-1", "RE1")), { outdated: [], unsure: ["BT-10"], absent: [] })
// The same address of another kind.
const kinds: Change = { id: "BT-49", before: { value: "4012345000009", scheme: "0088" }, after: { value: "4012345000009", scheme: "0204" } }
assert.deepEqual(compared("4012345000009 (GLN)", kinds).outdated, ["BT-49"])
assert.deepEqual(compared("Leitweg-ID: 4012345000009", kinds), { outdated: [], unsure: ["BT-49"], absent: [] })
assert.deepEqual(compared("", kinds), { outdated: [], unsure: [], absent: [] })
// Part of something longer.
assert.ok(!shows("Nr. A123456", "BT-13", "12345", "9"))
// Too short to tell, and not read at all.
assert.deepEqual(compared("Menge 7", change("BT-13", "7", "B-77")), { outdated: [], unsure: ["BT-13"], absent: ["BT-13"] })
assert.deepEqual(comparePages("", "RE-1", [change("BT-13", "B-76", "B-77"), change("BT-12", undefined, "V-1")]), { outdated: [], unsure: ["BT-13"], absent: [] })
// Not printed anywhere.
assert.deepEqual(compared("", change("BT-23", "old:process", "new:process"), change("BT-49", "a@b.example", "a@b.example")), { outdated: [], unsure: [], absent: [] })
assert.equal(await textOf(new TextEncoder().encode("%PDF-1.4 nothing")), "")

await validator.dispose()
console.log("Corrected PDFs: ok")
