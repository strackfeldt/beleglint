import { createI18nSearchAPI, type AdvancedIndex } from "fumadocs-core/search/server"
import { i18n, localize } from "@/lib/i18n"
import { source } from "@/lib/source"
import { schemaErrorSummary, schemaText } from "@/lib/schema-error-page"
import { schemaErrors } from "@/lib/schema-errors"
import { businessRules, helpFor, ruleSummary, rulesText } from "@/lib/rules"
import { syntaxCategories, syntaxIndexText } from "@/lib/syntax-rules"

// zbsearch 4.0.4 crashes on the word "constructor" (it looks words up in plain objects), and with it
// every search that starts the same way, such as "BR-CO-16".
const safe = (text: string) => text.replace(/\bconstructor\b/gi, "constructors")

const safeIndex = <T extends AdvancedIndex>(index: T): T => ({
  ...index,
  title: safe(index.title),
  ...(index.description ? { description: safe(index.description) } : {}),
  structuredData: {
    headings: index.structuredData.headings.map((h) => ({ ...h, content: safe(h.content) })),
    contents: index.structuredData.contents.map((c) => ({ ...c, content: safe(c.content) })),
  },
})

export const { GET } = createI18nSearchAPI("advanced", {
  i18n,
  indexes: async () =>
    [
      ...(await Promise.all(
        i18n.languages.flatMap((locale) =>
          source.getPages(locale).map(async (page) => {
            const { structuredData } = page.data
            return {
              id: page.url,
              locale,
              url: page.url,
              title: page.data.title,
              ...(page.data.description ? { description: page.data.description } : {}),
              structuredData: (typeof structuredData === "function" ? await structuredData() : structuredData) ?? { headings: [], contents: [] },
            }
          }),
        ),
      )),
      ...i18n.languages.map((locale) => ({
        id: localize(locale, "/rules/syntax"),
        locale,
        url: localize(locale, "/rules/syntax"),
        title: syntaxIndexText[locale].title,
        breadcrumbs: [rulesText[locale].breadcrumb],
        structuredData: { headings: [], contents: [syntaxIndexText[locale].description].map((content) => ({ heading: undefined, content })) },
      })),
      ...i18n.languages.flatMap((locale) =>
        syntaxCategories(locale).map((c) => ({
          id: localize(locale, `/rules/syntax/${c.slug}`),
          locale,
          url: localize(locale, `/rules/syntax/${c.slug}`),
          title: c.title,
          breadcrumbs: [rulesText[locale].breadcrumb, syntaxIndexText[locale].title],
          structuredData: {
            headings: c.sections.length > 1 ? c.sections.map((s) => ({ id: s.id, content: s.title })) : [],
            contents: [c.code, c.range, c.description].map((content) => ({ heading: undefined, content })),
          },
        })),
      ),
      // Reports call all XML Schema errors XSD.
      ...i18n.languages.map((locale) => ({
        id: localize(locale, "/rules/XSD"),
        locale,
        url: localize(locale, "/rules#xml-schema"),
        title: "XSD",
        breadcrumbs: [rulesText[locale].breadcrumb],
        structuredData: { headings: [], contents: [schemaText[locale].group, schemaText[locale].intro].map((content) => ({ heading: undefined, content })) },
      })),
      ...i18n.languages.flatMap((locale) =>
        schemaErrors.map((e) => ({
          id: localize(locale, `/rules/${e.id}`),
          locale,
          url: localize(locale, `/rules/${e.id}`),
          title: e.id,
          breadcrumbs: [schemaText[locale].group],
          structuredData: {
            headings: [],
            contents: [schemaErrorSummary(e, locale), e.why[locale], e.fix[locale], ...e.also, e.messages.beleglint, e.messages.java.en, e.messages.java.de].map((content) => ({ heading: undefined, content })),
          },
        })),
      ),
      ...i18n.languages.flatMap((locale) =>
        businessRules.map((r) => ({
          id: localize(locale, `/rules/${r.id}`),
          locale,
          url: localize(locale, `/rules/${r.id}`),
          title: r.id,
          breadcrumbs: [rulesText[locale].breadcrumb],
          structuredData: {
            headings: [],
            contents: [...new Set([ruleSummary(r, locale), helpFor(r).why[locale], helpFor(r).fix[locale], ...r.messages])].map((content) => ({ heading: undefined, content })),
          },
        })),
      ),
    ].map(safeIndex),
})
