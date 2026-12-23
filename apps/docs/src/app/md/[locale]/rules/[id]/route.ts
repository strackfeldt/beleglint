import { i18n, type Locale } from "@/lib/i18n"
import { businessRules, findRuleId, getRule, ruleMarkdown } from "@/lib/rules"

export const revalidate = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules/[id]">) {
  const { locale, id: requested } = await params
  const id = findRuleId(requested)
  if (!id || !i18n.languages.includes(locale as Locale)) return new Response("No such rule. All rules: /rules.md\n", { status: 404 })
  return new Response(ruleMarkdown(getRule(id)!, locale as Locale), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
}

export const generateStaticParams = () => i18n.languages.flatMap((locale) => businessRules.map(({ id }) => ({ locale, id })))
