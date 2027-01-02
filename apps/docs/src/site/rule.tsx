import { Fragment } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound, permanentRedirect } from "next/navigation"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { DocsBody, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { JsonLd } from "@/components/json-ld"
import { localize, type Locale } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import {
  businessRules, creditNoteDifferences, examplesFor, findRuleId, getRule, helpFor, implementationTitle, isOnlyPeppol, isSyntaxRule, messageLocale, needsRuleSets, officialNote, officialPeppol, relatedRules, retiredRules, ruleGroup,
  placesIntro, rulePlaces, ruleSetLabels, ruleSeverities, ruleStandard, rulesText, ruleTitle,
} from "@/lib/rules"
import { ruleVersions } from "@/lib/rule-changes"
import { findSchemaError, schemaErrors } from "@/lib/schema-errors"
import { breadcrumbStructuredData } from "@/lib/structured-data"
import { syntaxIndexText, syntaxRuleLocation } from "@/lib/syntax-rules"
import { RetiredRulePage, retiredMetadata } from "./retired-rule"
import { Feedback, RuleChanges } from "./rule-changes"
import { ExampleTabs } from "./rule-example"
import { SchemaErrorPage, schemaErrorMetadata } from "./schema-error"

interface Props {
  params: Promise<{ id: string }>
}

export const rulePage = (locale: Locale) => ({
  Page: async ({ params }: Props) => <RulePage locale={locale} id={(await params).id} />,

  // Business rules are built ahead; the syntax rules render on their first visit.
  generateStaticParams: () => [...[...schemaErrors, ...businessRules].map(({ id }) => id), ...retiredRules].map((id) => ({ id })),

  async generateMetadata({ params }: Props): Promise<Metadata> {
    const { id } = await params
    const schemaError = findSchemaError(id)
    if (schemaError) return schemaErrorMetadata(schemaError, locale)
    if (retiredRules.includes(id)) return retiredMetadata(id, locale)
    const rule = getRule(id)
    if (!rule) return {}
    return {
      title: `${ruleTitle(rule, locale)} (${ruleStandard(rule)})`,
      description: helpFor(rule).why[locale],
      ...pageMetadata(locale, `/rules/${rule.id}`),
    }
  },
})

function RulePage({ locale, id }: { locale: Locale; id: string }) {
  const t = rulesText[locale]
  const schemaError = findSchemaError(id)
  if (schemaError && schemaError.id !== id) permanentRedirect(localize(locale, `/rules/${schemaError.id}`))
  if (schemaError) return <SchemaErrorPage locale={locale} error={schemaError} />
  if (retiredRules.includes(id)) return <RetiredRulePage locale={locale} id={id} />
  const rule = getRule(id)
  if (!rule) {
    // The ID that beleglint gives all schema errors.
    if (id.toUpperCase() === "XSD") permanentRedirect(`${localize(locale, "/rules")}#xml-schema`)
    const official = findRuleId(id)
    if (official) permanentRedirect(localize(locale, `/rules/${official}`))
    notFound()
  }
  const { why, fix } = helpFor(rule)
  const group = ruleGroup(rule, locale)
  const syntaxLoc = isSyntaxRule(rule) ? syntaxRuleLocation(rule.id, locale) : undefined
  const places = rulePlaces(rule, locale)
  const intro = placesIntro(places, locale)
  const severities = ruleSeverities(rule)
  const note = officialNote(rule, locale)
  const peppol = officialPeppol(rule, locale)
  // Every rule has the same sections in the same order.
  const toc = (["fix", "severity", "places", "official", "related", "implementation", "changes"] as const).map((id) => ({ title: t[id], url: `#${id}`, depth: 2 }))

  return (
    <DocsPage toc={toc} breadcrumb={{ enabled: false }}>
      <JsonLd
        data={breadcrumbStructuredData(locale, [
          { name: t.reference, path: "/rules" },
          ...(syntaxLoc ? [{ name: syntaxIndexText[locale].title, path: "/rules/syntax" }, { name: syntaxLoc.categoryTitle, path: `/rules/syntax/${syntaxLoc.slug}` }] : []),
          { name: ruleTitle(rule, locale), path: `/rules/${rule.id}` },
        ])}
      />
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-fd-muted-foreground">
        <Link href={localize(locale, "/rules")} className="transition-colors hover:text-fd-foreground">
          {t.reference}
        </Link>
        <span aria-hidden="true">/</span>
        {syntaxLoc ? (
          <>
            <Link href={localize(locale, "/rules/syntax")} className="transition-colors hover:text-fd-foreground">
              {syntaxIndexText[locale].title}
            </Link>
            <span aria-hidden="true">/</span>
            <Link href={syntaxLoc.url} className="transition-colors hover:text-fd-foreground">
              {syntaxLoc.categoryTitle}
            </Link>
          </>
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
        <ExampleTabs examples={examplesFor(rule)} locale={locale} />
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
        {peppol && (
          <p>
            {peppol.text} <a href={peppol.url}>{peppol.label}</a>
          </p>
        )}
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
        {isOnlyPeppol(rule) ? (
          <p>
            {t.officialTest} <Link href={localize(locale, t.officialTestUrl)}>{t.officialTestLink}</Link>
          </p>
        ) : (
          <p>{t.implementationIntro}</p>
        )}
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
        <h2 id="changes">{t.changes}</h2>
        <p>{ruleVersions(rule, locale)}</p>
        <RuleChanges id={rule.id} locale={locale} />
        <Feedback id={rule.id} locale={locale} />
      </DocsBody>
    </DocsPage>
  )
}
