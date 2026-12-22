import { createGetUrl } from "fumadocs-core/source"

export const appName = "beleglint"
export const docsRoute = "/docs"
export const docsImageRoute = "/og/docs"
export const description = "Validate EN 16931, XRechnung, ZUGFeRD and Factur-X invoices in TypeScript, with the official rules and without Java, and create XRechnung invoices."

export const gitConfig = { user: "strackfeldt", repo: "beleglint", branch: "main" }
export const repoUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`

/** Production URL on Vercel; absolute links in metadata fall back to localhost elsewhere. */
export const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000"

const getImageUrl = createGetUrl(docsImageRoute)

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "image.png"]
  return { segments, url: getImageUrl(segments, page.locale) }
}
