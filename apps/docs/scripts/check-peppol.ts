// Checks the examples of the Peppol rules with the rules themselves, as check-examples.ts does for the others. They are
// not in this repository, so this downloads them and is no part of `pnpm test`.
//
//   node --conditions=source scripts/check-peppol.ts
//
// Run `pnpm run generate` first.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createValidator, type Report } from "beleglint"
import { loadPeppolRules } from "beleglint/peppol"
import { checkExample } from "./example-checks.ts"
import type { RuleData } from "./generate-rules.ts"
import { forPeppol, peppolExamples } from "./peppol-examples.ts"
import { buildExample, examples } from "./rule-examples.ts"

const { rules } = JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated/rules.json"), "utf8")) as RuleData
const validator = createValidator({ customRuleSets: await loadPeppolRules() })
/** EN 16931 1.3.17, which belongs to Peppol 3.1.0, rejects the Greek VAT IDs that Peppol itself demands. */
const GREEK = ["BR-CO-09"]
const results = new Map<string, Promise<Report>>()
const failed: string[] = []
let examined = 0
let checked = 0
for (const rule of rules) {
  const ruleSets = [...new Set(rule.severities.flatMap((s) => s.ruleSets).filter((key) => key.includes("peppol-bis-billing")))]
  if (!ruleSets.length) continue
  // XRechnung has some of the rules as well. What their pages show must be right for Peppol, too.
  const shared = rule.id.startsWith("PEPPOL-") ? examples[rule.id] : undefined
  const example = peppolExamples[rule.id] ?? (shared && { ...shared, invoice: forPeppol(shared.invoice) })
  if (shared && example && buildExample(shared).right !== buildExample(example).right) failed.push(`${rule.id}: the page shows something that Peppol does not allow`)
  if (!example) {
    // The others are about elements that must be there once.
    if (!rule.implementations.length && !rule.once) failed.push(`${rule.id} has no example`)
    continue
  }
  examined++
  const kind = example.invoice.some((l) => l.startsWith("<CreditNote")) ? "creditnote" : "invoice"
  // In every version that has the rule.
  for (const ruleSet of ruleSets.filter((key) => key.includes(`-${kind}@`))) {
    const validate = (xml: string) => {
      const key = `${ruleSet} ${xml}`
      const result = results.get(key) ?? validator.validate(xml, { ruleSet, schematronAfterXsdErrors: true })
      results.set(key, result)
      return result
    }
    await checkExample(rule, example, validate, rule.id.startsWith("GR-") ? GREEK : []).catch((e: unknown) => failed.push(`${ruleSet}: ${e instanceof Error ? e.message : String(e)}`))
    checked++
  }
}
await validator.dispose()
assert.deepEqual(failed, [])
console.log(`${checked} checks of ${examined} Peppol examples: ok`)
