import type { Metadata } from "next"
import Link from "next/link"
import { notFound, permanentRedirect } from "next/navigation"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { DocsBody, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { alternates, localize, type Locale } from "@/lib/i18n"
import { ruleFixes } from "@/lib/rule-fixes"
import { businessRules, dedent, findRuleId, getRule, implementationTitle, isSyntaxRule, messageLocale, relatedRules, ruleGroup, ruleStandard, rulesText, ruleSummary, ruleTitle, shortRuleSets } from "@/lib/rules"

interface Props {
  params: Promise<{ id: string }>
}

const text = {
  en: {
    xpath: "The XPath expressions from the official rule files, as beleglint runs them.",
    usedBy: (ruleSets: string) => `Used by ${ruleSets}.`,
  },
  de: {
    xpath: "Die XPath-Ausdrücke aus den offiziellen Regeldateien, so wie beleglint sie ausführt.",
    usedBy: (ruleSets: string) => `Verwendet von ${ruleSets}.`,
  },
}

export const rulePage = (locale: Locale) => ({
  Page: async ({ params }: Props) => <RulePage locale={locale} id={(await params).id} />,

  // Business rules are built ahead; the syntax rules render on their first visit.
  generateStaticParams: () => businessRules.map(({ id }) => ({ id })),

  async generateMetadata({ params }: Props): Promise<Metadata> {
    const rule = getRule((await params).id)
    if (!rule) return {}
    return {
      title: `${ruleTitle(rule, locale)} (${ruleStandard(rule)})`,
      description: ruleSummary(rule, locale),
      alternates: alternates(locale, `/rules/${rule.id}`),
    }
  },
})

function RulePage({ locale, id }: { locale: Locale; id: string }) {
  const t = { ...rulesText[locale], ...text[locale] }
  const rule = getRule(id)
  if (!rule) {
    const official = findRuleId(id)
    if (official) permanentRedirect(localize(locale, `/rules/${official}`))
    notFound()
  }
  const fix = ruleFixes[rule.id]
  const group = ruleGroup(rule, locale)
  const related = relatedRules(rule)
  const toc = [
    ...(fix ? [{ title: t.fix, url: "#fix", depth: 2 }] : []),
    { title: t.severity, url: "#severity", depth: 2 },
    ...(related.length ? [{ title: t.related, url: "#related", depth: 2 }] : []),
    { title: t.implementation, url: "#implementation", depth: 2 },
  ]

  return (
    <DocsPage toc={toc} breadcrumb={{ enabled: false }}>
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-fd-muted-foreground">
        <Link href={localize(locale, "/rules")} className="transition-colors hover:text-fd-foreground">
          {t.reference}
        </Link>
        <span aria-hidden="true">/</span>
        {isSyntaxRule(rule) ? (
          group.title // not in the list
        ) : (
          <Link href={`${localize(locale, "/rules")}#${group.id}`} className="transition-colors hover:text-fd-foreground">
            {group.title}
          </Link>
        )}
      </p>
      <DocsTitle>{ruleTitle(rule, locale)}</DocsTitle>
      {rule.messages.map((m) => (
        <p key={m} lang={messageLocale(m)} className="text-lg text-fd-muted-foreground">
          {m}
        </p>
      ))}
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, `/rules/${rule.id}.md`)} />
      </div>
      <DocsBody>
        {fix && (
          <>
            <h2 id="fix">{t.fix}</h2>
            <p>{fix.why[locale]}</p>
            <ServerCodeBlock lang="xml" code={dedent(fix.wrong)} codeblock={{ title: t.wrong }} />
            <ServerCodeBlock lang="xml" code={dedent(fix.right)} codeblock={{ title: t.right }} />
          </>
        )}
        <h2 id="severity">{t.severity}</h2>
        <table>
          <tbody>
            {rule.severities.map((s) => (
              <tr key={s.severity}>
                <th scope="row">{t.severities[s.severity]}</th>
                <td>
                  {shortRuleSets(s.ruleSets, rule.severities.map((x) => x.ruleSets)).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <Link href={localize(locale, t.readingUrl)}>{t.reading}</Link>
        </p>
        {related.length > 0 && (
          <>
            <h2 id="related">{t.related}</h2>
            <ul>
              {related.map((r) => (
                <li key={r.id}>
                  <Link href={localize(locale, `/rules/${r.id}`)} prefetch={false}>
                    {ruleTitle(r, locale)}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <h2 id="implementation">{t.implementation}</h2>
        <p>{t.xpath}</p>
        {rule.implementations.map((i, n) => (
          <section key={n}>
            <h3>{implementationTitle(i, locale)}</h3>
            {/* Only worth saying if versions of a rule set differ. */}
            {rule.implementations.some((x) => x !== i && x.syntaxes.some((y) => i.syntaxes.includes(y))) && (
              <p>{t.usedBy(shortRuleSets(i.ruleSets, rule.implementations.map((x) => x.ruleSets)).join(", "))}</p>
            )}
            <ServerCodeBlock lang="text" code={i.context} codeblock={{ title: t.context, className: "wrap-code" }} />
            <ServerCodeBlock lang="text" code={i.test} codeblock={{ title: t[i.kind], className: "wrap-code" }} />
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  )
}
