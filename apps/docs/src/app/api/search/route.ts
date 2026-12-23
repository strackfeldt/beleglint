import { createI18nSearchAPI, type AdvancedIndex } from "fumadocs-core/search/server"
import { i18n, localize } from "@/lib/i18n"
import { source } from "@/lib/source"
import { businessRules, ruleSummary, rulesText } from "@/lib/rules"
import { ruleFixes } from "@/lib/rule-fixes"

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
      ...i18n.languages.flatMap((locale) =>
        businessRules.map((r) => ({
          id: localize(locale, `/rules/${r.id}`),
          locale,
          url: localize(locale, `/rules/${r.id}`),
          title: r.id,
          breadcrumbs: [rulesText[locale].breadcrumb],
          structuredData: {
            headings: [],
            contents: [...new Set([ruleSummary(r, locale), ...r.messages, ...(ruleFixes[r.id] ? [ruleFixes[r.id]!.why[locale]] : [])])].map((content) => ({ heading: undefined, content })),
          },
        })),
      ),
    ].map(safeIndex),
})
