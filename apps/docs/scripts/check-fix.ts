// Checks the tool that corrects an invoice which is sent again: it may change the chosen fields, and nothing else.
import assert from "node:assert/strict"
import { globSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createValidator } from "beleglint"
import { createInvoice } from "beleglint/create"
import { readInvoice } from "beleglint/read"
import { childOrder, readField, writeField } from "../src/components/correct/edit-xml.ts"
import { editable, fieldIds, fieldsOf, isBlockingError, isIban, type FieldId, type Values } from "../src/components/correct/fields.ts"
import { fieldsIn, fixInvoice, onlyChanged } from "../src/components/correct/fix.ts"
import { vatRelevance } from "../src/lib/rule-vat.ts"

const utf8 = (text: string) => new TextEncoder().encode(text)
const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)
const valid = readFileSync(join(import.meta.dirname, "../public/samples/valid.xml"), "utf8")
const cii = (await createInvoice((await readInvoice(valid)).invoice as never, { syntax: "cii", profile: "xrechnung", validate: false })).xml
const credit = valid.replaceAll("<Invoice", "<CreditNote").replaceAll("</Invoice>", "</CreditNote>").replaceAll("schema:xsd:Invoice-2", "schema:xsd:CreditNote-2").replaceAll("InvoicedQuantity", "CreditedQuantity").replaceAll("cac:InvoiceLine", "cac:CreditNoteLine").replace(/<cbc:InvoiceTypeCode>380<\/cbc:InvoiceTypeCode>/, "<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>").replace(/\s*<cbc:DueDate>.*<\/cbc:DueDate>/, "")
const validator = createValidator()

// ---- Order of elements, and only data that VAT law does not require ----

