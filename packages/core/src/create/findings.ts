// Findings of the official rules → issues that name the input field.
import type { Finding, Report } from "../types.ts"
import type { Path } from "./check.ts"
import type { Serialised, XmlNode } from "./tree.ts"
import { PEPPOL_PARTS, PEPPOL_PATHS } from "./peppol-fields.ts"
import type { InvoiceIssue } from "./types.ts"

/** Rules that test the whole document or a group; the finding's location says nothing about the field. */
const RULE_PATHS: Readonly<Record<string, Path>> = {
  "BR-DE-17": ["typeCode"],
  "BR-DE-18": ["paymentTerms"],
  "BR-DE-20": ["payment", "debtorIban"],
  "BR-DE-26": ["precedingInvoices"],
  "BR-DE-27": ["seller", "contact", "phone"],
  "BR-DE-28": ["seller", "contact", "email"],
  "BR-DE-TMP-32": ["delivery", "date"],
  ...PEPPOL_PATHS,
}

/** Rules that test a group, of which there can be several, for one field. */
const RULE_FIELDS: Readonly<Record<string, string>> = { "BR-DE-19": "iban", "DE-R-019": "iban", "DK-R-003": "classifications", "DK-R-004": "reason", "GR-R-008-3": "url" }

/** Code list rules that point at an element but mean its attribute. */
const RULE_ATTRIBUTES: Readonly<Record<string, string>> = {
  "BR-CL-03": "currencyID",
  "BR-CL-07": "schemeID",
  "BR-CL-10": "schemeID",
  "BR-CL-11": "schemeID",
  "BR-CL-13": "listID",
  "BR-CL-21": "schemeID",
  "BR-CL-23": "unitCode",
  "BR-CL-24": "mimeCode",
  "BR-CL-25": "schemeID",
  "BR-CL-26": "schemeID",
  "PEPPOL-EN16931-CL001": "mimeCode",
  "PEPPOL-EN16931-CL007": "currencyID",
  "PEPPOL-EN16931-CL008": "schemeID",
}

const localName = (name: string) => name.slice(name.indexOf(":") + 1)

/** Elements from the root to an XPath such as /ubl:Invoice[1]/cac:TaxTotal[1]/@currencyID. */
const follow = (root: XmlNode, location: string): { trail: XmlNode[]; attribute?: string } => {
  const steps = location.replace(/Q\{[^}]*\}/g, "").split("/").slice(1)
  const trail = [root]
  for (const step of steps.slice(1)) {
    if (step.startsWith("@")) return { trail, attribute: localName(step.slice(1)) }
    const [, name, index] = /^([^[]+)(?:\[(\d+)\])?$/.exec(step) ?? []
    const next = name && trail.at(-1)!.children.filter((c) => localName(c.name) === localName(name))[Number(index ?? 1) - 1]
    if (!next) break
    trail.push(next)
  }
  return { trail }
}

const pathOf = (finding: Finding, root: XmlNode, { nodeAtLine }: Serialised): Pick<InvoiceIssue, "path" | "exact"> => {
  const known = RULE_PATHS[finding.ruleId]
  if (known) return { path: known, exact: true }
  const { trail, attribute } = finding.location ? follow(root, finding.location) : { trail: nodeAtLine.get(finding.line ?? 0) ?? [], attribute: undefined }
  const node = trail.at(-1)
  const attributePath = node?.attributes[attribute ?? RULE_ATTRIBUTES[finding.ruleId] ?? ""]?.path
  if (attributePath) return { path: attributePath, exact: true }
  const part = PEPPOL_PARTS[finding.ruleId]
  const partPath = part && node?.children.find((c) => c.name === part.element)?.path
  if (partPath) return { path: part.field === undefined ? partPath : [...partPath.slice(0, -1), part.field], exact: true }
  const nearest = trail.findLast((n) => n.path)
  const field = RULE_FIELDS[finding.ruleId]
  if (field && nearest) return { path: [...nearest.path!, field], exact: true }
  return { path: nearest?.path ?? [], exact: nearest !== undefined && nearest === node && !attribute && nearest.path!.length > 0 }
}

/** One value may be written to several elements, e.g. the currency; report it once. */
export const issuesOf = (report: Report, root: XmlNode, serialised: Serialised): InvoiceIssue[] => {
  const issues = report.findings.map((f): InvoiceIssue => ({ ...pathOf(f, root, serialised), source: "rule", severity: f.severity, ruleId: f.ruleId, message: f.message }))
  const seen = new Set<string>()
  return issues.filter((i) => {
    const key = JSON.stringify([i.ruleId, i.path, i.message])
    return !seen.has(key) && seen.add(key)
  })
}
