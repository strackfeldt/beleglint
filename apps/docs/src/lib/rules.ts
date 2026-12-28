import type { Rule, RuleData } from "../../scripts/generate-rules"
import data from "@/generated/rules.json"
import { localize, type Locale, type Localized } from "./i18n"
import { ruleFixes } from "./rule-fixes"
import { ruleTitles as en } from "./rule-titles"
import { ruleTitles as de } from "./rule-titles.de"

export type { Rule } from "../../scripts/generate-rules"
export const { rules, syncedAt } = data as RuleData

const byId = new Map(rules.map((r) => [r.id, r]))
export const getRule = (id: string) => byId.get(id)
/** The ID in its official spelling, for links typed in another case. */
export const findRuleId = (id: string) => rules.find((r) => r.id.toLowerCase() === id.toLowerCase())?.id

/** Rules on which elements, attributes and codes a syntax or a ZUGFeRD profile allows: thousands, rarely looked up. */
export const isSyntaxRule = (r: Rule) => /^(CII|UBL|FX-SCH)-/.test(r.id)

const ruleTitles: Localized<Record<string, string>> = { en, de }

/** What is wrong when the rule fires, e.g. "amount due for payment wrong". Missing for syntax rules. */
export const shortTitle = (id: string, locale: Locale) => ruleTitles[locale][id]
/** ID and problem, e.g. "BR-CO-16: amount due for payment wrong". */
export const ruleTitle = (r: Rule, locale: Locale) => `${r.id}: ${ruleTitles[locale][r.id] ?? r.messages[0]!.replace(/\.$/, "")}`
/** The language of an official message: German for most XRechnung rules, otherwise English. */
export const messageLocale = (message: string): Locale => (/\b(muss|müssen|muessen|dürfen|soll|sollen|sollte|darf|benutzt|maximale|wählen)\b/.test(message) ? "de" : "en")
/** One sentence in the language of the page: the official message if there is one, else the title. */
export const ruleSummary = (r: Rule, locale: Locale) => {
  const title = ruleTitles[locale][r.id]
  return r.messages.find((m) => messageLocale(m) === locale) ?? (title ? title[0]!.toUpperCase() + title.slice(1) : r.messages[0]!)
}
/** The standard that defines the rule. XRechnung takes over some Peppol rules. */
export const ruleStandard = (r: Rule) => (/^(BR-(DE|DEX|TMP)|PEPPOL)-/.test(r.id) ? "XRechnung" : /^(BR-FXEXT|FX-SCH)-/.test(r.id) ? "ZUGFeRD" : "EN 16931")

// The first match wins.
const groups: Array<readonly [title: Localized, pattern: RegExp]> = [
  [{ en: "XRechnung: clean vehicles directive", de: "XRechnung: saubere Fahrzeuge (CVD)" }, /^BR-(DE-|TMP-)CVD/],
  [{ en: "XRechnung: extension", de: "XRechnung: Extension" }, /^BR-DEX-/],
  [{ en: "XRechnung", de: "XRechnung" }, /^BR-(DE|TMP)-/],
  [{ en: "Peppol rules used by XRechnung", de: "Peppol-Regeln in XRechnung" }, /^PEPPOL-/],
  [{ en: "ZUGFeRD: profile EXTENDED", de: "ZUGFeRD: Profil EXTENDED" }, /^BR-FXEXT-/],
  [{ en: "Totals and conditions", de: "Summen und Bedingungen" }, /^BR-CO-/],
  [{ en: "Decimal places", de: "Nachkommastellen" }, /^BR-DEC-/],
  [{ en: "Code lists", de: "Codelisten" }, /^BR-CL-/],
  [{ en: "VAT: standard rate", de: "Umsatzsteuer: Regelsteuersatz" }, /^BR-S-/],
  [{ en: "VAT: zero rate", de: "Umsatzsteuer: Nullsatz" }, /^BR-Z-/],
  [{ en: "VAT: exempt", de: "Umsatzsteuer: steuerbefreit" }, /^BR-E-/],
  [{ en: "VAT: reverse charge", de: "Umsatzsteuer: Reverse Charge" }, /^BR-AE-/],
  [{ en: "VAT: intra-community supply", de: "Umsatzsteuer: innergemeinschaftliche Lieferung" }, /^BR-IC-/],
  [{ en: "VAT: export outside the EU", de: "Umsatzsteuer: Ausfuhr aus der EU" }, /^BR-G-/],
  [{ en: "VAT: not subject to VAT", de: "Umsatzsteuer: nicht steuerbar" }, /^BR-O-/],
  [{ en: "VAT: Canary Islands, Ceuta and Melilla", de: "Umsatzsteuer: Kanaren, Ceuta und Melilla" }, /^BR-(IG|IP|AF|AG)-/],
  [{ en: "VAT: split payment", de: "Umsatzsteuer: Split Payment" }, /^BR-B-/],
  [{ en: "Required information", de: "Pflichtangaben" }, /^BR-\d/],
  [{ en: "CII syntax", de: "CII-Syntax" }, /^CII-/],
  [{ en: "UBL syntax", de: "UBL-Syntax" }, /^UBL-/],
  [{ en: "ZUGFeRD: elements and codes", de: "ZUGFeRD: Elemente und Codes" }, /^FX-SCH-/],
]
const other: Localized = { en: "Other", de: "Sonstige" }

