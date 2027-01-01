// The section "Versions and changes" of the rule pages, and the rules that no longer exist. rule-history.json has the
// facts; scripts/rule-history.ts writes it from the official releases.
import type { Rule } from "../../scripts/generate-rules.ts"
import type { RuleChange, RuleHistory } from "../../scripts/rule-history.ts"
import type { Locale, Localized } from "./i18n.ts"
import { newest } from "./peppol.ts"
import history from "./rule-history.json" with { type: "json" }

export const { releases, changes, retired } = history as unknown as RuleHistory

/** What applies instead of a rule that no longer exists. If it only has a new ID, its address leads there. */
export const successors: Record<string, { rules: ReadonlyArray<string>; renamed?: true }> = {
  "BR-66": { rules: ["UBL-SR-54", "CII-SR-463"] },
  "BR-67": { rules: ["UBL-SR-55", "CII-SR-496"] },
  "BR-CO-27": { rules: ["CII-SR-470"] },
  "BR-DE-18-a": { rules: ["CII-SR-452", "CII-SR-453"] },
  "BR-TMP-1": { rules: ["CII-SR-454"] },
  "CII-DT-0010": { rules: ["CII-DT-101"], renamed: true },
  "CII-DT-0020": { rules: ["CII-DT-102"], renamed: true },
  "CII-DT-0030": { rules: ["CII-DT-103"], renamed: true },
  "CII-DT-0040": { rules: ["CII-DT-104"], renamed: true },
  "UBL-CR-631": { rules: [] },
  // UBL and CII use the new IDs the other way round, so each old rule can have become either.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, "0")).flatMap((n) => [`BR-AF-${n}`, `BR-AG-${n}`].map((id) => [id, { rules: [`BR-IG-${n}`, `BR-IP-${n}`] }]))),
}

const severities: Localized<Record<Rule["severities"][number]["severity"], string>> = {
  en: { error: "error", warning: "warning", information: "note" },
  de: { error: "Fehler", warning: "Warnung", information: "Hinweis" },
}
/** Of a long list of codes, the page shows the start. */
const MAX_CODES = 20
const codes = (list: ReadonlyArray<string>, more: (n: number) => string) => `${list.slice(0, MAX_CODES).join(", ")}${list.length > MAX_CODES ? ` ${more(list.length - MAX_CODES)}` : ""}`

const describe: Localized<(c: RuleChange) => string[]> = {
  en: (c) => [
    ...(c.kind === "added" ? ["Added."] : c.kind === "removed" ? ["Removed."] : []),
    ...(c.severity ? [`Now ${c.severity[1] === "error" ? "an" : "a"} ${severities.en[c.severity[1]]} instead of ${c.severity[0] === "error" ? "an" : "a"} ${severities.en[c.severity[0]]}.`] : []),
    ...(c.codes?.added.length ? [`New codes: ${codes(c.codes.added, (n) => `and ${n} more`)}.`] : []),
    ...(c.codes?.removed.length ? [`Codes no longer allowed: ${codes(c.codes.removed, (n) => `and ${n} more`)}.`] : []),
    ...(c.test ? ["The check was changed."] : []),
    ...(c.message ? ["The official wording was changed."] : []),
  ],
  de: (c) => [
    ...(c.kind === "added" ? ["Neu hinzugekommen."] : c.kind === "removed" ? ["Gestrichen."] : []),
    ...(c.severity ? [`Jetzt ${severities.de[c.severity[1]]} statt ${severities.de[c.severity[0]]}.`] : []),
    ...(c.codes?.added.length ? [`Neue Codes: ${codes(c.codes.added, (n) => `und ${n} weitere`)}.`] : []),
    ...(c.codes?.removed.length ? [`Nicht mehr erlaubte Codes: ${codes(c.codes.removed, (n) => `und ${n} weitere`)}.`] : []),
    ...(c.test ? ["Die Prüfung wurde geändert."] : []),
    ...(c.message ? ["Der offizielle Wortlaut wurde geändert."] : []),
  ],
}

export const releaseName = (n: number) => `${releases[n]!.standard} ${releases[n]!.version}`
const dated = (n: number, locale: Locale) => `${releaseName(n)} (${day(releases[n]!.date, locale)})`

/** What the releases changed in a rule, the newest first. */
export const ruleChanges = (id: string, locale: Locale) => {
  const list = changes[id] ?? []
  return [...new Set(list.map((c) => c.release))].sort((a, b) => releases[b]!.date.localeCompare(releases[a]!.date)).map((release) => ({
    release: dated(release, locale),
    text: list.filter((c) => c.release === release).map((c) => `${c.syntax ? `${c.syntax}: ` : ""}${describe[locale](c).join(" ")}`).join(" "),
  }))
}

const standardOf = (ruleSet: string) => (ruleSet.startsWith("en16931") ? "EN 16931" : ruleSet.startsWith("zugferd") ? "ZUGFeRD" : ruleSet.startsWith("peppol") ? "Peppol BIS Billing" : "XRechnung")
const day = (date: string, locale: Locale) => new Date(date).toLocaleDateString(locale === "de" ? "de-DE" : "en-GB", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })

/** The official versions whose rule sets have a rule: "EN 16931 1.3.16 and 1.3.17". */
const versionsOf = (r: Rule, and: string) => {
  const found = new Map<string, Set<string>>()
  for (const key of r.severities.flatMap((s) => s.ruleSets)) {
    const [id, version] = key.split("@") as [string, string]
    const name = standardOf(id)
    found.set(name, (found.get(name) ?? new Set()).add(version.replace(/\+.*/, "")))
  }
  return [...found].map(([name, versions]) => `${name} ${[...versions].sort().join(and)}`).join(", ")
}
/** Which versions the page is about, and how far back its changes go. */
export const ruleVersions = (r: Rule, locale: Locale) => {
  const versions = versionsOf(r, locale === "de" ? " und " : " and ")
  const standards = new Set(r.severities.flatMap((s) => s.ruleSets).map(standardOf).filter((name) => name !== "ZUGFeRD"))
  const first = releases.findIndex((x) => x.standard === (["EN 16931", "XRechnung", "Peppol BIS Billing"] as const).find((name) => standards.has(name)))
  const next = newest(r.id)
  const isChanged = changes[r.id] !== undefined
  if (locale === "de")
    return `Stand: ${versions}. ${next ? `Peppol BIS Billing ${next.version} ist ab dem ${day(next.validFrom, locale)} Pflicht. ` : ""}${!standards.size ? "Änderungen zwischen den ZUGFeRD-Versionen zeigen wir noch nicht." : isChanged ? `Das hat sich seit ${dated(first, locale)} geändert:` : `Seit ${dated(first, locale)} hat sich die Regel nicht geändert.`}`
  return `As of ${versions}. ${next ? `Peppol BIS Billing ${next.version} must be used from ${day(next.validFrom, locale)}. ` : ""}${!standards.size ? "We do not show changes between ZUGFeRD versions yet." : isChanged ? `What has changed since ${dated(first, locale)}:` : `The rule has not changed since ${dated(first, locale)}.`}`
}
