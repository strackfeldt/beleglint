import { businessRules, findRuleId, getRule, ruleMarkdown } from "@/lib/rules"

export const revalidate = false

export async function GET(_req: Request, { params }: RouteContext<"/md/rules/[id]">) {
  const id = findRuleId((await params).id)
  if (!id) return new Response("No such rule. All rules: /rules.md\n", { status: 404 })
  return new Response(ruleMarkdown(getRule(id)!), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
}

export const generateStaticParams = () => businessRules.map(({ id }) => ({ id }))
