import type { Syntax } from "beleglint"
import type { Rule, RuleData, RuleExample } from "../../scripts/generate-rules"
import data from "@/generated/rules.json"
import examples from "@/generated/examples.json"
import { localize, type Locale, type Localized } from "./i18n"
import { fieldAt, fieldIds, fieldName, invoiceFields } from "./invoice-fields"
import { releaseName, retired, ruleChanges, ruleVersions, successors } from "./rule-changes"
import { officialPage } from "./peppol"
import { peppolHelp } from "./peppol-help"
import type { RuleHelp } from "./rule-help"
import { ruleHelp, ruleTitles } from "./rule-texts"
import { isSyntaxRule, syntaxHelp } from "./syntax-help"

export type { Rule } from "../../scripts/generate-rules"
export const { rules, syncedAt } = data as RuleData

const byId = new Map(rules.map((r) => [r.id, r]))
export const getRule = (id: string) => byId.get(id)
/** Rules that no version in use has any more. Their pages say what applies instead. */
export const retiredRules = Object.keys(retired).filter((id) => !byId.has(id) && !successors[id]?.renamed)
/** The old IDs of rules that only got another one, with the new one. */
export const renamedRules = Object.fromEntries(Object.keys(retired).flatMap((id) => (!byId.has(id) && successors[id]?.renamed ? [[id, successors[id].rules[0]!]] : [])))
/** The ID in its official spelling, for links typed in another case, or the new one of a rule that only got another ID. */
export const findRuleId = (id: string) => {
  const known = [...byId.keys(), ...Object.keys(retired)].find((known) => known.toLowerCase() === id.toLowerCase())
  return known && (renamedRules[known] ?? known)
}

export { isSyntaxRule }

/** What is wrong when a business rule fires, e.g. "amount due for payment wrong". */
export const shortTitle = (id: string, locale: Locale) => ruleTitles[locale][id]
const problem = (r: Rule, locale: Locale) => (isSyntaxRule(r) ? syntaxHelp(r).title[locale] : ruleTitles[locale][r.id]!)
/** ID and problem, e.g. "BR-CO-16: amount due for payment wrong". */
export const ruleTitle = (r: Rule, locale: Locale) => `${r.id}: ${problem(r, locale)}`
/** The problem alone, as a line of text: "Amount due for payment wrong". */
export const ruleSummary = (r: Rule, locale: Locale) => asLine(problem(r, locale))
export const asLine = (text: string) => {
  // The name of an attribute, such as schemeID, keeps its spelling.
  return /^(format|name|filename|[a-z]+[A-Z]\w*)\b/.test(text) ? text : text[0]!.toUpperCase() + text.slice(1)
}
/** What the rule wants and how to fix the invoice, in plain words. */
export const helpFor = (r: Rule): RuleHelp => (isSyntaxRule(r) ? syntaxHelp(r) : ruleHelp[r.id]!)
/** The part of an invoice around a mistake that the rule reports, wrong and right, in each syntax. A few rules have none. */
export const examplesFor = (r: Rule) => (examples as Record<string, RuleExample[]>)[r.id] ?? []
/** The language of an official message: German for most XRechnung rules, otherwise English. */
export const messageLocale = (message: string): Locale => (/\b(muss|müssen|muessen|dürfen|soll|sollen|sollte|darf|benutzt|maximale|wählen)\b/.test(message) ? "de" : "en")
/** Whether OpenPeppol's terms keep the official text and the test from being shown here. */
export const isOnlyPeppol = (r: Rule) => !r.implementations.length
/** XRechnung takes over some Peppol rules, but it also has some of its own with such an ID. */
const isOwnOfXrechnung = (r: Rule) => r.id.startsWith("PEPPOL-") && !r.severities.some((s) => s.ruleSets.some((key) => key.includes("peppol-bis-billing")))
/** The standard that defines the rule. */
export const ruleStandard = (r: Rule) => (isOnlyPeppol(r) ? "Peppol" : isOwnOfXrechnung(r) || /^BR-(DE|DEX|TMP)-/.test(r.id) ? "XRechnung" : r.id.startsWith("PEPPOL-") ? "Peppol, XRechnung" : /^(BR-FXEXT|FX-SCH)-/.test(r.id) ? "ZUGFeRD" : "EN 16931")

