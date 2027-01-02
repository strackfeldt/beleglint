import type { Metadata } from "next"
import { alternates, localize, type Locale, type Localized } from "./i18n"
import { appName } from "./shared"

interface Picture {
  readonly url: string
  readonly alt: string
}

const ogLocales: Localized = { en: "en_US", de: "de_DE" }
const homePicture: Localized<Picture> = {
  en: { url: "/og/en/home", alt: "beleglint: check, read and create e-invoices" },
  de: { url: "/og/de/home", alt: "beleglint: E-Rechnungen prüfen, lesen und erstellen" },
}

/** What link previews show. Next.js adds the title and description of the page. */
export const openGraph = (locale: Locale, picture: Picture = homePicture[locale]) => ({
  type: "website" as const,
  siteName: appName,
  locale: ogLocales[locale],
  alternateLocale: ogLocales[locale === "en" ? "de" : "en"],
  images: { ...picture, width: 1200, height: 630 },
})

/** The metadata of every page besides its title and description, from its English path. */
export const pageMetadata = (locale: Locale, path: string, { picture, type = "website" }: { picture?: Picture; type?: "website" | "article" } = {}): Metadata => ({
  alternates: alternates(locale, path),
  openGraph: { ...openGraph(locale, picture), type, url: localize(locale, path) },
})
