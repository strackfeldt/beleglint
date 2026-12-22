import type { Rule, RuleData } from "../../scripts/generate-rules"
import data from "@/generated/rules.json"
import { ruleFixes } from "./rule-fixes"
import { ruleTitles } from "./rule-titles"

export type { Rule } from "../../scripts/generate-rules"
export const { rules, syncedAt } = data as RuleData

const byId = new Map(rules.map((r) => [r.id, r]))
export const getRule = (id: string) => byId.get(id)
/** The ID in its official spelling, for links typed in another case. */
export const findRuleId = (id: string) => rules.find((r) => r.id.toLowerCase() === id.toLowerCase())?.id

/** Rules that say which optional elements of a syntax not to use: 1,347 of them, rarely looked up. */
export const isSyntaxRule = (r: Rule) => /^(CII|UBL)-/.test(r.id)

/** ID and problem, e.g. "BR-CO-16: amount due for payment wrong". */
export const ruleTitle = (r: Rule) => `${r.id}: ${ruleTitles[r.id] ?? r.messages[0]!.replace(/\.$/, "")}`
/** The standard that defines the rule. XRechnung takes over some Peppol rules. */
export const ruleStandard = (r: Rule) => (/^(BR-(DE|DEX|TMP)|PEPPOL)-/.test(r.id) ? "XRechnung" : "EN 16931")

// The first match wins.
const groups: Array<readonly [title: string, pattern: RegExp]> = [
  ["XRechnung: clean vehicles directive", /^BR-(DE-|TMP-)CVD/],
  ["XRechnung: extension", /^BR-DEX-/],
  ["XRechnung", /^BR-(DE|TMP)-/],
  ["Peppol rules used by XRechnung", /^PEPPOL-/],
  ["Totals and conditions", /^BR-CO-/],
  ["Decimal places", /^BR-DEC-/],
  ["Code lists", /^BR-CL-/],
  ["VAT: standard rate", /^BR-S-/],
  ["VAT: zero rate", /^BR-Z-/],
  ["VAT: exempt", /^BR-E-/],
  ["VAT: reverse charge", /^BR-AE-/],
  ["VAT: intra-community supply", /^BR-IC-/],
  ["VAT: export outside the EU", /^BR-G-/],
  ["VAT: not subject to VAT", /^BR-O-/],
  ["VAT: Canary Islands, Ceuta and Melilla", /^BR-(IG|IP|AF|AG)-/],
  ["VAT: split payment", /^BR-B-/],
  ["Required information", /^BR-\d/],
  ["CII syntax", /^CII-/],
  ["UBL syntax", /^UBL-/],
]
const groupOf = (r: Rule) => groups.find(([, p]) => p.test(r.id))?.[0] ?? "Other"

const order = ["Required information", "Totals and conditions", "XRechnung"]
export const ruleGroups = (list: ReadonlyArray<Rule>) => {
  const map = new Map<string, Rule[]>()
  for (const r of list) map.set(groupOf(r), [...(map.get(groupOf(r)) ?? []), r])
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length)
  return [...map].map(([title, rules]) => ({ title, rules })).sort((a, b) => rank(a.title) - rank(b.title) || a.title.localeCompare(b.title))
}

export const businessRules = rules.filter((r) => !isSyntaxRule(r))

const syntaxNames = { "ubl-invoice": "UBL invoice", "ubl-creditnote": "UBL credit note", cii: "CII" } as const
export const implementationTitle = (i: Rule["implementations"][number]) => i.syntaxes.map((s) => syntaxNames[s]).join(" and ")

/**
 * Rule sets for display: the ID alone if all its versions agree, else ID and version. `groups` are
 * the lists that could disagree, e.g. one per severity.
 */
export const shortRuleSets = (list: ReadonlyArray<string>, groups: ReadonlyArray<ReadonlyArray<string>>) => {
  const id = (key: string) => key.split("@")[0]!
  const differs = (key: string) => groups.filter((g) => g.some((k) => id(k) === id(key))).length > 1
  return [...new Set(list.map((key) => (differs(key) ? key : id(key))))]
}

/** Removes the indentation all lines share. */
export const dedent = (text: string) => {
  const lines = text.split("\n")
  const n = Math.min(...lines.map((l) => l.length - l.trimStart().length))
  return lines.map((l) => l.slice(n)).join("\n")
}

/** A rule as Markdown, for agents: everything the HTML page shows. */
export const ruleMarkdown = (rule: Rule) => {
  const fix = ruleFixes[rule.id]
  const code = (lang: string, text: string) => `\`\`\`${lang}\n${text}\n\`\`\``
  return [
    `# ${ruleTitle(rule)}`,
    ...rule.messages,
    ...(fix ? ["## How to fix it", fix.why, "Wrong:", code("xml", dedent(fix.wrong)), "Right:", code("xml", dedent(fix.right))] : []),
    "## Severity",
    rule.severities.map((s) => `- ${s.severity}: ${shortRuleSets(s.ruleSets, rule.severities.map((x) => x.ruleSets)).join(", ")}`).join("\n"),
    "## Implementation",
    ...rule.implementations.flatMap((i) => [
      `### ${implementationTitle(i)}`,
      `Rule sets: ${shortRuleSets(i.ruleSets, rule.implementations.map((x) => x.ruleSets)).join(", ")}`,
      `Checked on:`,
      code("xpath", i.context),
      i.kind === "assert" ? "Must be true:" : "Must not be true:",
      code("xpath", i.test),
    ]),
  ].join("\n\n") + "\n"
}

export const rulesIndexMarkdown = () =>
  [
    "# Rule reference",
    `The ${businessRules.length} business rules beleglint runs, from the official EN 16931 and XRechnung rule files (last sync ${syncedAt.slice(0, 10)}). Add \`.md\` to a rule's URL for its Markdown version. The ${rules.length - businessRules.length} CII-* and UBL-* syntax rules are not listed here but have pages of their own, e.g. /rules/UBL-CR-001.md.`,
    ...ruleGroups(businessRules).flatMap((g) => [`## ${g.title}`, g.rules.map((r) => `- [${r.id}](/rules/${r.id}.md): ${r.messages[0]}`).join("\n")]),
  ].join("\n\n") + "\n"