// The first match wins.
const groups: Array<readonly [title: Localized, pattern: RegExp]> = [
  [{ en: "XRechnung: clean vehicles directive", de: "XRechnung: saubere Fahrzeuge (CVD)" }, /^BR-(DE-|TMP-)CVD/],
  [{ en: "XRechnung: extension", de: "XRechnung: Extension" }, /^BR-DEX-/],
  [{ en: "XRechnung", de: "XRechnung" }, /^BR-(DE|TMP)-/],
  [{ en: "Peppol: numbers of companies and authorities", de: "Peppol: Nummern von Unternehmen und Behörden" }, /^PEPPOL-COMMON-/],
  [{ en: "Peppol: general rules", de: "Peppol: allgemeine Regeln" }, /^PEPPOL-/],
  [{ en: "Peppol: Denmark", de: "Peppol: Dänemark" }, /^DK-/],
  [{ en: "Peppol: Germany", de: "Peppol: Deutschland" }, /^DE-/],
  [{ en: "Peppol: Greece", de: "Peppol: Griechenland" }, /^GR-/],
  [{ en: "Peppol: Iceland", de: "Peppol: Island" }, /^IS-/],
  [{ en: "Peppol: Italy", de: "Peppol: Italien" }, /^IT-/],
  [{ en: "Peppol: Netherlands", de: "Peppol: Niederlande" }, /^NL-/],
  [{ en: "Peppol: Norway", de: "Peppol: Norwegen" }, /^NO-/],
  [{ en: "Peppol: Slovakia", de: "Peppol: Slowakei" }, /^SK-/],
  [{ en: "Peppol: Sweden", de: "Peppol: Schweden" }, /^SE-/],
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
const xrechnung = groups.find(([title]) => title.en === "XRechnung")![0]
/** They all have an ID like those of the general rules. */
const requiredByPeppol: Localized = { en: "Peppol: required elements", de: "Peppol: Pflichtelemente" }
const other: Localized = { en: "Other", de: "Sonstige" }

const order = ["Required information", "Totals and conditions", "XRechnung"]
const groupTitle = (r: Rule) => r.once ? requiredByPeppol : isOwnOfXrechnung(r) ? xrechnung : (groups.find(([, p]) => p.test(r.id))?.[0] ?? other)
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

// ---- Fields ----

/** A place in the invoice that a rule is about. */
export interface RulePlace {
  /** "Invoice number (BT-1)". Missing if the element is no field of EN 16931. */
  name?: string
  paths: Array<{ syntax: string; path: string }>
}

/** The syntaxes whose rule sets have the rule. */
const syntaxesOf = (r: Rule): ReadonlySet<Syntax> => new Set(r.severities.flatMap((s) => s.ruleSets).map((key) => /ubl-(?:invoice|creditnote)(?=@)/.exec(key)?.[0] as Syntax | undefined ?? "cii"))

export const rulePlaces = (r: Rule, locale: Locale): RulePlace[] => {
  const used = syntaxesOf(r)
  if (isSyntaxRule(r))
    return syntaxHelp(r).paths.map((path) => {
      const field = fieldAt(path)
      return { ...(field ? { name: fieldName(field.id, locale) } : {}), paths: [{ syntax: used.has("cii") ? "CII" : "UBL", path: path.replace(/^\/(ubl:Invoice|cn:CreditNote|rsm:CrossIndustryInvoice)\/(?=.)/, "") }] }
    })
  return fieldIds(r).map((id) => {
    const { ubl, cii } = invoiceFields[id]!
    const hasUbl = used.has("ubl-invoice") || used.has("ubl-creditnote")
    return { name: fieldName(id, locale), paths: [...(ubl && hasUbl ? [{ syntax: "UBL", path: ubl }] : []), ...(cii && used.has("cii") ? [{ syntax: "CII", path: cii }] : [])] }
  })
}
/** Explains the formats and the numbers of the fields, if the places have them. */
export const placesIntro = (places: ReadonlyArray<RulePlace>, locale: Locale) => {
  const t = rulesText[locale]
  const syntaxes = new Set(places.flatMap((p) => p.paths.map((x) => x.syntax)))
  return `${syntaxes.size > 1 ? t.formats : ""} ${places.some((p) => p.name?.includes("(B")) ? t.terms : ""}`.trim()
}
/** What is different in a UBL credit note, if that concerns one of the places. */
export const creditNoteDifferences = (r: Rule, places: ReadonlyArray<RulePlace>, locale: Locale) => {
  const has = (pattern: RegExp) => places.some((p) => p.paths.some(({ path }) => pattern.test(path)))
  if (!syntaxesOf(r).has("ubl-creditnote")) return ""
  const t = rulesText[locale]
  return `${has(/cac:InvoiceLine|cbc:Invoice(TypeCode|dQuantity)/) ? t.creditNote : ""} ${has(/^cbc:DueDate$/) ? t.creditNoteDueDate : ""}`.trim()
}

// ---- Related rules ----

/** What a rule is about: the fields of a business rule, the element and its parent of a syntax rule. */
const topics = new Map<string, ReadonlyArray<string>>()
const byTopic = new Map<string, Rule[]>()
for (const r of rules) {
  let list: string[]
  if (isSyntaxRule(r)) {
    const path = syntaxHelp(r).paths[0]
    const field = path && fieldAt(path)
    const steps = (path ?? r.implementations[0]!.context).replace(/\[[^\]]*\]/g, "").split("/").filter(Boolean)
    list = [`${r.id.slice(0, 3)} ${steps.slice(-2).join("/")}`, `${r.id.slice(0, 3)} ${steps.at(-1)}`, ...(field ? [field.id] : [])]
  } else list = fieldIds(r).map((id) => id.replace(/^(BT-\d+)-1$/, "$1")) // The scheme of a field belongs to the field.
  topics.set(r.id, list)
  for (const topic of list) byTopic.set(topic, [...(byTopic.get(topic) ?? []), r])
}

