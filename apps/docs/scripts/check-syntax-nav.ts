// Verifies the syntax rule categorization: every current syntax rule belongs to exactly one subindex category
// and section, slugs do not collide with rule IDs, locales are consistent, and copy matches the site's standards.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { RuleData } from "./generate-rules.ts"
import { retired } from "../src/lib/rule-changes.ts"
import { schemaErrors } from "../src/lib/schema-errors.ts"
import { buildSyntaxCatalog, categorySpecs, familySpecs, syntaxCategorySlugs } from "../src/lib/syntax-categories.ts"
import { isSyntaxRule } from "../src/lib/syntax-help.ts"

const { rules } = JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated/rules.json"), "utf8")) as RuleData
const expectedSyntax = rules.filter(isSyntaxRule)
const catalog = buildSyntaxCatalog(rules)

assert.equal(catalog.syntaxRules.length, expectedSyntax.length, "syntax rule count mismatch")

// No slug collides with any rule ID, retired ID or schema error ID.
const reserved = new Set([
  "syntax",
  ...rules.map((r) => r.id.toLowerCase()),
  ...Object.keys(retired).map((id) => id.toLowerCase()),
  ...schemaErrors.flatMap((e) => [e.id, ...e.also]).map((id) => id.toLowerCase()),
])
for (const slug of syntaxCategorySlugs) assert.ok(!reserved.has(slug.toLowerCase()), `slug collides with an existing rule ID: ${slug}`)
assert.equal(new Set(syntaxCategorySlugs).size, syntaxCategorySlugs.length, "duplicate syntax category slugs")

for (const locale of ["en", "de"] as const) {
  const prefix = locale === "en" ? "/rules/syntax/" : "/de/rules/syntax/"
  const categories = catalog.syntaxCategories(locale)
  const families = catalog.syntaxFamilies(locale)
  assert.equal(
    families.reduce((sum, f) => sum + f.count, 0),
    expectedSyntax.length,
    `${locale}: family counts do not sum to all syntax rules`,
  )
  assert.deepEqual(
    families.flatMap((f) => f.categories.map((c) => c.slug)),
    categories.map((c) => c.slug),
    `${locale}: families do not cover every category`,
  )

  const seen = new Set<string>()
  for (const cat of categories) {
    assert.ok(cat.rules.length > 0, `${locale}/${cat.slug}: empty category`)
    assert.ok(cat.sections.length > 0, `${locale}/${cat.slug}: no sections`)
    assert.equal(new Set(cat.sections.map((s) => s.id)).size, cat.sections.length, `${locale}/${cat.slug}: duplicate section IDs`)
    const inSections = cat.sections.flatMap((s) => s.rules)
    assert.equal(inSections.length, cat.rules.length, `${locale}/${cat.slug}: section rules do not match category rules`)
    for (const r of inSections) {
      assert.ok(isSyntaxRule(r), `${r.id} is not a syntax rule`)
      assert.ok(!seen.has(r.id), `${locale}: duplicate syntax rule ${r.id}`)
      seen.add(r.id)
      const loc = catalog.syntaxRuleLocation(r.id, locale)
      assert.ok(loc, `${locale}: missing location for ${r.id}`)
      assert.equal(loc.slug, cat.slug)
      assert.ok(loc.categoryUrl === `${prefix}${cat.slug}`, `${locale}: bad categoryUrl ${loc.categoryUrl}`)
      assert.ok(loc.url.startsWith(`${prefix}${cat.slug}`), `${locale}: bad url ${loc.url}`)
    }
  }
  assert.equal(seen.size, expectedSyntax.length, `${locale}: not all syntax rules covered`)
  for (const r of expectedSyntax) assert.ok(seen.has(r.id), `${locale}: missing syntax rule ${r.id}`)
}

// The party in the name of an element decides, also for the less common names.
for (const [id, section] of [["UBL-CR-294", "buyer"], ["UBL-CR-295", "seller"]] as const) {
  assert.ok(catalog.syntaxRuleLocation(id, "en")!.url.endsWith(`#${section}`), `${id} is not in the section ${section}`)
}

// Bilingual copy checks matching check-rules.ts conventions.
const texts: Array<readonly [string, string, "en" | "de"]> = []
for (const f of familySpecs) for (const locale of ["en", "de"] as const) texts.push([f.id, f.title[locale], locale], [f.id, f.description[locale], locale])
for (const c of categorySpecs) {
  for (const locale of ["en", "de"] as const) texts.push([c.slug, c.title[locale], locale], [c.slug, c.shortTitle[locale], locale], [c.slug, c.description[locale], locale])
  for (const s of c.sections ?? []) for (const locale of ["en", "de"] as const) texts.push([`${c.slug}#${s.id}`, s.title[locale], locale])
}
for (const [id, text, locale] of texts) {
  assert.ok(text.trim().length > 0, `${id} (${locale}): empty text`)
  assert.doesNotMatch(text, /undefined|\$\{| {2}|\[object|\.\.| [.,;:]/, `${id}: ${text}`)
  if (locale === "de") assert.doesNotMatch(text, /\b(the|and|or|Ihre?[mnrs]?|Ihnen|(können|müssen|sollten) Sie|(?<!^|[.:?] )Sie)\b/, `${id}: German text check failed: ${text}`)
  else assert.doesNotMatch(text, /\b(und|oder|nicht|der|die|das)\b|„/, `${id}: English text check failed: ${text}`)
}

console.log(`${expectedSyntax.length} syntax rules across ${categorySpecs.length} categories: ok`)
