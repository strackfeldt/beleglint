import Link from "next/link"
import type { Metadata } from "next"
import { DocsBody, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { JsonLd } from "@/components/json-ld"
import { localize, type Locale } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { messageLocale, retiredRule, rulesText, ruleTitle } from "@/lib/rules"
import { breadcrumbStructuredData } from "@/lib/structured-data"
import { Feedback, RuleChanges } from "./rule-changes"

export const retiredMetadata = (id: string, locale: Locale): Metadata => {
  const { title, gone } = retiredRule(id, locale)
  return { title, description: gone, ...pageMetadata(locale, `/rules/${id}`) }
}

/** The page about a rule that no longer exists: what applies instead, and what it wanted. */
export function RetiredRulePage({ locale, id }: { locale: Locale; id: string }) {
  const t = rulesText[locale]
  const { title, gone, instead, why, fix, messages, note } = retiredRule(id, locale)
  return (
    <DocsPage toc={(["fix", "official", "changes"] as const).map((name) => ({ title: t[name], url: `#${name}`, depth: 2 }))} breadcrumb={{ enabled: false }}>
      <JsonLd data={breadcrumbStructuredData(locale, [{ name: t.reference, path: "/rules" }, { name: title, path: `/rules/${id}` }])} />
      <p className="text-sm text-fd-muted-foreground">
        <Link href={localize(locale, "/rules")} className="transition-colors hover:text-fd-foreground">
          {t.reference}
        </Link>
      </p>
      <DocsTitle>{title}</DocsTitle>
      <p className="text-lg text-fd-muted-foreground">{why[locale]}</p>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={localize(locale, `/rules/${id}.md`)} />
      </div>
      <DocsBody>
        <p>
          <strong>{gone}</strong> {instead.length ? t.insteadOf : t.nothingInstead}
        </p>
        {instead.length > 0 && (
          <ul>
            {instead.map((r) => (
              <li key={r.id}>
                <Link href={localize(locale, `/rules/${r.id}`)}>{ruleTitle(r, locale)}</Link>
              </li>
            ))}
          </ul>
        )}
        <h2 id="fix">{t.fix}</h2>
        <p>{fix[locale]}</p>
        <h2 id="official">{t.official}</h2>
        {messages.map((m) => (
          <blockquote key={m} lang={messageLocale(m)}>
            <p>{m}</p>
          </blockquote>
        ))}
        {note && <p>{note}</p>}
        <h2 id="changes">{t.changes}</h2>
        <RuleChanges id={id} locale={locale} />
        <Feedback id={id} locale={locale} />
      </DocsBody>
    </DocsPage>
  )
}
