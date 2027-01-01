import { i18n, type Locale } from "@/lib/i18n"
import { businessRules, findRuleId, getRule, retiredMarkdown, retiredRules, ruleMarkdown } from "@/lib/rules"
import { schemaErrorMarkdown, schemaErrorsMarkdown } from "@/lib/schema-error-page"
import { findSchemaError, schemaErrors } from "@/lib/schema-errors"

const headers = { "Content-Type": "text/markdown; charset=utf-8" }
const markdownOf = (requested: string, locale: Locale) => {
  if (requested.toUpperCase() === "XSD") return schemaErrorsMarkdown(locale)
  const schemaError = findSchemaError(requested)
  if (schemaError) return schemaErrorMarkdown(schemaError, locale)
  const id = findRuleId(requested) ?? ""
  if (retiredRules.includes(id)) return retiredMarkdown(id, locale)
  const rule = getRule(id)
  return rule && ruleMarkdown(rule, locale)
}

export const revalidate = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules/[id]">) {
  const { locale, id } = await params
  const markdown = i18n.languages.includes(locale as Locale) ? markdownOf(id, locale as Locale) : undefined
  return markdown === undefined ? new Response("No such rule. All rules: /rules.md\n", { status: 404 }) : new Response(markdown, { headers })
}

export const generateStaticParams = () => i18n.languages.flatMap((locale) => ["XSD", ...retiredRules, ...[...schemaErrors, ...businessRules].map(({ id }) => id)].map((id) => ({ locale, id })))
