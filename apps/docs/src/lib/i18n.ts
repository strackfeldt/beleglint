import { defineI18n } from "fumadocs-core/i18n"

/** English pages have no prefix; German ones are under /de. Every page exists in both languages. */
export const i18n = defineI18n({
  languages: ["en", "de"],
  defaultLanguage: "en",
  hideLocale: "default-locale",
  fallbackLanguage: null,
})
export type Locale = (typeof i18n.languages)[number]
export type Localized<T = string> = Record<Locale, T>

/** The path of a page in a language, from its English path. */
export const localize = (locale: Locale, path: string) => (locale === i18n.defaultLanguage ? path : `/${locale}${path === "/" ? "" : path}`)

/** Tells search engines the page's own URL and its translations. */
export const alternates = (locale: Locale, path: string) => ({
  canonical: localize(locale, path),
  languages: { en: localize("en", path), de: localize("de", path), "x-default": localize("en", path) },
})
