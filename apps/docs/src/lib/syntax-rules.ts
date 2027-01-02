// Bound syntax rule catalog and copy for the website and Markdown routes.
import { localize, type Locale } from "./i18n"
import { rules, rulesText, ruleSummary, syncedAt, type Rule } from "./rules"
import { buildSyntaxCatalog, syntaxCategorySlugs, type SyntaxCategory, type SyntaxFamily, type SyntaxSection } from "./syntax-categories"

export { syntaxCategorySlugs, type SyntaxCategory, type SyntaxFamily, type SyntaxSection }

const catalog = buildSyntaxCatalog(rules)
export const { syntaxRules, syntaxCategories, getSyntaxCategory, syntaxFamilies, syntaxRuleLocation } = catalog

export const syntaxIndexText = {
  en: {
    title: "Syntax rules",
    allLink: "Overview by format",
    metaDescription: `All ${syntaxRules.length.toLocaleString("en")} syntax rules of UBL, CII, ZUGFeRD and Peppol in beleglint, grouped by format and kind.`,
    description: `The ${syntaxRules.length.toLocaleString("en")} syntax rules of UBL, CII, ZUGFeRD and Peppol (as of ${syncedAt.slice(0, 10)}). They check which elements, attributes, counts and codes are allowed.`,
    directoryIntro: `The ${syntaxRules.length.toLocaleString("en")} syntax rules check which elements, attributes, counts and codes are allowed in UBL, CII, ZUGFeRD and Peppol.`,
    sectionsLabel: "Sections in this category",
    ruleCount: (n: number) => `${n.toLocaleString("en")} rules`,
    categorySummary: (count: number, range: string, desc: string) => `${count.toLocaleString("en")} rules (${range}). ${desc}`,
  },
  de: {
    title: "Syntaxregeln",
    allLink: "Übersicht nach Format",
    metaDescription: `Alle ${syntaxRules.length.toLocaleString("de")} Syntaxregeln aus UBL, CII, ZUGFeRD und Peppol in beleglint, geordnet nach Format und Art.`,
    description: `Die ${syntaxRules.length.toLocaleString("de")} Syntaxregeln aus UBL, CII, ZUGFeRD und Peppol (Stand ${syncedAt.slice(0, 10)}). Sie prüfen, welche Elemente, Attribute, Häufigkeiten und Codes erlaubt sind.`,
    directoryIntro: `Die ${syntaxRules.length.toLocaleString("de")} Syntaxregeln prüfen, welche Elemente, Attribute, Häufigkeiten und Codes in UBL, CII, ZUGFeRD und Peppol erlaubt sind.`,
    sectionsLabel: "Abschnitte in dieser Kategorie",
    ruleCount: (n: number) => `${n.toLocaleString("de")} Regeln`,
    categorySummary: (count: number, range: string, desc: string) => `${count.toLocaleString("de")} Regeln (${range}). ${desc}`,
  },
}

/** Markdown version of /rules/syntax. */
export const syntaxHubMarkdown = (locale: Locale) => {
  const t = syntaxIndexText[locale]
  return (
    [
      `# ${t.title}`,
      t.description,
      ...syntaxFamilies(locale).flatMap((family) => [
        `## ${family.title} (${t.ruleCount(family.count)})`,
        family.description,
        family.categories
          .map((c) => `- [${c.title}](${localize(locale, `/rules/syntax/${c.slug}`)}.md) (${t.ruleCount(c.rules.length)}, ${c.range}): ${c.description}`)
          .join("\n"),
      ]),
    ].join("\n\n") + "\n"
  )
}

/** Markdown version of /rules/syntax/[group]. */
export const syntaxCategoryMarkdown = (category: SyntaxCategory, locale: Locale) => {
  const t = syntaxIndexText[locale]
  const intro = t.categorySummary(category.rules.length, category.range, category.description)
  const formatRules = (list: ReadonlyArray<Rule>) =>
    list.map((r) => `- [${r.id}](${localize(locale, `/rules/${r.id}`)}.md): ${ruleSummary(r, locale)}`).join("\n")
  const body =
    category.sections.length > 1
      ? category.sections.flatMap((s) => [`## ${s.title} (${t.ruleCount(s.rules.length)})`, formatRules(s.rules)])
      : [formatRules(category.rules)]
  return [`# ${category.title}`, intro, `[${rulesText[locale].reference}](${localize(locale, "/rules.md")}) · [${t.title}](${localize(locale, "/rules/syntax.md")})`, ...body].join("\n\n") + "\n"
}
