import Link from "next/link"
import type { Metadata } from "next"
import { DocsBody, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { JsonLd } from "@/components/json-ld"
import { localize, type Locale } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { rulesText } from "@/lib/rules"
import { schemaErrorCauses, schemaErrorTitle, schemaText } from "@/lib/schema-error-page"
import { schemaErrors, type SchemaError } from "@/lib/schema-errors"
import { breadcrumbStructuredData } from "@/lib/structured-data"
import { Feedback } from "./rule-changes"
import { ExampleBlocks } from "./rule-example"

export const schemaErrorMetadata = (error: SchemaError, locale: Locale): Metadata => ({
  title: `${schemaErrorTitle(error, locale)} (XML Schema)`,
  description: error.why[locale],
  ...pageMetadata(locale, `/rules/${error.id}`),
})

/** The page about a kind of XML Schema error, with the sections of a rule page. */
export function SchemaErrorPage({ locale, error }: { locale: Locale; error: SchemaError }) {
  const [t, s] = [rulesText[locale], schemaText[locale]]
  const titles = { fix: t.fix, severity: t.severity, places: t.places, official: s.official, related: t.related }
  return (
    <DocsPage toc={Object.entries(titles).map(([id, title]) => ({ title, url: `#${id}`, depth: 2 }))} breadcrumb={{ enabled: false }}>
      <JsonLd data={breadcrumbStructuredData(locale, [{ name: t.reference, path: "/rules" }, { name: schemaErrorTitle(error, locale), path: `/rules/${error.id}` }])} />
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-fd-muted-foreground">
        <Link href={localize(locale, "/rules")} className="transition-colors hover:text-fd-foreground">
          {t.reference}
        </Link>
        <span aria-hidden="true">/</span>
        <Link href={`${localize(locale, "/rules")}#xml-schema`} className="transition-colors hover:text-fd-foreground">
          {s.group}
        </Link>
      </p>
      <DocsTitle className="wrap-anywhere">{schemaErrorTitle(error, locale)}</DocsTitle>
      <p className="text-lg text-fd-muted-foreground">{error.why[locale]}</p>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, `/rules/${error.id}.md`)} />
      </div>
      <DocsBody>
        <h2 id="fix">{titles.fix}</h2>
        <p>{error.fix[locale]}</p>
        <p>{s.invoicingSoftware}</p>
        {schemaErrorCauses(error, locale).map((cause) => (
          <section key={cause.title}>
            <h3>{cause.title}</h3>
            <ExampleBlocks example={cause} locale={locale} />
          </section>
        ))}
        <h2 id="severity">{titles.severity}</h2>
        <ul>
          <li>
            <strong>{t.severities.error}:</strong> {s.consequence}
            <br />
            {t.appliesTo} {s.appliesTo}
          </li>
        </ul>
        <p>
          <Link href={localize(locale, t.readingUrl)}>{t.reading}</Link>
        </p>
        <h2 id="places">{titles.places}</h2>
        <p>{s.place}</p>
        <h2 id="official">{titles.official}</h2>
        <p>beleglint:</p>
        <blockquote lang="en">
          <p>{error.messages.beleglint}</p>
        </blockquote>
        <p>{s.java}</p>
        {(["en", "de"] as const).map((lang) => (
          <blockquote key={lang} lang={lang}>
            <p>{error.messages.java[lang]}</p>
          </blockquote>
        ))}
        {error.also.length > 0 && (
          <p>
            {s.also} {error.also.join(", ")}
          </p>
        )}
        <h2 id="related">{titles.related}</h2>
        <ul>
          {schemaErrors.filter((e) => e !== error).map((e) => (
            <li key={e.id}>
              <Link href={localize(locale, `/rules/${e.id}`)} prefetch={false}>
                {schemaErrorTitle(e, locale)}
              </Link>
            </li>
          ))}
        </ul>
        <Feedback id={error.id} locale={locale} />
      </DocsBody>
    </DocsPage>
  )
}
