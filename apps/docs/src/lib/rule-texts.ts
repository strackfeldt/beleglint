// The titles and explanations of all business rules. Those of the rules that only Peppol has are in peppol-help.ts.
import type { Localized } from "./i18n.ts"
import { peppolHelp } from "./peppol-help.ts"
import { ruleHelp as help, type RuleHelp } from "./rule-help.ts"
import { ruleTitles as en } from "./rule-titles.ts"
import { ruleTitles as de } from "./rule-titles.de.ts"

const titles = (locale: keyof Localized) => Object.fromEntries(Object.entries(peppolHelp).map(([id, { title }]) => [id, title[locale]]))

export const ruleHelp: Record<string, RuleHelp> = { ...help, ...peppolHelp }
export const ruleTitles: Localized<Record<string, string>> = { en: { ...en, ...titles("en") }, de: { ...de, ...titles("de") } }
