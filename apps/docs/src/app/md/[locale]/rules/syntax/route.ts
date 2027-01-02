import { i18n, type Locale } from "@/lib/i18n"
import { markdown } from "@/lib/markdown"
import { syntaxHubMarkdown } from "@/lib/syntax-rules"

export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules/syntax">) {
  const { locale } = await params
  return markdown(syntaxHubMarkdown(locale as Locale))
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
