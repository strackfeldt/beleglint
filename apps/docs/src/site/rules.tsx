import Link from "next/link"
import type { Metadata } from "next"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { JsonLd } from "@/components/json-ld"
import { ReportRules } from "@/components/report-rules"
import { localize, type Locale } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { businessRules, ruleGroups, rulesText, ruleSummary, syncedAt } from "@/lib/rules"
import { schemaErrorSummary, schemaText } from "@/lib/schema-error-page"
import { schemaErrors } from "@/lib/schema-errors"
import { zugferdNotice } from "@/lib/shared"
import { breadcrumbStructuredData } from "@/lib/structured-data"
import { syntaxIndexText, syntaxRules } from "@/lib/syntax-rules"
import { RuleList, SyntaxDirectoryList } from "./syntax-rules"

const synced = syncedAt.slice(0, 10)

const text = {
  en: {
    metaDescription: "Every business and syntax rule of EN 16931, XRechnung, ZUGFeRD and Peppol that beleglint checks: what it means, how to fix the invoice, and what exactly is checked.",
    description: `The ${businessRules.length} business rules and ${syntaxRules.length.toLocaleString("en")} syntax rules of EN 16931, XRechnung, ZUGFeRD and Peppol (as of ${synced}). Paste your report to see what its rules mean.`,
  },
  de: {
    metaDescription: "Alle Geschäfts- und Syntaxregeln aus EN 16931, XRechnung, ZUGFeRD und Peppol, die beleglint prüft: was sie bedeuten, wie du den Fehler behebst und wie genau geprüft wird.",
    description: `Die ${businessRules.length} Geschäftsregeln und ${syntaxRules.length.toLocaleString("de")} Syntaxregeln aus EN 16931, XRechnung, ZUGFeRD und Peppol (Stand ${synced}). Füg deinen Prüfbericht ein, um zu sehen, was seine Regeln bedeuten.`,
  },
}

export const rulesMetadata = (locale: Locale): Metadata => ({
  title: rulesText[locale].reference,
  description: text[locale].metaDescription,
  ...pageMetadata(locale, "/rules"),
})

export function RulesPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  const syntaxText = syntaxIndexText[locale]
  const groups = ruleGroups(businessRules, locale)
  return (
    <DocsPage toc={[{ id: "syntax-rules", title: syntaxText.title }, { id: "xml-schema", title: schemaText[locale].group }, ...groups].map((g) => ({ title: g.title, url: `#${g.id}`, depth: 2 }))}>
      <JsonLd data={breadcrumbStructuredData(locale, [{ name: rulesText[locale].reference, path: "/rules" }])} />
      <DocsTitle>{rulesText[locale].reference}</DocsTitle>
      <DocsDescription className="mb-0">{t.description}</DocsDescription>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, "/rules.md")} />
      </div>
      <DocsBody>
        <ReportRules locale={locale} />
        <section>
          <h2 id="syntax-rules">{syntaxText.title}</h2>
          <p>
            {syntaxText.directoryIntro}{" "}
            <Link href={localize(locale, "/rules/syntax")}>{syntaxText.allLink}</Link>.
          </p>
          <SyntaxDirectoryList locale={locale} />
        </section>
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
