import Link from "next/link"
import type { Metadata } from "next"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { alternates, localize, type Locale } from "@/lib/i18n"
import { businessRules, ruleGroups, rules, rulesText, ruleSummary, syncedAt } from "@/lib/rules"

const syntaxRules = rules.length - businessRules.length
const synced = syncedAt.slice(0, 10)

const text = {
  en: {
    metaDescription: "Every EN 16931 and XRechnung business rule beleglint checks, with its message, severity and test.",
    description: `The ${businessRules.length} business rules, taken from the official rule files (last sync ${synced}). Got a rule ID from a report? Search for it.`,
    syntax: (
      <>
        The {syntaxRules} syntax rules (<code>CII-*</code> and <code>UBL-*</code>) mostly say which optional elements not to use. They are not listed here, but each has a page, for example{" "}
        <Link href="/rules/UBL-CR-001">UBL-CR-001</Link>.
      </>
    ),
  },
  de: {
    metaDescription: "Alle Geschäftsregeln aus EN 16931 und XRechnung, die beleglint prüft, mit Meldung, Schweregrad und Prüfausdruck.",
    description: `Die ${businessRules.length} Geschäftsregeln aus den offiziellen Regeldateien (Stand ${synced}). Du hast eine Regel-ID aus einem Prüfbericht? Such danach.`,
    syntax: (
      <>
        Die {syntaxRules.toLocaleString("de")} Syntaxregeln (<code>CII-*</code> und <code>UBL-*</code>) sagen meist, welche optionalen Elemente nicht verwendet werden sollen. Sie stehen nicht in dieser Liste, haben
        aber eigene Seiten, zum Beispiel <Link href="/de/rules/UBL-CR-001">UBL-CR-001</Link>.
      </>
    ),
  },
}

export const rulesMetadata = (locale: Locale): Metadata => ({
  title: rulesText[locale].reference,
  description: text[locale].metaDescription,
  alternates: alternates(locale, "/rules"),
})

export function RulesPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  const groups = ruleGroups(businessRules, locale)
  return (
    <DocsPage toc={groups.map((g) => ({ title: g.title, url: `#${g.id}`, depth: 2 }))}>
      <DocsTitle>{rulesText[locale].reference}</DocsTitle>
      <DocsDescription className="mb-0">{t.description}</DocsDescription>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, "/rules.md")} />
      </div>
      <DocsBody>
        <p>{t.syntax}</p>
        {groups.map((g) => (
          <section key={g.id}>
            <h2 id={g.id}>{g.title}</h2>
            <dl className="not-prose">
              {g.rules.map((r) => (
                <div key={r.id} className="grid gap-x-6 border-b py-2.5 sm:grid-cols-[11rem_1fr]">
                  <dt>
                    <Link href={localize(locale, `/rules/${r.id}`)} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4">
                      {r.id}
                    </Link>
                  </dt>
                  <dd className="line-clamp-2 text-sm text-fd-muted-foreground">{ruleSummary(r, locale)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  )
}
