import type { MetadataRoute } from "next"
import { i18n, localize } from "@/lib/i18n"
import { retiredRules, rules, syncedAt } from "@/lib/rules"
import { schemaErrors } from "@/lib/schema-errors"
import { siteUrl } from "@/lib/shared"
import { source } from "@/lib/source"
import { syntaxCategorySlugs } from "@/lib/syntax-rules"

export default function sitemap(): MetadataRoute.Sitemap {
  const url = (path: string) => new URL(path, siteUrl).href
  return i18n.languages.flatMap((locale) => [
    ...[...["/", "/checker", "/viewer", "/correct", "/desktop", "/legal-notice", "/privacy"].map((path) => localize(locale, path)), ...source.getPages(locale).map((page) => page.url)].map((path) => ({ url: url(path) })),
    ...["/rules", "/rules/syntax", ...syntaxCategorySlugs.map((slug) => `/rules/syntax/${slug}`), ...[...[...schemaErrors, ...rules].map(({ id }) => id), ...retiredRules].map((id) => `/rules/${id}`)].map((path) => ({ url: url(localize(locale, path)), lastModified: syncedAt })),
  ])
}
