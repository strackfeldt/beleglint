// Checks the email that asks for a correction and the report to attach. The invoice comes from someone else, so its
// texts must not add lines, recipients or fields.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { validate } from "beleglint"
import { readInvoice } from "beleglint/read"
import { correctionMail, mailLink, reportText, resendMail } from "../src/components/correct/mail.ts"
import { ruleTitles as en } from "../src/lib/rule-titles.ts"
import { ruleTitles as de } from "../src/lib/rule-titles.de.ts"

const titles = { en, de }
const valid = readFileSync(join(import.meta.dirname, "../public/samples/valid.xml"), "utf8")
const broken = readFileSync(join(import.meta.dirname, "../public/samples/broken.xml"), "utf8")
const open = async (xml: string) => [await readInvoice(xml), await validate(xml)] as const
const change = (xml: string, from: RegExp, to: string) => {
  const changed = xml.replace(from, to)
  assert.ok(changed !== xml, String(from))
  return changed
}

for (const locale of ["en", "de"] as const) {
  const [read, report] = await open(change(broken, /<cbc:IssueDate>[^<]*<\/cbc:IssueDate>/, "<cbc:IssueDate>2026-02-30</cbc:IssueDate>"))
  const mail = correctionMail(read, report, titles[locale], locale)
  for (const id of new Set(report.findings.filter((f) => f.severity === "error").map((f) => f.ruleId).filter((id) => /^BR-/.test(id)))) {
    assert.equal(mail.body.split(`(${id})`).length, 2, `${id} is there once`)
    assert.ok(mail.body.includes(`https://beleglint.com${locale === "de" ? "/de" : ""}/rules/${id}`))
  }
  assert.doesNotMatch(mail.body, /undefined|localhost/)
  assert.match(reportText("a.xml", read, report, titles[locale], locale, "2027-01-01"), /2027/)
}

// What is required for VAT comes first, under a heading of its own.
{
  const withoutReference = change(valid, /\s*<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>/, "")
  const [read, report] = await open(change(withoutReference, /(<cac:AccountingCustomerParty>[^]*?)<cbc:CityName>[^<]*<\/cbc:CityName>/, "$1"))
  const { body } = correctionMail(read, report, de, "de")
  const at = ["Umsatzsteuer braucht:", "(BR-DE-8)", "Weitere Fehler:", "(BR-DE-15)"].map((text) => body.indexOf(text))
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), `${at}\n${body}`)
}
// Calculation and other "check" rules can also affect VAT, so they stay out of "Other mistakes".
{
  const [read, report] = await open(broken)
  const { body } = correctionMail(read, report, de, "de")
  const at = ["können Angaben betreffen", "(BR-CO-16)", "Weitere Fehler:", "(BR-DE-15)"].map((text) => body.indexOf(text))
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), `${at}\n${body}`)
}

// No errors: the sender still needs to know what is wrong, and there is no error report to attach.
{
  const [read, report] = await open(valid)
  const { body } = correctionMail(read, report, en, "en")
  assert.match(body, /\[Describe here what is wrong\]/)
  assert.doesNotMatch(body, /report of the check is attached|found mistakes/)
}

// File that readInvoice cannot parse, but the validator still reports on (for example with rules chosen by hand).
{
  const report = await validate("<Foo/>", { ruleSet: "xrechnung-ubl-invoice" })
  const mail = correctionMail(undefined, report, en, "en")
  assert.equal(mail.to, "")
  assert.equal(mail.subject, "Please correct your invoice")
  assert.match(mail.body, /technical format:/)
  assert.match(reportText("broken.xml", undefined, report, en, "en", "2027-01-01"), /Invoice: –/)
  assert.match(correctionMail(undefined, report, de, "de").body, /wir haben Ihre Rechnung geprüft/)
}

// Texts from the file.
{
  const [read, report] = await open(valid)
  const evil = { ...read, invoice: { ...read.invoice, number: "1\r\nBcc: x@example.org\n\u202eabc", seller: { ...read.invoice.seller, electronicAddress: { scheme: "EM", value: "b@example.org?bcc=c@example.org" }, contact: { email: "a@example.org,b@example.org" } } } }
  const mail = correctionMail(evil, report, en, "en")
  assert.equal(mail.to, "")
  assert.doesNotMatch(mail.subject, /[\r\n\u202e]/)
  const link = new URL(mailLink({ ...mail, to: "a&b?cc=x@example.org" }).href)
  assert.deepEqual([...link.searchParams.keys()], ["subject", "body"])
  assert.equal(correctionMail({ ...evil, invoice: { ...evil.invoice, seller: { contact: { email: "Rechnung@Example.org" } } } }, report, en, "en").to, "Rechnung@Example.org")
  const long = mailLink({ ...mail, body: "ä".repeat(1000) })
  assert.equal(long.hasBody, false)
  assert.ok(long.href.length < 1900 && !long.href.includes("body="))
}

// Errors in the format share an ID but are different mistakes, and each leads to the page of its kind.
{
  const [read, report] = await open(valid)
  const xsd = (message: string, line: number) => ({ ruleId: "XSD", severity: "error", declared: "error", message, line, step: "xsd" }) as const
  // Two of them are on the same line.
  const findings = [xsd("Element 'a': Missing child element(s). Expected is ( b ).", 3), xsd("Element 'c': This element is not expected.", 5), xsd("Element 'c': This element is not expected.", 9), xsd("Element 'c': This element is not expected.", 9)]
  const { body } = correctionMail(read, { ...report, findings }, de, "de")
  assert.match(body, /technische Format nicht ein:\n- Pflichtelement fehlt: Element 'a'[^\n]* \(Zeile 3\)\n  https:\/\/beleglint\.com\/de\/rules\/cvc-complex-type\.2\.4\.b\n/)
  assert.equal(body.match(/cvc-complex-type\.2\.4\.a$/gm)?.length, 3)
}