/**
 * Up to five rules about the same thing. What few rules are about counts more. If there are not enough, the
 * neighbours in the group follow, so that every page leads on to others. A rule that says the same comes first.
 */
export const relatedRules = (rule: Rule): Rule[] => {
  const scores = new Map<Rule, number>()
  for (const topic of topics.get(rule.id)!) {
    const same = byTopic.get(topic)!
    for (const r of same) if (r !== rule && (isSyntaxRule(rule) || !isSyntaxRule(r))) scores.set(r, (scores.get(r) ?? 0) + 1 / same.length)
  }
  const twin = getRule(peppolHelp[rule.id]?.like ?? "")
  if (twin) scores.set(twin, Infinity)
  const found = [...scores].filter(([, score]) => isSyntaxRule(rule) || score >= 0.1).sort(([, a], [, b]) => b - a).slice(0, 5).map(([r]) => r)
  if (found.length >= 3) return found
  const group = rules.filter((r) => groupTitle(r) === groupTitle(rule))
  const at = group.indexOf(rule)
  const near = group.filter((r) => r !== rule && !found.includes(r)).sort((a, b) => Math.abs(group.indexOf(a) - at) - Math.abs(group.indexOf(b) - at))
  return [...found, ...near.slice(0, 3 - found.length)]
}

// ---- Severities ----

const seriousness = ["error", "warning", "information"] as const
/** The severities of a rule, the most serious first. Some rule sets contain rules that only run in one variant of XRechnung. */
export const ruleSeverities = (r: Rule) => {
  const variant = ["CVD", "Extension"].find((v) => r.implementations.length && r.implementations.every((i) => i.context.includes(`$is${v}`)))?.toLowerCase()
  const only = (list: ReadonlyArray<string>) => (variant && list.some((key) => key.includes(variant)) ? list.filter((key) => key.includes(variant)) : list)
  return [...r.severities].sort((a, b) => seriousness.indexOf(a.severity) - seriousness.indexOf(b.severity)).map((s) => ({ severity: s.severity, ruleSets: only(s.ruleSets) }))
}

