import Link from "next/link"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { JsonLd } from "@/components/json-ld"
import { localize, type Locale } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { rulesText, ruleSummary } from "@/lib/rules"
import { zugferdNotice } from "@/lib/shared"
import { breadcrumbStructuredData } from "@/lib/structured-data"
import {
  getSyntaxCategory,
  syntaxCategories,
  syntaxCategorySlugs,
  syntaxFamilies,
  syntaxIndexText,
} from "@/lib/syntax-rules"

export function RuleList({ locale, entries }: { locale: Locale; entries: ReadonlyArray<readonly [id: string, summary: string]> }) {
  return (
    <dl className="not-prose">
      {entries.map(([id, summary]) => (
        <div key={id} className="grid gap-x-6 border-b py-2.5 sm:grid-cols-[13rem_1fr]">
          <dt>
            <Link href={localize(locale, `/rules/${id}`)} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4 wrap-anywhere">
              {id}
            </Link>
          </dt>
          <dd className="text-sm text-fd-muted-foreground wrap-anywhere">{summary}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Compact list of all syntax subindexes, embedded on /rules so every syntax rule is two clicks from the main directory. */
export function SyntaxDirectoryList({ locale }: { locale: Locale }) {
  const t = syntaxIndexText[locale]
  const categories = syntaxCategories(locale)
  return (
    <dl className="not-prose">
      {categories.map((category) => (
        <div key={category.slug} className="grid gap-x-6 border-b py-2.5 sm:grid-cols-[17rem_1fr]">
          <dt>
            <Link href={localize(locale, `/rules/syntax/${category.slug}`)} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4 wrap-anywhere">
              {category.title}
            </Link>
          </dt>
          <dd className="text-sm text-fd-muted-foreground">
            {t.categorySummary(category.rules.length, category.range, category.description)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

const hubCrumbs = (locale: Locale) => [
  { name: rulesText[locale].reference, path: "/rules" },
  { name: syntaxIndexText[locale].title, path: "/rules/syntax" },
]

export const syntaxHubMetadata = (locale: Locale): Metadata => ({
  title: syntaxIndexText[locale].title,
  description: syntaxIndexText[locale].metaDescription,
  ...pageMetadata(locale, "/rules/syntax"),
})

export function SyntaxHubPage({ locale }: { locale: Locale }) {
  const t = syntaxIndexText[locale]
  const families = syntaxFamilies(locale)
  return (
    <DocsPage toc={families.map((f) => ({ title: f.title, url: `#${f.id}`, depth: 2 }))} breadcrumb={{ enabled: false }}>
      <JsonLd data={breadcrumbStructuredData(locale, hubCrumbs(locale))} />
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-fd-muted-foreground">
        <Link href={localize(locale, "/rules")} className="transition-colors hover:text-fd-foreground">
          {rulesText[locale].reference}
        </Link>
      </p>
      <DocsTitle>{t.title}</DocsTitle>
      <DocsDescription className="mb-0">{t.description}</DocsDescription>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, "/rules/syntax.md")} />
      </div>
      <DocsBody>
        {families.map((family) => (
          <section key={family.id}>
            <h2 id={family.id}>
              {family.title}{" "}
              <span className="text-base font-normal text-fd-muted-foreground">({family.count.toLocaleString(locale)})</span>
            </h2>
            <p>{family.description}</p>
            <dl className="not-prose">
              {family.categories.map((category) => (
                <div key={category.slug} className="grid gap-x-6 border-b py-3 sm:grid-cols-[17rem_1fr]">
                  <dt>
                    <Link href={localize(locale, `/rules/syntax/${category.slug}`)} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4 wrap-anywhere">
                      {category.title}
                    </Link>
                  </dt>
                  <dd className="text-sm text-fd-muted-foreground">
                    <p>{t.categorySummary(category.rules.length, category.range, category.description)}</p>
                    {category.sections.length > 1 && (
                      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                        {category.sections.map((section) => (
                          <Link
                            key={section.id}
                            href={localize(locale, `/rules/syntax/${category.slug}#${section.id}`)}
                            prefetch={false}
                            className="underline decoration-fd-border underline-offset-4 transition-colors hover:text-fd-foreground hover:decoration-fd-foreground"
                          >
                            {section.title} ({section.rules.length.toLocaleString(locale)})
                          </Link>
                        ))}
                      </p>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="text-sm text-fd-muted-foreground">{zugferdNotice[locale]}</p>
      </DocsBody>
    </DocsPage>
  )
}

interface CategoryProps {
  params: Promise<{ group: string }>
}

export const syntaxCategoryPage = (locale: Locale) => ({
  Page: async ({ params }: CategoryProps) => <SyntaxCategoryPage locale={locale} slug={(await params).group} />,

  generateStaticParams: () => syntaxCategorySlugs.map((group) => ({ group })),

  async generateMetadata({ params }: CategoryProps): Promise<Metadata> {
    const category = getSyntaxCategory((await params).group, locale)
    if (!category) return {}
    const t = syntaxIndexText[locale]
    return {
      title: `${category.title} (${category.code})`,
      description: t.categorySummary(category.rules.length, category.range, category.description),
      ...pageMetadata(locale, `/rules/syntax/${category.slug}`),
    }
  },
})

function SyntaxCategoryPage({ locale, slug }: { locale: Locale; slug: string }) {
  const category = getSyntaxCategory(slug, locale)
  if (!category) notFound()
  const t = syntaxIndexText[locale]
  const multi = category.sections.length > 1
  const toc = multi ? category.sections.map((s) => ({ title: s.title, url: `#${s.id}`, depth: 2 })) : []

  return (
    <DocsPage toc={toc} breadcrumb={{ enabled: false }}>
      <JsonLd data={breadcrumbStructuredData(locale, [...hubCrumbs(locale), { name: category.title, path: `/rules/syntax/${category.slug}` }])} />
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-fd-muted-foreground">
        <Link href={localize(locale, "/rules")} className="transition-colors hover:text-fd-foreground">
          {rulesText[locale].reference}
        </Link>
        <span aria-hidden="true">/</span>
        <Link href={localize(locale, "/rules/syntax")} className="transition-colors hover:text-fd-foreground">
          {t.title}
        </Link>
      </p>
      <DocsTitle>{category.title}</DocsTitle>
      <DocsDescription className="mb-0">{t.categorySummary(category.rules.length, category.range, category.description)}</DocsDescription>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, `/rules/syntax/${category.slug}.md`)} />
      </div>
      <DocsBody>
        {multi ? (
          <>
            <nav aria-label={t.sectionsLabel} className="not-prose mb-6 flex flex-wrap gap-x-4 gap-y-1.5 border-b pb-4 text-sm">
              {category.sections.map((section) => (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  className="text-fd-primary underline underline-offset-4 transition-colors hover:text-fd-foreground"
                >
                  {section.title}{" "}
                  <span className="text-fd-muted-foreground">({section.rules.length.toLocaleString(locale)})</span>
                </a>
              ))}
            </nav>
            {category.sections.map((section) => (
              <section key={section.id}>
                <h2 id={section.id}>
                  {section.title}{" "}
                  <span className="text-base font-normal text-fd-muted-foreground">({section.rules.length.toLocaleString(locale)})</span>
                </h2>
                <RuleList locale={locale} entries={section.rules.map((r) => [r.id, ruleSummary(r, locale)])} />
              </section>
            ))}
          </>
        ) : (
          <RuleList locale={locale} entries={category.rules.map((r) => [r.id, ruleSummary(r, locale)])} />
        )}
        <p className="text-sm text-fd-muted-foreground">{zugferdNotice[locale]}</p>
      </DocsBody>
    </DocsPage>
  )
}
