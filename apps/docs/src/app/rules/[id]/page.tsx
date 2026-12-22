import type { Metadata } from "next"
import { notFound, permanentRedirect } from "next/navigation"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { DocsBody, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { ruleFixes } from "@/lib/rule-fixes"
import { businessRules, dedent, findRuleId, getRule, implementationTitle, ruleStandard, ruleTitle, shortRuleSets } from "@/lib/rules"

// Business rules are built ahead; the syntax rules render on their first visit.
export const generateStaticParams = () => businessRules.map(({ id }) => ({ id }))

export async function generateMetadata({ params }: PageProps<"/rules/[id]">): Promise<Metadata> {
  const rule = getRule((await params).id)
  return rule ? { title: `${ruleTitle(rule)} (${ruleStandard(rule)})`, description: rule.messages[0] } : {}
}

export default async function RulePage({ params }: PageProps<"/rules/[id]">) {
  const { id } = await params
  const rule = getRule(id)
  if (!rule) {
    const official = findRuleId(id)
    if (official) permanentRedirect(`/rules/${official}`)
    notFound()
  }
  const fix = ruleFixes[rule.id]
  const toc = [
    ...(fix ? [{ title: "How to fix it", url: "#fix", depth: 2 }] : []),
    { title: "Severity", url: "#severity", depth: 2 },
    { title: "Implementation", url: "#implementation", depth: 2 },
  ]

  return (
    <DocsPage toc={toc}>
      <DocsTitle>{ruleTitle(rule)}</DocsTitle>
      {rule.messages.map((m) => (
        <p key={m} className="text-lg text-fd-muted-foreground">
          {m}
        </p>
      ))}
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={`/rules/${rule.id}.md`} />
      </div>
      <DocsBody>
        {fix && (
          <>
            <h2 id="fix">How to fix it</h2>
            <p>{fix.why}</p>
            <ServerCodeBlock lang="xml" code={dedent(fix.wrong)} codeblock={{ title: "Wrong" }} />
            <ServerCodeBlock lang="xml" code={dedent(fix.right)} codeblock={{ title: "Right" }} />
          </>
        )}
        <h2 id="severity">Severity</h2>
        <table>
          <tbody>
            {rule.severities.map((s) => (
              <tr key={s.severity}>
                <th scope="row">{s.severity}</th>
                <td>
                  {shortRuleSets(s.ruleSets, rule.severities.map((x) => x.ruleSets)).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 id="implementation">Implementation</h2>
        <p>The XPath expressions from the official rule files, as beleglint runs them.</p>
        {rule.implementations.map((i, n) => (
          <section key={n}>
            <h3>{implementationTitle(i)}</h3>
            {/* Only worth saying if versions of a rule set differ. */}
            {rule.implementations.some((x) => x !== i && x.syntaxes.some((y) => i.syntaxes.includes(y))) && (
              <p>Used by {shortRuleSets(i.ruleSets, rule.implementations.map((x) => x.ruleSets)).join(", ")}.</p>
            )}
            <ServerCodeBlock lang="text" code={i.context} codeblock={{ title: "Checked on", className: "wrap-code" }} />
            <ServerCodeBlock lang="text" code={i.test} codeblock={{ title: i.kind === "assert" ? "Must be true" : "Must not be true", className: "wrap-code" }} />
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  )
}