const ruleSetNames: ReadonlyArray<readonly [prefix: string, name: Localized]> = [
  ["en16931", { en: "EN 16931", de: "EN 16931" }],
  ["peppol", { en: "Peppol BIS Billing", de: "Peppol BIS Billing" }],
  ["xrechnung-cvd", { en: "XRechnung for clean vehicles (CVD)", de: "XRechnung für saubere Fahrzeuge (CVD)" }],
  ["xrechnung-extension", { en: "XRechnung extension", de: "XRechnung-Extension" }],
  ["xrechnung", { en: "XRechnung", de: "XRechnung" }],
  ["zugferd-minimum", { en: "ZUGFeRD MINIMUM", de: "ZUGFeRD MINIMUM" }],
  ["zugferd-basic-wl", { en: "ZUGFeRD BASIC WL", de: "ZUGFeRD BASIC WL" }],
  ["zugferd-basic", { en: "ZUGFeRD BASIC", de: "ZUGFeRD BASIC" }],
  ["zugferd-extended", { en: "ZUGFeRD EXTENDED", de: "ZUGFeRD EXTENDED" }],
]

/**
 * The rule sets of a list in words. The syntax and the version are only named if the other lists, for example those
 * of the other severities, have the same rule set, too.
 */
export const ruleSetLabels = (list: ReadonlyArray<string>, lists: ReadonlyArray<ReadonlyArray<string>>, locale: Locale): string[] => {
  const parse = (key: string) => {
    const [id, version] = key.split("@") as [string, string]
    const name = ruleSetNames.find(([prefix]) => id.startsWith(prefix))![1][locale]
    const syntax = id.endsWith("-cii") ? "CII" : id.endsWith("-ubl-invoice") ? rulesText[locale].syntaxes["ubl-invoice"] : id.endsWith("-ubl-creditnote") ? rulesText[locale].syntaxes["ubl-creditnote"] : ""
    return [name, syntax ? `${name}, ${syntax}` : name, `${name} ${version}`, `${name} ${version}${syntax ? `, ${syntax}` : ""}`]
  }
  const others = lists.filter((l) => !list.every((key) => l.includes(key))).flat().map(parse)
  return [...new Set(list.map((key) => {
    const names = parse(key)
    return names.find((name, level) => !others.some((o) => o[level] === name)) ?? names.at(-1)!
  }))]
}

