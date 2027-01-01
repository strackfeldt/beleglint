// Writes src/lib/peppol-facts.json: which rules Peppol BIS Billing has, how serious they are and where they apply.
// OpenPeppol's terms do not allow its rules to be passed on, so neither their tests nor their wording may get into
// this repository. The file has only such facts, and a fingerprint of each rule that shows when it changes.
//
//   node --conditions=source scripts/peppol-facts.ts
//
// Run it after PEPPOL_VERSIONS in packages/core/src/peppol-rules.ts has changed; check-rules.ts fails until then.
import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { compileSchematron } from "../../../packages/core/src/internals.ts"
import type { Severity } from "beleglint"
import { PEPPOL_VERSIONS, loadPeppolFiles } from "../../../packages/core/src/peppol-rules.ts"
import { checksOf, definitionsIn, dependenciesOf } from "./rule-source.ts"

export interface PeppolFact {
  /** The versions in which it has each severity. */
  severities: Partial<Record<Severity, string[]>>
  /** The kind of document, if it is only about one. */
  only?: "ubl-invoice" | "ubl-creditnote"
  /** The element that must be there exactly once, if that is all the rule says. */
  once?: string
  print: string
}
export interface PeppolFacts {
  /** The oldest first. `validFrom`: from when it must be used. */
  versions: ReadonlyArray<{ version: string; validFrom: string }>
  rules: Record<string, PeppolFact>
}

const rules: Record<string, PeppolFact & { facts: Set<string> }> = {}
const files = await loadPeppolFiles(PEPPOL_VERSIONS)
PEPPOL_VERSIONS.forEach(({ version }, n) => {
  const text = new TextDecoder().decode(files[n])
  const definitions = definitionsIn([text])
  for (const c of checksOf(compileSchematron(text, { path: "PEPPOL-EN16931-UBL.sch", resolveInclude: () => { throw new Error("the file includes another one") } }))) {
    const rule = (rules[c.id] ??= { severities: {}, print: "", facts: new Set() })
    const inInvoice = /ubl-invoice:|cac:InvoiceLine|cbc:InvoiceTypeCode/.test(c.context)
    const inCreditNote = /ubl-creditnote:|cac:CreditNoteLine|cbc:CreditNoteTypeCode/.test(c.context)
    if (inInvoice !== inCreditNote) rule.only = inInvoice ? "ubl-invoice" : "ubl-creditnote"
    const versions = (rule.severities[c.flag] ??= [])
    if (!versions.includes(version)) versions.push(version)
    const element = /^count\((\w+:\w+)\) = 1$/.exec(c.test)?.[1]
    const parent = /^ubl-(?:invoice:Invoice|creditnote:CreditNote)((?:\/\w+:\w+)*)$/.exec(c.context)?.[1]
    if (element && parent !== undefined) rule.once = `${parent}/${element}`.slice(1)
    for (const fact of [c.flag, c.message, [c.kind, c.context, c.test].join(" "), ...dependenciesOf(`${c.context} ${c.test}`, definitions)]) rule.facts.add(fact)
  }
})

const lines = Object.entries(rules)
  .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
  .map(([id, { facts, print: _, ...rule }]) => `    ${JSON.stringify(id)}: ${JSON.stringify({ ...rule, print: createHash("sha256").update(JSON.stringify([...facts].sort())).digest("hex").slice(0, 10) })}`)
const versions = PEPPOL_VERSIONS.map(({ version, validFrom }) => `    ${JSON.stringify({ version, validFrom })}`)
writeFileSync(join(import.meta.dirname, "../src/lib/peppol-facts.json"), `{\n  "versions": [\n${versions.join(",\n")}\n  ],\n  "rules": {\n${lines.join(",\n")}\n  }\n}\n`)
console.log(`src/lib/peppol-facts.json: ${lines.length} rules, ${Object.values(rules).filter((r) => r.once).length} about one element that must be there once`)
