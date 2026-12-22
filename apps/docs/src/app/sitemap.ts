import type { MetadataRoute } from "next"
import { rules, syncedAt } from "@/lib/rules"
import { siteUrl } from "@/lib/shared"
import { source } from "@/lib/source"

// Includes the syntax rules: hardly any page links to them, so search engines find them only here.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...["/", ...source.getPages().map((page) => page.url)].map((path) => ({ url: new URL(path, siteUrl).href })),
    ...["/rules", ...rules.map((rule) => `/rules/${rule.id}`)].map((path) => ({ url: new URL(path, siteUrl).href, lastModified: syncedAt })),
  ]
}
