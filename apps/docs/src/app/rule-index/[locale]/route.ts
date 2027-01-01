import { i18n, type Locale } from "@/lib/i18n"
import { ruleIndex } from "@/lib/rule-index"

// The rules page loads this when someone pastes a report, so that the report stays in the browser.
export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/rule-index/[locale]">) {
  return Response.json(ruleIndex((await params).locale as Locale))
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
