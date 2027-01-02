import type { Folder, Root } from "fumadocs-core/page-tree"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocsLayout } from "fumadocs-ui/layouts/docs"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton, ViewOptionsPopover } from "fumadocs-ui/layouts/docs/page"
import { createRelativeLink } from "fumadocs-ui/mdx"
import type { ReactNode } from "react"
import { ApiReference } from "@/components/api-reference"
import { JsonLd } from "@/components/json-ld"
import { getMDXComponents } from "@/components/mdx"
import { SidebarItem } from "@/components/sidebar-item"
import { apiDocument, apiPath } from "@/lib/api-reference"
import { localize, type Locale } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { pageMetadata } from "@/lib/page-metadata"
import { businessRules, ruleGroups, ruleSummary, rulesText } from "@/lib/rules"
import { schemaErrorSummary, schemaText } from "@/lib/schema-error-page"
import { schemaErrors } from "@/lib/schema-errors"
import { appName, docsRoute, getPageImageUrl, gitConfig, repoUrl } from "@/lib/shared"
import { source } from "@/lib/source"
import { breadcrumbStructuredData } from "@/lib/structured-data"
import { syntaxCategories, syntaxIndexText } from "@/lib/syntax-rules"
import { LegalLinks } from "./legal-links"

interface Props {
  params: Promise<{ slug?: string[] }>
}

/** The sidebar of the rules: syntax rule subindexes, schema errors and all business rules in their groups. */
const rulesTree = (locale: Locale): Root => ({
  $id: `rules-${locale}`,
  name: rulesText[locale].breadcrumb,
  children: [
    { type: "page", name: rulesText[locale].reference, url: localize(locale, "/rules") },
    {
      type: "folder",
      $id: `${locale}-syntax`,
      name: syntaxIndexText[locale].title,
      index: { type: "page", name: syntaxIndexText[locale].title, url: localize(locale, "/rules/syntax") },
      children: syntaxCategories(locale).map((c) => ({
        type: "page",
        name: c.title,
        description: `${c.code} · ${syntaxIndexText[locale].ruleCount(c.rules.length)}`,
        url: localize(locale, `/rules/syntax/${c.slug}`),
      })),
    },
    {
      type: "folder",
      $id: `${locale}-xml-schema`,
      name: schemaText[locale].group,
      children: schemaErrors.map((e) => ({ type: "page", name: e.id, description: schemaErrorSummary(e, locale), url: localize(locale, `/rules/${e.id}`) })),
    },
    ...ruleGroups(businessRules, locale).map(
      (group): Folder => ({
        type: "folder",
        $id: `${locale}-${group.id}`,
        name: group.title,
        children: group.rules.map((r) => ({ type: "page", name: r.id, description: ruleSummary(r, locale), url: localize(locale, `/rules/${r.id}`) })),
      }),
    ),
  ],
})
const trees = { docs: (locale: Locale) => source.getPageTree(locale), rules: rulesTree }

export const areas = {
  en: { docs: ["Guides", "How to use beleglint"], rules: ["Rules", "What each rule means"] },
  de: { docs: ["Anleitungen", "So benutzt du beleglint"], rules: ["Regeln", "Was jede Regel bedeutet"] },
} as const
const icons = { docs: "M8 4.5C6.5 3.3 4.5 3 2 3v9.5c2.5 0 4.5.3 6 1.5 1.5-1.2 3.5-1.5 6-1.5V3c-2.5 0-4.5.3-6 1.5Zm0 0V14", rules: "M6.5 4H14M6.5 8H14M6.5 12H14M2 4l1 1 1.5-2M2 8l1 1 1.5-2M2 12l1 1 1.5-2" }

/** The layout of the guides and of the rules, with a switch between the two above the sidebar. */
export function SidebarLayout({ area, locale, children }: { area: keyof typeof icons; locale: Locale; children: ReactNode }) {
  const { links, ...options } = baseOptions(locale)
  return (
    <DocsLayout
      tree={trees[area](locale)}
      {...options}
      // Only the icons: the other links of the header lead away from here or repeat the switch.
      links={links?.filter((item) => item.type === "icon")}
      tabs={(["docs", "rules"] as const).map((name) => ({
        url: localize(locale, `/${name}`),
        title: areas[locale][name][0],
        description: areas[locale][name][1],
        icon: (
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-full text-fd-primary" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
            <path d={icons[name]} />
          </svg>
        ),
      }))}
      sidebar={{ components: { Item: SidebarItem }, footer: <LegalLinks locale={locale} className="px-2 py-1.5 text-xs text-fd-muted-foreground" /> }}
    >
      {children}
    </DocsLayout>
  )
}

const guidePath = (page: { slugs: string[] }) => [docsRoute, ...page.slugs].join("/")

export const docsPage = (locale: Locale) => ({
  async Page({ params }: Props) {
    const page = source.getPage((await params).slug, locale)
    if (!page) notFound()

    const { body: MDX, toc } = await page.data.load()
    const markdownUrl = `${page.url}.md`

    return (
      <DocsPage toc={toc} full={page.data.full}>
        <JsonLd data={breadcrumbStructuredData(locale, [{ name: areas[locale].docs[0], path: docsRoute }, ...(page.slugs.length ? [{ name: page.data.title, path: guidePath(page) }] : [])])} />
        <DocsTitle>{page.data.title}</DocsTitle>
        <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
        <div className="flex flex-row gap-2 items-center border-b pb-6">
          <MarkdownCopyButton markdownUrl={markdownUrl} />
          <ViewOptionsPopover markdownUrl={markdownUrl} githubUrl={`${repoUrl}/blob/${gitConfig.branch}/apps/docs/content/docs/${encodeURI(page.path)}`} />
        </div>
        <DocsBody>
          {/* `a` allows links to other pages with relative file paths. */}
          <MDX components={getMDXComponents({ a: createRelativeLink(source, page), ApiReference: () => <ApiReference payload={{ bundled: apiDocument(locale) }} operations={[{ path: apiPath, method: "post" }]} showTitle showDescription /> })} />
        </DocsBody>
      </DocsPage>
    )
  },

  generateStaticParams: () => source.getPages(locale).map((page) => ({ slug: page.slugs })),

  async generateMetadata({ params }: Props): Promise<Metadata> {
    const page = source.getPage((await params).slug, locale)
    if (!page) notFound()
    const title = page.data.metaTitle ?? page.data.title
    return {
      // The name of the website is not added to a title that has it already.
      title: title.includes(appName) ? { absolute: title } : title,
      description: page.data.description,
      ...pageMetadata(locale, guidePath(page), { type: "article", picture: { url: getPageImageUrl(locale, page).url, alt: title } }),
    }
  },
})
