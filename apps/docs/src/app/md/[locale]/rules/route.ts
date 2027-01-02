import { i18n, type Locale } from "@/lib/i18n"
import { markdown } from "@/lib/markdown"
import { rulesIndexMarkdown } from "@/lib/rules"
import { schemaErrorList, schemaText } from "@/lib/schema-error-page"

export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules">) {
  const { locale } = await params
  const schemaErrors = [`## ${schemaText[locale as Locale].group}`, schemaText[locale as Locale].intro, schemaErrorList(locale as Locale)].join("\n\n")
  return markdown(rulesIndexMarkdown(locale as Locale, schemaErrors))
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
