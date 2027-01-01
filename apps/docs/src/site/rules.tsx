import Link from "next/link"
import type { Metadata } from "next"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { alternates, localize, type Locale } from "@/lib/i18n"
import { businessRules, ruleGroups, rules, rulesText, ruleSummary, syncedAt } from "@/lib/rules"
import { schemaErrorSummary, schemaText } from "@/lib/schema-error-page"
import { schemaErrors } from "@/lib/schema-errors"
import { zugferdNotice } from "@/lib/shared"

const syntaxRules = rules.length - businessRules.length
const synced = syncedAt.slice(0, 10)

const text = {
  en: {
    metaDescription: "Every EN 16931, XRechnung and ZUGFeRD business rule beleglint checks: what it means, how to fix the invoice, and the exact test.",
    description: `The ${businessRules.length} business rules, taken from the official rule files (last sync ${synced}). Got a rule ID from a report? Search for it.`,
    syntax: (
      <>
        The {syntaxRules.toLocaleString("en")} syntax rules (<code>CII-*</code>, <code>UBL-*</code> and, for ZUGFeRD, <code>FX-SCH-*</code>) mostly say which elements and codes are allowed. They are not listed here, but each has a page, for example{" "}
        <Link href="/rules/UBL-CR-001">UBL-CR-001</Link>.
      </>
    ),
  },
  de: {
    metaDescription: "Alle Geschäftsregeln aus EN 16931, XRechnung und ZUGFeRD, die beleglint prüft: was sie bedeuten, wie du den Fehler behebst und wie genau geprüft wird.",
    description: `Die ${businessRules.length} Geschäftsregeln aus den offiziellen Regeldateien (Stand ${synced}). Du hast eine Regel-ID aus einem Prüfbericht? Such danach.`,
    syntax: (
      <>
        Die {syntaxRules.toLocaleString("de")} Syntaxregeln (<code>CII-*</code>, <code>UBL-*</code> und für ZUGFeRD <code>FX-SCH-*</code>) sagen meist, welche Elemente und Codes erlaubt sind. Sie stehen nicht in dieser Liste, haben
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

function RuleList({ locale, entries }: { locale: Locale; entries: ReadonlyArray<readonly [id: string, summary: string]> }) {
  return (
    <dl className="not-prose">
      {entries.map(([id, summary]) => (
        <div key={id} className="grid gap-x-6 border-b py-2.5 sm:grid-cols-[13rem_1fr]">
          <dt>
            <Link href={localize(locale, `/rules/${id}`)} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4 wrap-anywhere">
              {id}
            </Link>
          </dt>
          <dd className="text-sm text-fd-muted-foreground">{summary}</dd>
        </div>
      ))}
    </dl>
  )
}

export function RulesPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  const groups = ruleGroups(businessRules, locale)
  return (
    <DocsPage toc={[{ id: "xml-schema", title: schemaText[locale].group }, ...groups].map((g) => ({ title: g.title, url: `#${g.id}`, depth: 2 }))}>
      <DocsTitle>{rulesText[locale].reference}</DocsTitle>
      <DocsDescription className="mb-0">{t.description}</DocsDescription>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, "/rules.md")} />
      </div>
      <DocsBody>
        <p>{t.syntax}</p>
        <section>
          <h2 id="xml-schema">{schemaText[locale].group}</h2>
          <p>{schemaText[locale].intro}</p>
          <RuleList locale={locale} entries={schemaErrors.map((e) => [e.id, schemaErrorSummary(e, locale)])} />
        </section>
        {groups.map((g) => (
          <section key={g.id}>
            <h2 id={g.id}>{g.title}</h2>
            <RuleList locale={locale} entries={g.rules.map((r) => [r.id, ruleSummary(r, locale)])} />
          </section>
        ))}
        <p className="text-sm text-fd-muted-foreground">{zugferdNotice[locale]}</p>
      </DocsBody>
    </DocsPage>
  )
}