/** The texts that the rule pages and their Markdown versions share. Every page has the same sections in the same order. */
export const rulesText = {
  en: {
    breadcrumb: "Rules",
    reference: "Rule reference",
    fix: "How to fix it",
    wrong: "Wrong",
    right: "Right",
    places: "Where it is in the invoice",
    formats: "UBL and CII are the two file formats for e-invoices; yours uses one of them.",
    terms: "Codes such as BT-1 are the numbers of the fields in the standard EN 16931.",
    wholeInvoice: "The rule is about several parts of the invoice, not about a single field.",
    creditNote: "In a UBL credit note, the lines are called CreditNoteLine, the quantity CreditedQuantity and the type code CreditNoteTypeCode.",
    creditNoteDueDate: "The due date of a UBL credit note is in cac:PaymentMeans/cbc:PaymentDueDate.",
    severity: "How serious it is",
    severities: { error: "Error", warning: "Warning", information: "Note" },
    consequences: {
      error: "The invoice is invalid, and the recipient can reject it.",
      warning: "This does not make the invoice invalid, but you should correct it.",
      information: "This does not make the invoice invalid. You do not have to change anything.",
    },
    appliesTo: "Applies to:",
    reading: "How to read a finding",
    readingUrl: "/docs/report#findings",
    official: "Official wording",
    officialOnly: { en: "", de: "The official text is only available in German." },
    officialPeppol: "OpenPeppol does not allow others to publish its wording. You can read it on the official page:",
    officialElsewhere: "The rule is also in Peppol BIS Billing, where the wording and the check can differ. See the official page:",
    officialTest: "OpenPeppol does not allow others to publish its checks either. The official page shows the one of this rule. beleglint runs it if you give it the rules:",
    officialTestUrl: "/docs/peppol",
    officialTestLink: "Check Peppol invoices",
    related: "Related rules",
    changes: "Versions and changes",
    gone: (release: string) => `This rule no longer exists. ${release} was the last version with it, but older validators still report it.`,
    insteadOf: "What applies now:",
    nothingInstead: "No other rule has replaced it.",
    feedback: "Is something on this page wrong or unclear?",
    feedbackLink: "Tell us on GitHub",
    implementation: "The exact check",
    implementationIntro: "For developers: the XPath expressions from the official rule files, as beleglint runs them.",
    syntaxes: { "ubl-invoice": "UBL invoice", "ubl-creditnote": "UBL credit note", cii: "CII" },
    and: " and ",
    usedBy: "Used by:",
    context: "Checked on",
    assert: "Must be true",
    report: "Must not be true",
  },
  de: {
    breadcrumb: "Regeln",
    reference: "Regelübersicht",
    fix: "So behebst du das Problem",
    wrong: "Falsch",
    right: "Richtig",
    places: "Wo es in der Rechnung steht",
    formats: "UBL und CII sind die beiden Dateiformate für E-Rechnungen; deine verwendet eines davon.",
    terms: "Kürzel wie BT-1 sind die Nummern der Felder in der Norm EN 16931.",
    wholeInvoice: "Die Regel betrifft mehrere Stellen der Rechnung, nicht ein einzelnes Feld.",
    creditNote: "In einer UBL-Gutschrift heißen die Positionen CreditNoteLine, die Menge CreditedQuantity und der Code für den Rechnungstyp CreditNoteTypeCode.",
    creditNoteDueDate: "Das Fälligkeitsdatum einer UBL-Gutschrift steht in cac:PaymentMeans/cbc:PaymentDueDate.",
    severity: "Wie schwerwiegend es ist",
    severities: { error: "Fehler", warning: "Warnung", information: "Hinweis" },
    consequences: {
      error: "Die Rechnung ist ungültig, und der Empfänger kann sie ablehnen.",
      warning: "Die Rechnung wird dadurch nicht ungültig, du solltest sie aber korrigieren.",
      information: "Die Rechnung wird dadurch nicht ungültig. Du musst nichts ändern.",
    },
    appliesTo: "Gilt für:",
    reading: "So liest du einen Befund",
    readingUrl: "/docs/report#befunde",
    official: "Offizieller Wortlaut",
    officialOnly: { en: "Den offiziellen Text gibt es nur auf Englisch.", de: "" },
    officialPeppol: "OpenPeppol erlaubt nicht, dass andere den Wortlaut veröffentlichen. Du findest ihn auf der offiziellen Seite:",
    officialElsewhere: "Die Regel gibt es auch in Peppol BIS Billing. Dort können Wortlaut und Prüfung abweichen. Siehe die offizielle Seite:",
    officialTest: "Auch die Prüfung selbst dürfen andere nicht veröffentlichen. Die offizielle Seite zeigt sie. beleglint führt sie aus, wenn du ihm die Regeln gibst:",
    officialTestUrl: "/docs/peppol",
    officialTestLink: "Peppol-Rechnungen prüfen",
    related: "Verwandte Regeln",
    changes: "Versionen und Änderungen",
    gone: (release: string) => `Diese Regel gibt es nicht mehr. ${release} war die letzte Version mit ihr, ältere Validatoren melden sie aber noch.`,
    insteadOf: "Das gilt jetzt:",
    nothingInstead: "Keine andere Regel hat sie ersetzt.",
    feedback: "Ist auf dieser Seite etwas falsch oder unklar?",
    feedbackLink: "Schreib uns auf GitHub",
    implementation: "Die genaue Prüfung",
    implementationIntro: "Für Entwickler: die XPath-Ausdrücke aus den offiziellen Regeldateien, so wie beleglint sie ausführt.",
    syntaxes: { "ubl-invoice": "UBL-Rechnung", "ubl-creditnote": "UBL-Gutschrift", cii: "CII" },
    and: " und ",
    usedBy: "Verwendet von:",
    context: "Geprüft an",
    assert: "Muss wahr sein",
    report: "Darf nicht wahr sein",
  },
}

