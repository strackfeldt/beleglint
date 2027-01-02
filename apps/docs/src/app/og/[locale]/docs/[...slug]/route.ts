import { notFound } from "next/navigation"
import { i18n, type Locale } from "@/lib/i18n"
import { ogImage } from "@/lib/og-image"
import { getPageImageUrl } from "@/lib/shared"
import { source } from "@/lib/source"
import { areas } from "@/site/docs"

export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/og/[locale]/docs/[...slug]">) {
  const { locale, slug } = (await params) as { locale: Locale; slug: string[] }
  const page = source.getPage(slug.slice(0, -1), locale)
  if (!page) notFound()
  return ogImage(page.data.metaTitle ?? page.data.title, areas[locale].docs[0])
}

export const generateStaticParams = () => i18n.languages.flatMap((locale) => source.getPages(locale).map((page) => ({ locale, slug: getPageImageUrl(locale, page).segments })))
