// A valid file in the profile MINIMUM or BASIC WL is not a full invoice in Germany. The website says so with the
// verdict, in the list of many invoices and in its CSV, and says nothing of the kind about any other file.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createValidator, type Report } from "beleglint"
import { ACCOUNTING_PROFILES, accountingText } from "../src/lib/accounting-profiles.ts"
import { csvOf, renderFindings, renderRow, textOf } from "./render-viewer.ts"

// The rule sets exist and are those of the profiles.
const validator = createValidator()
const ruleSets = await validator.ruleSets()
for (const [id, profile] of ACCOUNTING_PROFILES) assert.ok(ruleSets.some((r) => r.id === id && r.title.endsWith(` ${profile}`)), id)

// Every other rule set, and every other verdict, has no note.
const base = await validator.validate(readFileSync(join(import.meta.dirname, "../public/samples/valid.xml"), "utf8"))
await validator.dispose()
const reportOf = ({ id, version, title }: (typeof ruleSets)[number], change: Partial<Report> = {}): Report => ({ ...base, ruleSet: { ...base.ruleSet!, id, version, title }, ...change })
const warnings = { counts: { error: 0, warning: 2, information: 0 } }

for (const locale of ["en", "de"] as const) {
  const t = accountingText[locale]
  const shown = (report: Report) => textOf(renderFindings({ report, locale, titles: {} }))
  const row = (report: Report) => textOf(renderRow({ path: "a/b.xml", outcome: { report }, locale, titles: {} }))
  const lines = (...reports: ReadonlyArray<Report>) =>
    csvOf({ files: reports.map((_, i) => ({ path: `${i}.xml` })) as never, outcomes: reports.map((report) => ({ report })) }, locale, {}).replace("\uFEFF", "").trimEnd().split("\r\n")

  for (const ruleSet of ruleSets) {
    const profile = ACCOUNTING_PROFILES.get(ruleSet.id)
    const valid = reportOf(ruleSet)
    const others = [reportOf(ruleSet, { valid: false }), reportOf(ruleSet, { complete: false })]
    for (const report of others) for (const text of [shown(report), row(report), ...lines(report)]) assert.doesNotMatch(text, /FeRD,|accounting aid|Buchungshilfe/)
    if (!profile) {
      for (const text of [shown(valid), row(valid), ...lines(valid)]) assert.doesNotMatch(text, /FeRD,|accounting aid|Buchungshilfe/, ruleSet.id)
      continue
    }
    assert.ok(shown(valid).includes(t.one(profile)), ruleSet.id)
    assert.ok(renderFindings({ report: valid, locale, titles: {} }).includes(`href="${t.path}"`))
    // Next to the file name, without opening it, and before the counts.
    assert.ok(row(valid).includes(t.short(profile)))
    assert.match(row({ ...valid, ...warnings }), new RegExp(`${t.short(profile)}, 2 `))
    const csv = lines(valid, reportOf(ruleSet, { valid: false }))
    assert.ok(csv[1]!.endsWith(`"${t.one(profile)}"`), csv[1])
    assert.ok(csv[2]!.endsWith('""'), csv[2])
    // Every line has as many cells as the heading.
    const cells = (line: string) => line.match(/"(?:[^"]|"")*"|[^,;"]+/g)!.length
    for (const line of csv) assert.equal(cells(line), 9, line)
  }

  // The link leads to a heading of the guide.
  const anchor = t.path.split("#")[1]
  const guide = readFileSync(join(import.meta.dirname, `../content/docs/rule-sets${locale === "de" ? ".de" : ""}.mdx`), "utf8")
  assert.ok([...guide.matchAll(/^## (.+)$/gm)].some(([, title]) => title!.toLowerCase().replaceAll(" ", "-") === anchor), anchor)
}

// Rules that were not in force on the date: said with every verdict, whatever it is.
const dated = (date: string, valid: boolean) => reportOf(ruleSets[0]!, { valid, ruleSet: { ...base.ruleSet!, notInForce: { date, validFrom: "2024-02-01", validUntil: "2027-02-01" } } })
for (const valid of [true, false]) {
  const shown = (date: string, locale: "en" | "de") => textOf(renderFindings({ report: dated(date, valid), locale, titles: {} }))
  assert.ok(shown("1999-01-01", "en").includes("no rules for 1 January 1999. The check used those in force from 1 February 2024."))
  assert.ok(shown("2027-02-01", "en").includes("no rules for 1 February 2027. The check used those in force before 1 February 2027."))
  assert.ok(shown("1999-01-01", "de").includes("keine Regeln für den 1. Januar 1999. Geprüft wurde mit denen, die ab dem 1. Februar 2024 gelten."))
  assert.ok(shown("2027-02-01", "de").includes("keine Regeln für den 1. Februar 2027. Geprüft wurde mit denen, die vor dem 1. Februar 2027 galten."))
}
assert.doesNotMatch(textOf(renderFindings({ report: reportOf(ruleSets[0]!), locale: "en", titles: {} })), /no rules for/)
console.log("Profiles that are not full invoices: ok")