/** Says that the official text exists only in the other language. */
export const officialNote = (r: { messages: ReadonlyArray<string> }, locale: Locale) => (!r.messages.length || r.messages.some((m) => messageLocale(m) === locale) ? "" : rulesText[locale].officialOnly[messageLocale(r.messages[0]!)])
/** The official page of a Peppol rule, with what to say about it. */
export const officialPeppol = (r: Rule, locale: Locale) => {
  const url = officialPage(r.id)
  return url ? { text: rulesText[locale][isOnlyPeppol(r) ? "officialPeppol" : "officialElsewhere"], url, label: r.id.startsWith("PEPPOL-") ? r.id : `Peppol ${r.id}` } : undefined
}
/** Whether the versions of a rule set check differently, so that it is worth saying which one an expression belongs to. */
export const needsRuleSets = (r: Rule, i: Rule["implementations"][number]) => r.implementations.some((x) => x !== i && x.syntaxes.some((y) => i.syntaxes.includes(y)))

export const implementationTitle = (i: Rule["implementations"][number], locale: Locale) =>
  i.syntaxes.map((s) => rulesText[locale].syntaxes[s]).join(rulesText[locale].and)

/** A rule as Markdown, for agents: everything the HTML page shows. */
export const ruleMarkdown = (rule: Rule, locale: Locale) => {
  const t = rulesText[locale]
  const { why, fix } = helpFor(rule)
  const places = rulePlaces(rule, locale)
  const note = officialNote(rule, locale)
  const peppol = officialPeppol(rule, locale)
  const code = (lang: string, text: string) => `\`\`\`${lang}\n${text}\n\`\`\``
  return [
    `# ${ruleTitle(rule, locale)}`,
    why[locale],
    `## ${t.fix}`,
    fix[locale],
    ...examplesFor(rule).flatMap((e) => [`${t.wrong} (${e.syntax}):`, code("xml", e.wrong), `${t.right} (${e.syntax}):`, code("xml", e.right)]),
    `## ${t.severity}`,
    ruleSeverities(rule).map((s) => `- **${t.severities[s.severity]}:** ${t.consequences[s.severity]} ${t.appliesTo} ${ruleSetLabels(s.ruleSets, ruleSeverities(rule).map((x) => x.ruleSets), locale).join("; ")}`).join("\n"),
    `[${t.reading}](${localize(locale, t.readingUrl.replace("#", ".md#"))})`,
    `## ${t.places}`,
    ...(placesIntro(places, locale) ? [placesIntro(places, locale)] : []),
    places.length ? places.map((p) => [...(p.name ? [`- ${p.name}`] : []), ...p.paths.map(({ syntax, path }) => `${p.name ? "  " : ""}- ${syntax}: \`${path}\``)].join("\n")).join("\n") : t.wholeInvoice,
    ...(creditNoteDifferences(rule, places, locale) ? [creditNoteDifferences(rule, places, locale)] : []),
    `## ${t.official}`,
    ...rule.messages.map((m) => `> ${m}`),
    ...(note ? [note] : []),
    ...(peppol ? [`${peppol.text} [${peppol.label}](${peppol.url})`] : []),
    `## ${t.related}`,
    relatedRules(rule).map((r) => `- [${ruleTitle(r, locale)}](${localize(locale, `/rules/${r.id}`)}.md)`).join("\n"),
    `## ${t.implementation}`,
    isOnlyPeppol(rule) ? `${t.officialTest} [${t.officialTestLink}](${localize(locale, t.officialTestUrl)}.md)` : t.implementationIntro,
    ...rule.implementations.flatMap((i) => [
      `### ${implementationTitle(i, locale)}`,
      ...(needsRuleSets(rule, i) ? [`${t.usedBy} ${ruleSetLabels(i.ruleSets, rule.implementations.map((x) => x.ruleSets), locale).join("; ")}`] : []),
      `${t.context}:`,
      code("xpath", i.context),
      `${t[i.kind]}:`,
      code("xpath", i.test),
    ]),
    `## ${t.changes}`,
    ruleVersions(rule, locale),
    ...changesMarkdown(rule.id, locale),
  ].join("\n\n") + "\n"
}
const changesMarkdown = (id: string, locale: Locale) => {
  const list = ruleChanges(id, locale)
  return list.length ? [list.map((c) => `- **${c.release}:** ${c.text}`).join("\n")] : []
}