const order = ["Required information", "Totals and conditions", "XRechnung"]
const groupTitle = (r: Rule) => groups.find(([, p]) => p.test(r.id))?.[0] ?? other
const groupId = (title: Localized) => title.en.toLowerCase().replace(/[^a-z]+/g, "-")
/** The group of a rule in the reference. `id` is its anchor there. */
export const ruleGroup = (r: Rule, locale: Locale) => ({ id: groupId(groupTitle(r)), title: groupTitle(r)[locale] })

export const ruleGroups = (list: ReadonlyArray<Rule>, locale: Locale) => {
  const map = new Map<Localized, Rule[]>()
  for (const r of list) {
    const title = groupTitle(r)
    map.set(title, [...(map.get(title) ?? []), r])
  }
  const rank = (t: Localized) => (order.includes(t.en) ? order.indexOf(t.en) : order.length)
  return [...map]
    .sort(([a], [b]) => rank(a) - rank(b) || a[locale].localeCompare(b[locale], locale))
    .map(([title, rules]) => ({ id: groupId(title), title: title[locale], rules }))
}

export const businessRules = rules.filter((r) => !isSyntaxRule(r))

/** The fields of an invoice (BT-…, BG-…) that the messages of a rule name. */
const ruleTerms = (r: Rule) => new Set(r.messages.join(" ").match(/\bB[TG]-(?:[A-Z]+-)*\d+/g))
const termsById = new Map(businessRules.map((r) => [r.id, ruleTerms(r)]))
const termCounts = new Map<string, number>()
for (const terms of termsById.values()) for (const t of terms) termCounts.set(t, (termCounts.get(t) ?? 0) + 1)

/** Up to five business rules about the same fields. A field that few rules name counts more. */
export const relatedRules = (rule: Rule): Rule[] => {
  const terms = [...ruleTerms(rule)]
  return businessRules
    .filter((r) => r.id !== rule.id)
    .map((r) => ({ r, score: terms.reduce((sum, t) => sum + (termsById.get(r.id)!.has(t) ? 1 / termCounts.get(t)! : 0), 0) }))
    .filter(({ score }) => score >= 0.1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ r }) => r)
}

