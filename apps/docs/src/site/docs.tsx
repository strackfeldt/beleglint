import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocsLayout } from "fumadocs-ui/layouts/docs"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton, ViewOptionsPopover } from "fumadocs-ui/layouts/docs/page"
import { createRelativeLink } from "fumadocs-ui/mdx"
import type { ReactNode } from "react"
import { getMDXComponents } from "@/components/mdx"
import { alternates, i18n, type Locale } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { docsRoute, getPageImageUrl, gitConfig, repoUrl } from "@/lib/shared"
import { source } from "@/lib/source"
import { LegalLinks } from "./legal-links"

interface Props {
  params: Promise<{ slug?: string[] }>
}

/** The layout of the guides and of the rule reference. */
export function SidebarLayout({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <DocsLayout tree={source.getPageTree(locale)} {...baseOptions(locale)} sidebar={{ footer: <LegalLinks locale={locale} className="px-2 py-1.5 text-xs text-fd-muted-foreground" /> }}>
      {children}
    </DocsLayout>
  )
}

export const docsPage = (locale: Locale) => ({
  async Page({ params }: Props) {
    const page = source.getPage((await params).slug, locale)
    if (!page) notFound()

    const { body: MDX, toc } = await page.data.load()
    const markdownUrl = `${page.url}.md`
    // Fumadocs leaves the language out of `path`.
    const file = locale === i18n.defaultLanguage ? page.path : page.path.replace(/\.mdx$/, `.${locale}.mdx`)

    return (
      <DocsPage toc={toc} full={page.data.full}>
        <DocsTitle>{page.data.title}</DocsTitle>
        <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
        <div className="flex flex-row gap-2 items-center border-b pb-6">
          <MarkdownCopyButton markdownUrl={markdownUrl} />
          <ViewOptionsPopover markdownUrl={markdownUrl} githubUrl={`${repoUrl}/blob/${gitConfig.branch}/apps/docs/content/docs/${encodeURI(file)}`} />
        </div>
        <DocsBody>
          {/* `a` allows links to other pages with relative file paths. */}
          <MDX components={getMDXComponents({ a: createRelativeLink(source, page) })} />
        </DocsBody>
      </DocsPage>
    )
  },

  generateStaticParams: () => source.getPages(locale).map((page) => ({ slug: page.slugs })),

  async generateMetadata({ params }: Props): Promise<Metadata> {
    const page = source.getPage((await params).slug, locale)
    if (!page) notFound()
    return {
      title: page.data.title,
      description: page.data.description,
      alternates: alternates(locale, [docsRoute, ...page.slugs].join("/")),
      openGraph: { images: getPageImageUrl(locale, page).url },
    }
  },
})
