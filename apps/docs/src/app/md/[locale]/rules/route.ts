import { i18n, localize, type Locale } from "@/lib/i18n"
import { markdown } from "@/lib/markdown"
import { rulesIndexMarkdown } from "@/lib/rules"
import { schemaErrorList, schemaText } from "@/lib/schema-error-page"
import { syntaxCategories, syntaxIndexText } from "@/lib/syntax-rules"

export const revalidate = false
export const dynamicParams = false

export async function GET(_req: Request, { params }: RouteContext<"/md/[locale]/rules">) {
  const locale = (await params).locale as Locale
  const t = syntaxIndexText[locale]
  const syntaxSection = [
    `## ${t.title}`,
    `${t.directoryIntro} [${t.allLink}](${localize(locale, "/rules/syntax.md")}).`,
    syntaxCategories(locale)
      .map((c) => `- [${c.title}](${localize(locale, `/rules/syntax/${c.slug}`)}.md): ${t.categorySummary(c.rules.length, c.range, c.description)}`)
      .join("\n"),
  ].join("\n\n")
  const schemaErrors = [`## ${schemaText[locale].group}`, schemaText[locale].intro, schemaErrorList(locale)].join("\n\n")
  return markdown(rulesIndexMarkdown(locale, `${syntaxSection}\n\n${schemaErrors}`))
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
