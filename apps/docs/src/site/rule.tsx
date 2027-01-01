import { type ComponentProps, Fragment } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound, permanentRedirect } from "next/navigation"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { DocsBody, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { alternates, localize, type Locale } from "@/lib/i18n"
import {
  businessRules, creditNoteDifferences, exampleFor, findRuleId, getRule, helpFor, implementationTitle, isSyntaxRule, messageLocale, needsRuleSets, officialNote, relatedRules, ruleGroup,
  placesIntro, rulePlaces, ruleSetLabels, ruleSeverities, ruleStandard, rulesText, ruleTitle,
} from "@/lib/rules"

interface Props {
  params: Promise<{ id: string }>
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
      description: helpFor(rule).why[locale],
      alternates: alternates(locale, `/rules/${rule.id}`),
    }
  },
})

/** Highlights the lines of an example that the other one does not have. */
const mark = (code: string, other: string): NonNullable<ComponentProps<typeof ServerCodeBlock>["transformers"]>[number] => {
  const [a, b] = [code.split("\n"), other.split("\n")]
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return {
    line(node, n) {
      if (n > start && n <= a.length - end) this.addClassToHast(node, "highlighted")
    },
  }
}

function RulePage({ locale, id }: { locale: Locale; id: string }) {
  const t = rulesText[locale]
  const rule = getRule(id)
  if (!rule) {
    const official = findRuleId(id)
    if (official) permanentRedirect(localize(locale, `/rules/${official}`))
    notFound()
  }
  const { why, fix } = helpFor(rule)
  const example = exampleFor(rule)
  const group = ruleGroup(rule, locale)
  const places = rulePlaces(rule, locale)
  const intro = placesIntro(places, locale)
  const severities = ruleSeverities(rule)
  const note = officialNote(rule, locale)
  // Every rule has the same sections in the same order.
  const toc = (["fix", "severity", "places", "official", "related", "implementation"] as const).map((id) => ({ title: t[id], url: `#${id}`, depth: 2 }))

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
      <p className="text-lg text-fd-muted-foreground">{why[locale]}</p>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, `/rules/${rule.id}.md`)} />
      </div>
      <DocsBody>
        <h2 id="fix">{t.fix}</h2>
        <p>{fix[locale]}</p>
        {example && (
          <>
            <ServerCodeBlock lang="xml" code={example.wrong} codeblock={{ title: t.wrong }} transformers={[mark(example.wrong, example.right)]} />
            <ServerCodeBlock lang="xml" code={example.right} codeblock={{ title: t.right }} transformers={[mark(example.right, example.wrong)]} />
          </>
        )}
        <h2 id="severity">{t.severity}</h2>
        <ul>
          {severities.map((s) => (
            <li key={s.severity}>
              <strong>{t.severities[s.severity]}:</strong> {t.consequences[s.severity]}
              <br />
              {t.appliesTo} {ruleSetLabels(s.ruleSets, severities.map((x) => x.ruleSets), locale).join("; ")}
            </li>
          ))}
        </ul>
        <p>
          <Link href={localize(locale, t.readingUrl)}>{t.reading}</Link>
        </p>
        <h2 id="places">{t.places}</h2>
        {intro && <p>{intro}</p>}
        {places.length === 0 && <p>{t.wholeInvoice}</p>}
        {places.map((place, n) => (
          <div key={n} className="my-4">
            {place.name && <p className="mb-1 font-medium">{place.name}</p>}
            <dl className="not-prose grid grid-cols-[2.5rem_1fr] gap-y-1 text-sm">
              {place.paths.map(({ syntax, path }) => (
                <Fragment key={syntax}>
                  <dt className="text-fd-muted-foreground">{syntax}</dt>
                  <dd className="font-mono text-[13px] leading-6 wrap-anywhere">{path}</dd>
                </Fragment>
              ))}
            </dl>
          </div>
        ))}
        {creditNoteDifferences(rule, places, locale) && <p>{creditNoteDifferences(rule, places, locale)}</p>}
        <h2 id="official">{t.official}</h2>
        {rule.messages.map((m) => (
          <blockquote key={m} lang={messageLocale(m)}>
            <p>{m}</p>
          </blockquote>
        ))}
        {note && <p>{note}</p>}
        <h2 id="related">{t.related}</h2>
        <ul>
          {relatedRules(rule).map((r) => (
            <li key={r.id}>
              <Link href={localize(locale, `/rules/${r.id}`)} prefetch={false}>
                {ruleTitle(r, locale)}
              </Link>
            </li>
          ))}
        </ul>
        <h2 id="implementation">{t.implementation}</h2>
        <p>{t.implementationIntro}</p>
        {rule.implementations.map((i, n) => (
          <section key={n}>
            <h3>{implementationTitle(i, locale)}</h3>
            {needsRuleSets(rule, i) && (
              <p>
                {t.usedBy} {ruleSetLabels(i.ruleSets, rule.implementations.map((x) => x.ruleSets), locale).join("; ")}
              </p>
            )}
            <ServerCodeBlock lang="text" code={i.context} codeblock={{ title: t.context, className: "wrap-code" }} />
            <ServerCodeBlock lang="text" code={i.test} codeblock={{ title: t[i.kind], className: "wrap-code" }} />
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  )
}