/** What a page says about a rule that no longer exists. */
export const retiredRule = (id: string, locale: Locale) => {
  const { messages, last } = retired[id]!
  return {
    title: `${id}: ${ruleTitles[locale][id]!}`,
    gone: rulesText[locale].gone(releaseName(last)),
    instead: successors[id]!.rules.flatMap((next) => getRule(next) ?? []),
    ...ruleHelp[id]!,
    messages,
    note: officialNote({ messages }, locale),
  }
}
export const retiredMarkdown = (id: string, locale: Locale) => {
  const t = rulesText[locale]
  const { title, gone, instead, why, fix, messages, note } = retiredRule(id, locale)
  return [
    `# ${title}`,
    gone,
    instead.length ? `${t.insteadOf}\n\n${instead.map((r) => `- [${ruleTitle(r, locale)}](${localize(locale, `/rules/${r.id}`)}.md)`).join("\n")}` : t.nothingInstead,
    why[locale],
    `## ${t.fix}`,
    fix[locale],
    `## ${t.official}`,
    ...messages.map((m) => `> ${m}`),
    ...(note ? [note] : []),
    `## ${t.changes}`,
    ...changesMarkdown(id, locale),
  ].join("\n\n") + "\n"
}

const indexIntro: Localized<(business: number, syntax: number, synced: string) => string> = {
  en: (business, syntax, synced) =>
    `The ${business} business rules beleglint runs, from EN 16931, XRechnung, ZUGFeRD and Peppol BIS Billing (as of ${synced}). Peppol rules are only run if you pass them to beleglint, see /docs/peppol.md. Add \`.md\` to a rule's URL for its Markdown version. The ${syntax} syntax rules (CII-*, UBL-*, FX-SCH-* and PEPPOL-EN16931-R141 to R276) are not listed here but have pages of their own, e.g. /rules/UBL-CR-001.md.`,
  de: (business, syntax, synced) =>
    `Die ${business} Geschäftsregeln, die beleglint ausführt, aus EN 16931, XRechnung, ZUGFeRD und Peppol BIS Billing (Stand ${synced}). Peppol-Regeln führt es nur aus, wenn du sie ihm übergibst, siehe /de/docs/peppol.md. Mit \`.md\` am Ende der URL gibt es jede Regel als Markdown. Die ${syntax} Syntaxregeln (CII-*, UBL-*, FX-SCH-* und PEPPOL-EN16931-R141 bis R276) fehlen in dieser Liste, haben aber eigene Seiten, z. B. /de/rules/UBL-CR-001.md.`,
}

/** @param first a section before the groups of rules */
export const rulesIndexMarkdown = (locale: Locale, first: string) =>
  [
    `# ${rulesText[locale].reference}`,
    indexIntro[locale](businessRules.length, rules.length - businessRules.length, syncedAt.slice(0, 10)),
    first,
    ...ruleGroups(businessRules, locale).flatMap((g) => [`## ${g.title}`, g.rules.map((r) => `- [${r.id}](${localize(locale, `/rules/${r.id}`)}.md): ${ruleSummary(r, locale)}`).join("\n")]),
  ].join("\n\n") + "\n"
