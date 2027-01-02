import type { Finding, Report } from "beleglint"
import { localize, type Locale } from "../../lib/i18n.ts"
import { schemaErrorKind } from "../../lib/schema-error-kinds.ts"

/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
export const textOf = (f: Finding) => f.message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

/** A report that is not complete is neither a pass nor the whole list of mistakes. */
export const verdictOf = (report: Report) => (!report.complete ? "incomplete" : report.valid ? "valid" : "invalid")

/** The page about a finding in the rule reference. XML Schema errors share an ID and have a page for each kind. */
export const ruleUrl = ({ ruleId, message }: Pick<Finding, "ruleId" | "message">, locale: Locale) => {
  const id = ruleId === "XSD" ? (schemaErrorKind(message)?.id ?? ruleId) : /^(BR|PEPPOL|CII|UBL|FX-SCH|(DE|DK|GR|IS|IT|NL|NO|SE|SK)-[RS])-/.test(ruleId) ? ruleId : undefined
  return id && localize(locale, `/rules/${id}`)
}

/** What a finding is about, in a few words. */
export const titleOf = ({ ruleId, message }: Pick<Finding, "ruleId" | "message">, titles: Readonly<Record<string, string>>, locale: Locale) =>
  ruleId === "XSD" ? schemaErrorKind(message)?.title[locale] : titles[ruleId]
