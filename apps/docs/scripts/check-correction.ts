// Checks what the site says about correcting an invoice: every business rule has a label, every combination of answers
// ends in an answer, and no path lets somebody change an invoice that is not theirs.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { RuleData } from "./generate-rules.ts"
import { directPaths, nextStep, paths, questions, type Answers, type PathId } from "../src/lib/correction.ts"
import { vatRelevance } from "../src/lib/rule-vat.ts"

const { rules } = JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated/rules.json"), "utf8")) as RuleData
const isSyntax = (id: string) => /^(CII|UBL|FX-SCH)-/.test(id)

// ---- Labels ----

// The checker does not run rules without an implementation, so no report has them.
const business = rules.filter((r) => r.implementations.length && !isSyntax(r.id)).map((r) => r.id)
assert.deepEqual(business.filter((id) => !vatRelevance(id)), [], "business rules without a label")
assert.deepEqual(rules.filter((r) => isSyntax(r.id) && vatRelevance(r.id)).map((r) => r.id), [], "syntax rules with a label")
// Cases that the letters of the ministry or the table of KoSIT and FeRD name.
for (const [id, expected] of [
  ["BR-DE-15", "other"], // the buyer reference (BT-10) is the ministry's own example
  ["BR-S-09", "required"], ["BR-CO-17", "required"], // the VAT does not match the rate
  ["BR-02", "required"], ["BR-DE-TMP-32", "required"], ["BR-DE-16", "required"], ["BR-IC-02", "required"],
  ["BR-AE-02", "check"], ["BR-G-02", "check"], ["BR-DE-19", "other"], ["BR-DEC-14", "check"], ["BR-CO-09", "check"], // the number can be right without its country
] as const) assert.equal(vatRelevance(id), expected, id)
const counts = Object.entries(Object.groupBy(business, (id) => vatRelevance(id)!)).map(([label, ids]) => `${ids.length} ${label}`)
console.log(`${business.length} rules labelled: ${counts.join(", ")}`)

// ---- Questions ----

const reached = new Set<PathId>()
let ways = 0
const walk = (answers: Answers): void => {
  const step = nextStep(answers)
  if ("path" in step) {
    ways++
    reached.add(step.path)
    const where = JSON.stringify(answers)
    if (answers.role !== "issuer") assert.equal(step.path, "request", `${where}: a recipient can only ask for a correction`)
    if (step.path === "resend" || step.path === "ask-first") assert.equal(answers.required, "no", `${where}: the same number only if no required data changes`)
    return
  }
  assert.ok(!(step.question in answers), `${step.question} is asked twice`)
  for (const { value } of questions[step.question].options) walk({ ...answers, [step.question]: value })
}
walk({})
assert.deepEqual(Object.keys(paths).filter((id) => !reached.has(id as PathId) && !(directPaths as ReadonlyArray<string>).includes(id)), ["cancel"], "answers that nobody can get; the correction links to the cancellation")
console.log(`${ways} ways through the questions: ok`)

// ---- Texts ----

const check = (text: string, locale: "en" | "de", where: string) => {
  assert.ok(text, where)
  if (locale === "de") assert.doesNotMatch(text, /\b(the|and|Ihre?[mnrs]?|Ihnen|(können|müssen|sollten) Sie)\b/, `${where}: German texts are in German and say “du”`)
  else assert.doesNotMatch(text, /\b(und|oder|nicht|der|die|das)\b|„/, `${where}: German in an English text`)
}
for (const locale of ["en", "de"] as const) {
  for (const [id, q] of Object.entries(questions)) for (const text of [q.title, ...(q.hint ? [q.hint] : []), ...q.options.flatMap((o) => [o.label, ...(o.hint ? [o.hint] : [])])]) check(text[locale], locale, id)
  for (const [id, p] of Object.entries(paths)) {
    for (const text of [p.title[locale], p.why[locale], ...p.steps[locale], ...(p.unsettled ? [p.unsettled[locale]] : []), ...p.sources.map((s) => s.name[locale])]) check(text, locale, id)
    for (const text of [p.why[locale], ...p.steps[locale], ...(p.unsettled ? [p.unsettled[locale]] : [])]) {
      assert.match(text, /[.!?]$/, `${id}: a sentence has no end: ${text}`)
      // General information: it describes a case and does not tell the reader what to do about their own.
      assert.doesNotMatch(text, /\b(you|your|du|dir|dich|deine?[mnrs]?)\b/i, `${id}: speaks about the reader's own case: ${text}`)
    }
    assert.equal(p.steps.en.length, p.steps.de.length, `${id}: both languages have the same steps`)
  }
}
