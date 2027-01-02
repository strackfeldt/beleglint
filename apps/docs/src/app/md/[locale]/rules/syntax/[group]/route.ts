import { i18n, type Locale } from "@/lib/i18n"
import { markdown, markdownNotFound } from "@/lib/markdown"
import { getSyntaxCategory, syntaxCategoryMarkdown, syntaxCategorySlugs } from "@/lib/syntax-rules"

export const revalidate = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules/syntax/[group]">) {
  const { locale, group } = await params
  const category = i18n.languages.includes(locale as Locale) ? getSyntaxCategory(group, locale as Locale) : undefined
  return category ? markdown(syntaxCategoryMarkdown(category, locale as Locale)) : markdownNotFound()
}

export const generateStaticParams = () => i18n.languages.flatMap((locale) => syntaxCategorySlugs.map((group) => ({ locale, group })))