const root = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const schemas = ["data/kosit-config/*/resources/ubl/2.1/xsd/{common/UBL-CommonAgg*,maindoc/UBL-Invoice-*,maindoc/UBL-CreditNote-*}.xsd", "data/zugferd/*/EXTENDED/*.xsd"].flatMap((p) => globSync(p, { cwd: root })).map((f) => readFileSync(join(root, f), "utf8")).join("\n")
const typeOf: Record<string, string> = { ApplicableHeaderTradeAgreement: "HeaderTradeAgreement", SellerTradeParty: "TradeParty", BuyerTradeParty: "TradeParty", DefinedTradeContact: "TradeContact", SpecifiedTradeSettlementPaymentMeans: "TradeSettlementPaymentMeans" }
for (const [name, order] of Object.entries(childOrder)) {
  const body = new RegExp(`<xsd?:complexType name="${typeOf[name] ?? name}Type">([^]*?)</xsd?:complexType>`).exec(schemas)?.[1]
  assert.ok(body, name)
  assert.equal(order, [...body.matchAll(/<xsd?:element [^>]*?(?:ref|name)="(?:\w+:)?([^"]+)"/g)].map((m) => m[1]).join(" "), `the children of ${name}`)
}
for (const id of fieldIds)
  for (const rule of editable[id].rules)
    if (!/^(CII|UBL)-SR-/.test(rule)) assert.equal(vatRelevance(rule), "other", `${rule} is about data that VAT law may require, so ${id} must not be changed here`)

// ---- Every field, changed and added, in every syntax ----

const wanted: Required<Values> = {
  "BT-10": { value: "991-01234-44" },
  "BT-13": { value: "B-77 & <Söhne>" },
  "BT-12": { value: "V-2026/8" },
  "BT-49": { value: "991-01234-44", scheme: "0204" },
  "BT-34": { value: "DE123456789", scheme: "9930" },
  "BT-41": { value: "Jörg Łuk 😀" },
  "BT-42": { value: "+49 30 99" },
  "BT-43": { value: "neu@firma.example" },
  "BT-84": { value: "DE75512108001245126199" },
  "BT-23": { value: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0" },
}
/** Without the field and what is only there for it. `all`: also without the contact. */
const without = (xml: string, id: FieldId, all = false) => {
  const path = (xml.includes("CrossIndustryInvoice") ? editable[id].cii : editable[id].ubl).split("/")
  // What is around it has to stay: a party, and the payment that an account belongs to.
  const top = path.findLastIndex((s) => (all ? /Party$|Agreement$|Transaction$|Context$|Means$/ : /Party$|Contact$|Agreement$|Transaction$|Context$|Means$/).test(s)) + 1
  const from = path.slice(0, top).reduce((at, step) => xml.indexOf(`<${step}>`, at), 0)
  return from < 0 ? xml : xml.slice(0, from) + xml.slice(from).replace(new RegExp(`\\s*<${path[top]}[ >][^]*?</${path[top]}>`), "")
}
let tried = 0
for (const [name, xml] of [["UBL", valid], ["credit note", credit], ["CII", cii]] as const) {
  assert.deepEqual((await validator.validate(xml)).findings.filter((f) => f.severity === "error").map((f) => f.ruleId), [], `${name} is valid`)
  for (const id of fieldIds)
    for (const source of new Set([xml, without(xml, id)])) {
      const { file: fixed, changes } = await fixInvoice(utf8(source), { [id]: wanted[id] }, "de")
      const where = `${name} ${id}`
      if (changes.length === 0) {
        assert.equal(text(fixed), source, where)
        continue
      }
      const report = await validator.validate(fixed)
      assert.deepEqual(report.findings.filter((f) => f.severity === "error").map((f) => `${f.ruleId} ${f.message}`), [], where)
      // Byte for byte the same before and after the one place.
      const [a, b] = [source, text(fixed)]
      let start = 0
      while (a[start] === b[start]) start++
      let end = 0
      while (end < a.length - start && a.at(-1 - end) === b.at(-1 - end)) end++
      assert.ok(a.length - start - end < 120, `${where}: too much was replaced: ${a.slice(start, a.length - end)}`)
      tried++
    }
  // All at once, in a document that has none of them, and there and back.
  const bare = fieldIds.reduce((rest, id) => without(rest, id, true), xml)
  assert.ok((await validator.validate(bare)).counts.error > 0)
  const all = await fixInvoice(utf8(bare), wanted, "de")
  assert.equal(all.changes.length, fieldIds.length, `${name}: all fields`)
  assert.equal((await validator.validate(all.file)).valid, true, `${name}: valid with all fields`)
  const original = (await fieldsIn(utf8(xml))) as { values: Values }
  const there = await fixInvoice(utf8(xml), Object.fromEntries(Object.keys(original.values).map((id) => [id, wanted[id as FieldId]])), "de")
  assert.equal(text((await fixInvoice(there.file, original.values, "de")).file), xml, `${name}: there and back`)
}
console.log(`${tried} fields changed or added in UBL and CII: ok`)

// ---- Documents that are written in another way ----

const set = async (xml: string | Uint8Array, values: Values = { "BT-10": { value: "Ü-1" } }) => (await fixInvoice(typeof xml === "string" ? utf8(xml) : xml, values, "de")).file
// Other prefixes, and a default namespace for the fields.
const prefixed = valid.replaceAll("cbc:", "b:").replaceAll("xmlns:cbc", "xmlns:b").replace(/\s*<b:BuyerReference>.*<\/b:BuyerReference>/, "")
assert.match(text(await set(prefixed)), /<b:BuyerReference>Ü-1<\/b:BuyerReference>\s*<cac:InvoicePeriod>/)
// A prefix that is only declared where it is used.
const local = valid.replace(/\s*xmlns:cbc="[^"]*"/, "").replace(/\s*<cbc:BuyerReference>.*<\/cbc:BuyerReference>/, "").replace(/<cbc:(\w+)/g, '<cbc:$1 xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"')
assert.match(text(await set(local)), /<cbc:BuyerReference xmlns:cbc="[^"]*">Ü-1</)
// Comments, CDATA, references and single quotes.
const odd = valid.replace(/<cbc:BuyerReference>.*<\/cbc:BuyerReference>/, "<!-- <cbc:BuyerReference>no</cbc:BuyerReference> --><cbc:BuyerReference\n>A<!-- x -->&#38;<![CDATA[<B>]]></cbc:BuyerReference >")
assert.deepEqual(readField(utf8(odd), "cbc:BuyerReference"), { value: "A&<B>" })
assert.match(text(await set(odd)), /<!-- <cbc:BuyerReference>no<\/cbc:BuyerReference> --><cbc:BuyerReference\n>Ü-1<\/cbc:BuyerReference >/)
const quotes = valid.replace('<cbc:EndpointID schemeID="EM">eingang', "<cbc:EndpointID  schemeID = 'EM' >eingang")
assert.match(text(await set(quotes, { "BT-49": { value: "1", scheme: "0204" } })), /<cbc:EndpointID {2}schemeID = '0204' >1</)
assert.match(text(await set(valid.replace(/<cbc:BuyerReference>.*<\/cbc:BuyerReference>/, "<cbc:BuyerReference />"))), /<cbc:BuyerReference>Ü-1<\/cbc:BuyerReference>/)
// Byte order mark and Windows line ends stay. Another encoding stays, too.
const windows = `\ufeff${valid.replaceAll("\n", "\r\n")}`
assert.equal(text(await set(windows)), windows.replace(/(<cbc:BuyerReference>)[^<]*/, "$1Ü-1"))
const latin = Uint8Array.from(valid.replace("UTF-8", "ISO-8859-1"), (c) => c.charCodeAt(0))
const latinFixed = await set(latin, { "BT-10": { value: "Ł-1" }, "BT-41": { value: "Jörg" } })
assert.deepEqual((({ invoice: { buyerReference, seller } }) => [buyerReference, seller?.contact?.name, seller?.name])(await readInvoice(latinFixed)), ["Ł-1", "Jörg", "Musterbüro GmbH"])
assert.equal(readField(latinFixed, "cbc:BuyerReference")?.value, "Ł-1")

// ---- What it refuses ----

const two = valid.replace(/<cac:PaymentMeans>[^]*<\/cac:PaymentMeans>/, "$&$&")
assert.deepEqual((await fieldsIn(utf8(two)) as { locked: unknown }).locked, ["BT-84"])
await assert.rejects(set(two, { "BT-84": wanted["BT-84"] }), /repeated/)
assert.deepEqual((await fieldsIn(utf8(valid.replace(/<cac:PaymentMeans>[^]*<\/cac:PaymentMeans>/, ""))) as { locked: unknown }).locked, ["BT-84"])
const wide = Uint8Array.from([0xff, 0xfe, ...new Uint8Array(Uint16Array.from(valid.replace("UTF-8", "UTF-16"), (c) => c.charCodeAt(0)).buffer)])
assert.deepEqual(await fieldsIn(wide), { refusal: "encoding" })
// Text cannot become markup, hide characters or be emptied.
assert.equal((await readInvoice(await set(valid, { "BT-10": { value: "</cbc:BuyerReference><cbc:ID>9" } }))).invoice.number, "2026-0042")
assert.equal((await readInvoice(await set(valid, { "BT-10": { value: " a\u202e\n b\u0000 " } }))).invoice.buyerReference, "a b")
assert.equal(text(await set(valid, { "BT-10": { value: "  " } })), valid)
// An account that is none cannot be read, but can be replaced.
const noIban = valid.replace("DE02120300000000202051", "DE00 1")
assert.equal((await readInvoice(await set(noIban, { "BT-84": { value: "de75 5121 0800 1245 1261 99" } }))).invoice.payment && true, true)

// A BIC without a valid IBAN has no place in the object, and gets one with the IBAN. It must stay the same.
const withBic = noIban.replace("</cac:PayeeFinancialAccount>", "<cac:FinancialInstitutionBranch><cbc:ID>BYLADEM1001</cbc:ID></cac:FinancialInstitutionBranch></cac:PayeeFinancialAccount>")
const repaired = await set(withBic, { "BT-84": wanted["BT-84"] })
assert.deepEqual((await readInvoice(repaired)).invoice.payment, { method: "transfer", code: "58", iban: "DE75512108001245126199", bic: "BYLADEM1001" })
// With some codes, only a valid IBAN makes it a transfer. The code must stay the same.
const as42 = (xml: string) => xml.replace(/(<cbc:PaymentMeansCode[^>]*>)58/, "$142")
const code42 = await set(as42(withBic), { "BT-84": wanted["BT-84"] })
assert.deepEqual((await readInvoice(code42)).invoice.payment, { method: "transfer", code: "42", iban: "DE75512108001245126199", bic: "BYLADEM1001" })
const code30 = await readInvoice(text(code42).replace(/(<cbc:PaymentMeansCode[^>]*>)42/, "$130"))
const was42 = await readInvoice(as42(withBic))
assert.throws(() => onlyChanged(was42, code30, [{ id: "BT-84", after: wanted["BT-84"] }]), /payment\.code would change as well/)
const otherBic = await readInvoice(text(repaired).replace("BYLADEM1001", "COBADEFFXXX"))
for (const from of [await readInvoice(withBic), await readInvoice(repaired)]) assert.throws(() => onlyChanged(from, otherBic, [{ id: "BT-84", after: wanted["BT-84"] }]), /would change as well/)
assert.ok(isIban("DE02120300000000202051") && isIban("GB82WEST12345698765432"))
assert.ok(!isIban("DE02120300000000202052") && !isIban("DE421234567890123") && !isIban("DE00 1") && !isIban(""))
// Wrong-length IBANs and non-transfer payment means (like cash 10) cannot pass fixInvoice.
await assert.rejects(set(valid, { "BT-84": { value: "DE421234567890123" } }), /transfer IBAN/)
const cash = valid.replace(/(<cbc:PaymentMeansCode[^>]*>)58/, "$110").replace(/<cac:PayeeFinancialAccount>[^]*?<\/cac:PayeeFinancialAccount>/, "")
assert.ok(((await fieldsIn(utf8(cash))) as { locked: ReadonlyArray<string> }).locked.includes("BT-84"))
await assert.rejects(set(cash, { "BT-84": wanted["BT-84"] }), /transfer IBAN/)
// CII ProprietaryID locks BT-84, and ZUGFeRD MINIMUM / BASIC WL lock schema-excluded fields.
const proprietary = cii.replace(/<ram:IBANID>[^<]*<\/ram:IBANID>/, "<ram:ProprietaryID>123456</ram:ProprietaryID>")
assert.ok(((await fieldsIn(utf8(proprietary))) as { locked: ReadonlyArray<string> }).locked.includes("BT-84"))
const minimum = cii.replace(/(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/, "$1urn:factur-x.eu:1p0:minimum")
const minimumLocked = ((await fieldsIn(utf8(minimum))) as { locked: ReadonlyArray<string> }).locked
assert.ok(["BT-12", "BT-34", "BT-49", "BT-41", "BT-42", "BT-43", "BT-84"].every((id) => minimumLocked.includes(id)))
const basicWl = cii.replace(/(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/, "$1urn:factur-x.eu:1p0:basicwl")
const basicWlLocked = ((await fieldsIn(utf8(basicWl))) as { locked: ReadonlyArray<string> }).locked
assert.ok(["BT-41", "BT-42", "BT-43"].every((id) => basicWlLocked.includes(id)))

assert.deepEqual(fieldsOf({ ruleId: "BR-DE-15" }, "ubl-invoice"), ["BT-10"])
assert.deepEqual(fieldsOf({ ruleId: "BR-02", location: "/ubl:Invoice[1]" }, "ubl-invoice"), [])
// A scheme error on one party's electronic address points only to that field, not both.
for (const [xml, syntax] of [[valid, "ubl-invoice"], [cii, "cii"]] as const) {
  const { findings } = await validator.validate(xml.replace('schemeID="EM">eingang', 'schemeID="9999">eingang'))
  const broken = findings.filter((f) => f.severity === "error")
  assert.ok(broken.length > 0, syntax)
  for (const f of broken) assert.deepEqual(fieldsOf(f, syntax), ["BT-49"], `${f.ruleId} ${f.location}`)
}
// Missing CII account (CII-SR-470) and empty editable containers (PEPPOL-EN16931-R008) stay editable and clear cleanly.
{
  const ciiNoAccount = cii.replace(/<ram:PayeePartyCreditorFinancialAccount>[^]*?<\/ram:PayeePartyCreditorFinancialAccount>/, "")
  const broken = (await validator.validate(ciiNoAccount)).findings.filter((f) => f.severity === "error")
  assert.ok(broken.some((f) => f.ruleId === "CII-SR-470"))
  for (const f of broken) assert.deepEqual(fieldsOf(f, "cii"), ["BT-84"], `${f.ruleId} ${f.location}`)
  assert.equal((await validator.validate((await fixInvoice(utf8(ciiNoAccount), { "BT-84": wanted["BT-84"] }, "de")).file)).valid, true)

  const ublEmptyContact = valid.replace(/<cac:Contact>[^]*?<\/cac:Contact>/, "<cac:Contact/>")
  const contactBroken = (await validator.validate(ublEmptyContact)).findings.filter((f) => f.severity === "error")
  assert.ok(contactBroken.some((f) => f.ruleId === "PEPPOL-EN16931-R008"))
  for (const f of contactBroken) assert.ok(fieldsOf(f, "ubl-invoice").length > 0, `${f.ruleId} ${f.location}`)
  assert.equal((await validator.validate((await fixInvoice(utf8(ublEmptyContact), { "BT-41": wanted["BT-41"], "BT-42": wanted["BT-42"], "BT-43": wanted["BT-43"] }, "de")).file)).valid, true)

  // Non-editable business rules block upfront; unknown syntax rules and XSD do not.
  assert.equal(isBlockingError({ ruleId: "BR-CO-16" }), true)
  assert.equal(isBlockingError({ ruleId: "PEPPOL-EN16931-R008" }), true)
  assert.equal(isBlockingError({ ruleId: "XSD" }), false)
  assert.equal(isBlockingError({ ruleId: "CII-SR-999" }), false)
  assert.deepEqual(fieldsOf({ ruleId: "PEPPOL-EN16931-R008", location: "/ubl:Invoice[1]/cbc:Note[1]" }, "ubl-invoice"), [])
  assert.deepEqual(fieldsOf({ ruleId: "PEPPOL-EN16931-R008", location: "/ubl:Invoice[1]/cac:AccountingSupplierParty[1]/cac:Party[1]" }, "ubl-invoice"), [])
}
// An empty field breaks a rule that is about any element.
for (const [xml, syntax] of [[valid, "ubl-invoice"], [cii, "cii"]] as const) {
  const { findings } = await validator.validate(xml.replace(/(<(?:cbc|ram):BuyerReference>)[^<]*/, "$1"))
  const broken = findings.filter((f) => f.severity === "error")
  assert.ok(broken.length > 0, syntax)
  for (const f of broken) assert.deepEqual(fieldsOf(f, syntax), ["BT-10"], `${f.ruleId} ${f.location}`)
}
// If anything else changed, the comparison would notice.
const original = await readInvoice(valid)
const changes = [{ id: "BT-10", after: { value: "x" } }, { id: "BT-41", after: { value: "x" } }] as const
for (const [path, value] of [["cbc:ID", "9"], ["cbc:IssueDate", "2026-12-02"], ["cac:LegalMonetaryTotal/cbc:PayableAmount", "1"], ["cac:AccountingSupplierParty/cac:Party/cac:Contact/cbc:Telephone", "1234"], ["cac:AccountingSupplierParty/cac:Party/cbc:WebsiteURI", "x"]] as const) {
  const other = await readInvoice(writeField(utf8(valid), path, { value }))
  assert.throws(() => onlyChanged(original, other, changes), /would change as well/, path)
}
// A long invoice does not take long.
const line = /<cac:InvoiceLine>[^]*?<\/cac:InvoiceLine>/.exec(valid)![0]
const long = utf8(valid.replace(line, line.repeat(5000)))
const began = performance.now()
await fixInvoice(long, wanted, "de")
console.log(`An invoice of ${Math.round(long.length / 1e6)} MB: ${Math.round(performance.now() - began)} ms`)
await validator.dispose()
console.log("Corrected invoices: ok")
