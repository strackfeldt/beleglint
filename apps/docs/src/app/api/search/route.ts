import { createSearchAPI, type AdvancedIndex } from "fumadocs-core/search/server"
import { source } from "@/lib/source"
import { businessRules } from "@/lib/rules"
import { ruleFixes } from "@/lib/rule-fixes"

// zbsearch 4.0.4 crashes on the word "constructor" (it looks words up in plain objects), and with it
// every search that starts the same way, such as "BR-CO-16".
const safe = (text: string) => text.replace(/\bconstructor\b/gi, "constructors")

const safeIndex = (index: AdvancedIndex): AdvancedIndex => ({
  ...index,
  title: safe(index.title),
  ...(index.description ? { description: safe(index.description) } : {}),
  structuredData: {
    headings: index.structuredData.headings.map((h) => ({ ...h, content: safe(h.content) })),
    contents: index.structuredData.contents.map((c) => ({ ...c, content: safe(c.content) })),
  },
})

export const { GET } = createSearchAPI("advanced", {
  indexes: async () =>
    [
    ...(await Promise.all(
      source.getPages().map(async (page): Promise<AdvancedIndex> => {
        const { structuredData } = page.data
        return {
          id: page.url,
          url: page.url,
          title: page.data.title,
          ...(page.data.description ? { description: page.data.description } : {}),
          structuredData: (typeof structuredData === "function" ? await structuredData() : structuredData) ?? { headings: [], contents: [] },
        }
      }),
    )),
    ...businessRules.map((r): AdvancedIndex => ({
      id: `/rules/${r.id}`,
      url: `/rules/${r.id}`,
      title: r.id,
      breadcrumbs: ["Rules"],
      structuredData: { headings: [], contents: [...r.messages, ...(ruleFixes[r.id] ? [ruleFixes[r.id]!.why] : [])].map((content) => ({ heading: undefined, content })) },
    })),
  ].map(safeIndex),
})
