import { homeMarkdown } from "@/lib/home"
import { i18n, type Locale } from "@/lib/i18n"
import { markdown } from "@/lib/markdown"

export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]">) {
  return markdown(homeMarkdown((await params).locale as Locale))
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
