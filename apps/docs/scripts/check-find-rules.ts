// Checks which rules the rules page finds in the reports of different validators.
import assert from "node:assert/strict"
import { createValidator } from "beleglint"
import { findRules, type RuleIndex } from "../src/lib/find-rules.ts"
import { schemaErrorKinds } from "../src/lib/schema-error-kinds.ts"
import { buildExample, schemaExamples } from "./rule-examples.ts"

const index: RuleIndex = {
  ...Object.fromEntries(["BR-01", "BR-CO-16", "BR-DE-15", "BR-DE-TMP-32", "CII-SR-452", "PEPPOL-EN16931-R001", "DE-R-015", "XSD", ...schemaErrorKinds.map((k) => k.id)].map((id) => [id.toLowerCase(), [id, `title of ${id}`]])),
  ...Object.fromEntries(schemaErrorKinds.flatMap((k) => k.also.map((code) => [code.toLowerCase(), [k.id]]))),
  "br-de-26-old": ["BR-DE-15"],
}
const ids = (report: string) => findRules(report, index).rules.map((r) => r.id)

// The text of beleglint, which names each rule twice, and its JSON.
assert.deepEqual(ids("x.xml: invalid\n  Rules: xrechnung-ubl-invoice@2.6.0\n\n  error BR-CO-16 at /ubl:Invoice[1]\n    Amount due for payment (BT-115) = …\n    https://beleglint.com/rules/BR-CO-16\n  error BR-DE-15 at /ubl:Invoice[1]"), ["BR-CO-16", "BR-DE-15"])
assert.deepEqual(ids('{"ruleId":"PEPPOL-EN16931-R001","severity":"error"}'), ["PEPPOL-EN16931-R001"])
// KoSIT: as text, as XML, and with the message right behind the ID.
assert.deepEqual(ids("val-sch.1.1 BR-DE-15 error [BR-DE-15] Das Element \"Buyer reference\" (BT-10) muss übermittelt werden."), ["BR-DE-15"])
assert.deepEqual(ids('<rep:message id="val-sch.1.1" code="BR-01" level="error">[BR-01]-An Invoice shall have…</rep:message>'), ["BR-01"])
assert.deepEqual(ids("BR-01-An Invoice shall have a Specification identifier."), ["BR-01"])
assert.deepEqual(ids("br-de-tmp-32, de-r-015 und CII-SR-452."), ["BR-DE-TMP-32", "DE-R-015", "CII-SR-452"])
// Schema errors: the codes of Java, also those that share a page, and the messages of beleglint.
assert.deepEqual(ids("cvc-complex-type.2.4.a: Invalid content was found starting with element 'cbc:ID'."), ["cvc-complex-type.2.4.a"])
assert.deepEqual(ids("cvc-type.3.1.3: The value '' of element 'cbc:IssueDate' is not valid."), ["cvc-datatype-valid.1.2.1"])
assert.deepEqual(ids("error XSD at line 7"), ["XSD"])
const validator = createValidator()
for (const [id, examples] of Object.entries(schemaExamples))
  for (const example of examples) {
    const report = await validator.validate(buildExample(example).mistake, example.ruleSet ? { ruleSet: example.ruleSet } : {})
    const found = ids(report.findings.filter((f) => f.ruleId === "XSD").map((f) => `error XSD at line ${f.line}\n  ${f.message}`).join("\n"))
    assert.ok(found.includes(id) && !found.includes("XSD"), `${id}: ${found.join(", ")}`)
  }
await validator.dispose()
// All on one line, as the server writes its JSON.
assert.deepEqual(ids(JSON.stringify([{ message: "Element 'cbc:IssueDate': '1' is not a valid value of the atomic type 'xs:date'." }, { message: "Element 'cbc:TaxAmount': The attribute 'currencyID' is required but missing." }])), ["cvc-datatype-valid.1.2.1", "cvc-complex-type.4"])
// An old ID leads to the new one, a rule without a page is named, and other text has no rules.
assert.deepEqual(ids("BR-DE-26-old"), ["BR-DE-15"])
assert.deepEqual(findRules("BR-DE-99 und BR-01", index), { rules: [{ id: "BR-01", title: "title of BR-01" }], unknown: ["BR-DE-99"] })
assert.deepEqual(findRules("DK-R-999, br-999, BR-01-2 and BR-98-An Invoice", index), { rules: [], unknown: ["DK-R-999", "br-999", "BR-01-2", "BR-98"] })
// A file name can be that of something every object has.
assert.deepEqual(ids("constructor.xml: invalid BR-01"), ["BR-01"])
// An attachment in the report must not stop the page.
const started = performance.now()
assert.deepEqual(ids(`${"a".repeat(1e6)} ${"a.".repeat(5e5)}a BR-01`), ["BR-01"])
assert.ok(performance.now() - started < 2000, "long words take too long")
assert.deepEqual(findRules("urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0 UBL-Invoice-2.1.xsd EN16931-UBL-validation rechnung@example.org 2026-12-01", index), { rules: [], unknown: [] })
console.log("rules in reports: ok")
