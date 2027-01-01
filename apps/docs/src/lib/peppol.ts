// Where OpenPeppol publishes its rules. Its terms do not allow the texts and tests to be passed on, so the pages link there.
import type { PeppolFacts } from "../../scripts/peppol-facts.ts"
import facts from "./peppol-facts.json" with { type: "json" }

const { versions, rules } = facts as unknown as PeppolFacts

/** The official page of a rule, of the version in force if that has the rule. Nothing for other rules. */
export const officialPage = (id: string) => {
  const rule = rules[id]
  if (!rule) return undefined
  const its = new Set(Object.values(rule.severities).flat())
  const today = new Date().toISOString().slice(0, 10)
  const inForce = versions.findLast((v) => v.validFrom <= today) ?? versions[0]!
  if (its.has(inForce.version)) return `https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-peppol/${id}/`
  if (versions.some((v) => v.validFrom > inForce.validFrom && its.has(v.version))) return `https://docs.peppol.eu/poacc/billing/3.0/upcoming/rules/ubl-peppol/${id}/`
  return `https://github.com/OpenPEPPOL/peppol-bis-invoice-3/blob/${versions.findLast((v) => its.has(v.version))!.version}/rules/sch/PEPPOL-EN16931-UBL.sch`
}

/** The newest version, if the rule is in it: from when it must be used. */
export const newest = (id: string) => {
  const last = versions.at(-1)!
  return Object.values(rules[id]?.severities ?? {}).flat().includes(last.version) ? last : undefined
}
