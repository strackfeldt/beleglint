import type { Locale, Localized } from "./i18n"

export const appName = "beleglint"
export const docsRoute = "/docs"
export const description: Localized = {
  en: "Validate EN 16931, XRechnung, ZUGFeRD and Factur-X invoices in TypeScript, with the official rules and without Java, and create XRechnung invoices, from version 0.7.0 also as ZUGFeRD PDFs.",
  de: "E-Rechnungen nach EN 16931, XRechnung, ZUGFeRD und Factur-X in TypeScript prüfen, mit den offiziellen Regeln und ohne Java, und XRechnungen erstellen, ab Version 0.7.0 auch als ZUGFeRD-PDF.",
}

/** FeRD's terms of use require a notice like this that users can see. The desktop app has it, too. */
export const zugferdNotice: Localized = {
  en: "beleglint is an application of the ZUGFeRD publication by FeRD. Content of EN 16931 in it is reproduced with the permission of CEN and DIN, the owners of the copyright.",
  de: "beleglint ist eine Anwendung der ZUGFeRD-Veröffentlichung des FeRD. Inhalte der EN 16931 darin werden mit Genehmigung von CEN und DIN, den Inhabern des Urheberrechts, wiedergegeben.",
}

export const gitConfig = { user: "strackfeldt", repo: "beleglint", branch: "main" }
export const repoUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`

/** Production URL on Vercel; absolute links in metadata fall back to localhost elsewhere. */
export const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000"

export function getPageImageUrl(locale: Locale, page: { slugs: string[] }) {
  const segments = [...page.slugs, "image.png"]
  return { segments, url: `/og/${locale}${docsRoute}/${segments.join("/")}` }
}
