import Link from "next/link"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { LegalLinks } from "./legal-links"

const text: Localized<{ title: string; description: string; home: string }> = {
  en: { title: "Page not found", description: "This page does not exist. It may have been renamed.", home: "Go to the home page" },
  de: { title: "Seite nicht gefunden", description: "Diese Seite gibt es nicht. Vielleicht wurde sie umbenannt.", home: "Zur Startseite" },
}

/** With several languages, for addresses that do not tell which one is meant. */
export function NotFound({ locales }: { locales: ReadonlyArray<Locale> }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-14 px-4 py-24 text-center">
      {locales.map((locale, i) => {
        const t = text[locale]
        const Title = i === 0 ? "h1" : "h2"
        return (
          <div key={locale} lang={locale} className="flex flex-col items-center gap-3">
            <Title className="text-2xl font-semibold">{t.title}</Title>
            <p className="text-fd-muted-foreground">{t.description}</p>
            <Link href={localize(locale, "/")} className="font-semibold text-fd-primary underline underline-offset-4">
              {t.home}
            </Link>
            <LegalLinks locale={locale} className="mt-3 justify-center text-sm text-fd-muted-foreground" />
          </div>
        )
      })}
    </main>
  )
}
