import { localize, type Locale, type Localized } from "./i18n"
import { appName, description, repoUrl, siteUrl } from "./shared"

/** What people look for. Each of these is also on the page. */
const keywords: Localized<ReadonlyArray<string>> = {
  en: ["e-invoices", "XRechnung", "ZUGFeRD", "Factur-X", "EN 16931"],
  de: ["E-Rechnungen", "XRechnung", "ZUGFeRD", "Factur-X", "EN 16931"],
}

/** Tells search engines and agents what beleglint is: https://schema.org/SoftwareApplication */
export const homeStructuredData = (locale: Locale) => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: appName,
  url: new URL(localize(locale, "/"), siteUrl).href,
  description: description[locale],
  inLanguage: locale,
  keywords: keywords[locale],
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web, Windows, macOS, Linux",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
  license: `${repoUrl}/blob/main/LICENSE`,
  sameAs: [repoUrl, "https://www.npmjs.com/package/beleglint"],
})

/** The name that search engines show for the website: https://developers.google.com/search/docs/appearance/site-names */
export const websiteStructuredData = { "@context": "https://schema.org", "@type": "WebSite", name: appName, alternateName: new URL(siteUrl).host, url: new URL("/", siteUrl).href }

export interface Crumb {
  readonly name: string
  /** In English, without the language. */
  readonly path: string
}

/** Where a page is, for search results: https://schema.org/BreadcrumbList */
export const breadcrumbStructuredData = (locale: Locale, crumbs: ReadonlyArray<Crumb>) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [{ name: appName, path: "/" }, ...crumbs].map(({ name, path }, i) => ({ "@type": "ListItem", position: i + 1, name, item: new URL(localize(locale, path), siteUrl).href })),
})
