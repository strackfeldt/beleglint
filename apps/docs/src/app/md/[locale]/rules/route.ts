import { i18n, type Locale } from "@/lib/i18n"
import { rulesIndexMarkdown } from "@/lib/rules"

export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules">) {
  const { locale } = await params
  return new Response(rulesIndexMarkdown(locale as Locale), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