/** The texts that the rule pages and their Markdown versions share. */
export const rulesText = {
  en: {
    breadcrumb: "Rules",
    reference: "Rule reference",
    fix: "How to fix it",
    wrong: "Wrong",
    right: "Right",
    severity: "Severity",
    severities: { error: "error", warning: "warning", information: "information" },
    reading: "How to read a finding",
    readingUrl: "/docs/report#findings",
    related: "Related rules",
    implementation: "Implementation",
    syntaxes: { "ubl-invoice": "UBL invoice", "ubl-creditnote": "UBL credit note", cii: "CII" },
    and: " and ",
    ruleSets: "Rule sets",
    context: "Checked on",
    assert: "Must be true",
    report: "Must not be true",
  },
  de: {
    breadcrumb: "Regeln",
    reference: "Regelübersicht",
    fix: "So behebst du den Fehler",
    wrong: "Falsch",
    right: "Richtig",
    severity: "Schweregrad",
    severities: { error: "Fehler", warning: "Warnung", information: "Hinweis" },
    reading: "So liest du einen Befund",
    readingUrl: "/docs/report#befunde",
    related: "Verwandte Regeln",
    implementation: "Umsetzung",
    syntaxes: { "ubl-invoice": "UBL-Rechnung", "ubl-creditnote": "UBL-Gutschrift", cii: "CII" },
    and: " und ",
    ruleSets: "Regelsätze",
    context: "Geprüft an",
    assert: "Muss wahr sein",
    report: "Darf nicht wahr sein",
  },
}

export const implementationTitle = (i: Rule["implementations"][number], locale: Locale) =>
  i.syntaxes.map((s) => rulesText[locale].syntaxes[s]).join(rulesText[locale].and)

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
export const ruleMarkdown = (rule: Rule, locale: Locale) => {
  const t = rulesText[locale]
  const fix = ruleFixes[rule.id]
  const related = relatedRules(rule)
  const code = (lang: string, text: string) => `\`\`\`${lang}\n${text}\n\`\`\``
  return [
    `# ${ruleTitle(rule, locale)}`,
    ...rule.messages,
    ...(fix ? [`## ${t.fix}`, fix.why[locale], `${t.wrong}:`, code("xml", dedent(fix.wrong)), `${t.right}:`, code("xml", dedent(fix.right))] : []),
    `## ${t.severity}`,
    rule.severities.map((s) => `- ${t.severities[s.severity]}: ${shortRuleSets(s.ruleSets, rule.severities.map((x) => x.ruleSets)).join(", ")}`).join("\n"),
    `[${t.reading}](${localize(locale, t.readingUrl.replace("#", ".md#"))})`,
    ...(related.length ? [`## ${t.related}`, related.map((r) => `- [${ruleTitle(r, locale)}](${localize(locale, `/rules/${r.id}`)}.md)`).join("\n")] : []),
    `## ${t.implementation}`,
    ...rule.implementations.flatMap((i) => [
      `### ${implementationTitle(i, locale)}`,
      `${t.ruleSets}: ${shortRuleSets(i.ruleSets, rule.implementations.map((x) => x.ruleSets)).join(", ")}`,
      `${t.context}:`,
      code("xpath", i.context),
      `${t[i.kind]}:`,
      code("xpath", i.test),
    ]),
  ].join("\n\n") + "\n"
}

const indexIntro: Localized<(business: number, syntax: number, synced: string) => string> = {
  en: (business, syntax, synced) =>
    `The ${business} business rules beleglint runs, from the official EN 16931, XRechnung and ZUGFeRD rule files (last sync ${synced}). Add \`.md\` to a rule's URL for its Markdown version. The ${syntax} CII-*, UBL-* and FX-SCH-* syntax rules are not listed here but have pages of their own, e.g. /rules/UBL-CR-001.md.`,
  de: (business, syntax, synced) =>
    `Die ${business} Geschäftsregeln, die beleglint ausführt, aus den offiziellen Regeldateien zu EN 16931, XRechnung und ZUGFeRD (Stand ${synced}). Mit \`.md\` am Ende der URL gibt es jede Regel als Markdown. Die ${syntax} Syntaxregeln CII-*, UBL-* und FX-SCH-* fehlen in dieser Liste, haben aber eigene Seiten, z. B. /de/rules/UBL-CR-001.md.`,
}

export const rulesIndexMarkdown = (locale: Locale) =>
  [
    `# ${rulesText[locale].reference}`,
    indexIntro[locale](businessRules.length, rules.length - businessRules.length, syncedAt.slice(0, 10)),
    ...ruleGroups(businessRules, locale).flatMap((g) => [`## ${g.title}`, g.rules.map((r) => `- [${r.id}](${localize(locale, `/rules/${r.id}`)}.md): ${ruleSummary(r, locale)}`).join("\n")]),
  ].join("\n\n") + "\n"