// With self-billing the buyer wrote the invoice. Names are cut between characters.
{
  const [read, report] = await open(valid)
  const party = (email: string) => ({ contact: { email } })
  const to = (typeCode: string) => correctionMail({ ...read, invoice: { ...read.invoice, typeCode, seller: party("seller@example.org"), buyer: party("buyer@example.org") } }, report, en, "en").to
  assert.deepEqual(["380", "381", "389", "261"].map(to), ["seller@example.org", "seller@example.org", "buyer@example.org", "buyer@example.org"])
  assert.doesNotThrow(() => mailLink(correctionMail({ ...read, invoice: { ...read.invoice, number: `${"a".repeat(99)}😀😀` } }, report, en, "en")))
}

// A file with very many mistakes, including reports trimmed by the worker.
{
  const [read, report] = await open(valid)
  const findings = Array.from({ length: 40 }, (_, i) => ({ ruleId: `cvc-${i}`, severity: "error", declared: "error", message: `Element ${i}`, line: i + 1, step: "xsd" }) as const)
  const { body } = correctionMail(read, { ...report, counts: { ...report.counts, error: 40 }, findings }, en, "en")
  assert.equal(body.match(/^- /gm)?.length, 15)
  assert.match(body, /technical format:[^]*and 25 more/)
  const trimmed = correctionMail(read, { ...report, counts: { ...report.counts, error: 45 }, findings }, en, "en")
  assert.match(trimmed.body, /and at least 25 more/)
  const trimmedDe = correctionMail(read, { ...report, counts: { ...report.counts, error: 45 }, findings }, de, "de")
  assert.match(trimmedDe.body, /und mindestens 25 weitere/)
}
// To the customer, with a corrected file.
{
  const read = await readInvoice(valid)
  const reference = { id: "BT-10", before: { value: "old\nline" }, after: { value: "991-01234-44" } } as const
  for (const locale of ["en", "de"] as const) {
    const { to, subject, body } = resendMail(read, { changes: [reference, { id: "BT-13", after: { value: "B-7" } }] }, locale)
    assert.equal(to, "eingang@stadt-beispiel.example")
    assert.match(subject, /2026-0042/)
    assert.match(body, /: 991-01234-44 \((vorher|before): old line\)\n.*: B-7 \((hat gefehlt|was missing)\)/)
    assert.doesNotMatch(body, /undefined|Bankverbindung|bank details/)
    // Mails about a new account are a common fraud, so the customer is told to check.
    assert.match(resendMail(read, { changes: [{ id: "BT-84", after: { value: "DE75512108001245126199" } }] }, locale).body, /Bankverbindung|bank details/)
  }
  assert.equal(resendMail(read, { changes: [{ id: "BT-49", after: { value: "neu@stadt.example", scheme: "EM" } }] }, "de").to, "neu@stadt.example")
  // The old address was wrong, so the email does not go there — even if contact.email holds the same superseded address.
  const other = resendMail(read, { changes: [{ id: "BT-49", before: { value: "1", scheme: "0088" }, after: { value: "1", scheme: "0204" } }] }, "de")
  assert.equal(other.to, "")
  const sameContact = { ...read, invoice: { ...read.invoice, buyer: { ...read.invoice.buyer, contact: { email: "old@stadt.example" } } } }
  assert.equal(resendMail(sameContact, { changes: [{ id: "BT-49", before: { value: "old@stadt.example", scheme: "EM" }, after: { value: "991-01234-44", scheme: "0204" } }] }, "de").to, "")
  assert.match(other.body, /: 1, Leitweg-ID \(vorher: 1, GLN\)/)
  assert.match(other.body, /bezahlen/)
  // Of a credit note, the customer has nothing to pay.
  const credit = resendMail({ ...read, invoice: { ...read.invoice, typeCode: "381" } }, { changes: [reference] }, "de").body
  assert.doesNotMatch(credit, /bezahlen/)
  assert.match(credit, /nur einmal/)
  // With self-billing the seller gets the file, and the money.
  const selfBilled = { ...read, invoice: { ...read.invoice, typeCode: "389", seller: { ...read.invoice.seller, contact: { email: "seller@example.org" } } } }
  const toSeller = resendMail(selfBilled, { changes: [{ id: "BT-84", after: { value: "DE75512108001245126199" } }] }, "de")
  assert.equal(toSeller.to, "seller@example.org")
  assert.doesNotMatch(toSeller.body, /bezahlen|Unsere Bankverbindung|Die Bankverbindung/)
  assert.equal(resendMail(selfBilled, { changes: [{ id: "BT-43", before: { value: "seller@example.org" }, after: { value: "new@example.org" } }] }, "de").to, "new@example.org")
  // If BT-43 changes to an address mailto rejects, do not fall back to a matching superseded EM endpoint.
  const selfBilledSameEm = { ...selfBilled, invoice: { ...selfBilled.invoice, seller: { ...selfBilled.invoice.seller, electronicAddress: { scheme: "EM", value: "seller@example.org" } } } }
  assert.equal(resendMail(selfBilledSameEm, { changes: [{ id: "BT-43", before: { value: "seller@example.org" }, after: { value: "o'hara@example.org" } }] }, "de").to, "")
}
console.log("Emails: ok")
