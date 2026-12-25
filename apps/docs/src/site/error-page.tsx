// Shown instead of the whole page after an error, so it depends on as little as possible: it brings its own
// styles, and ordinary links also work when the page's code does not.
import { i18n, localize, type Localized } from "@/lib/i18n"
import { legalPages } from "./legal-links"

const text: Localized<{ title: string; description: string; home: string }> = {
  en: { title: "Something went wrong", description: "This page could not be shown. Reload it to try again.", home: "Home page" },
  de: { title: "Etwas ist schiefgelaufen", description: "Diese Seite konnte nicht angezeigt werden. Lade sie neu, um es noch einmal zu versuchen.", home: "Startseite" },
}
export const errorTitle = text.en.title

const css = `
:root { color-scheme: light dark }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif }
.error { box-sizing: border-box; min-height: 100vh; display: flex; flex-direction: column; justify-content: center; gap: 56px; padding: 48px 16px; text-align: center }
.error h1, .error h2 { margin: 0; font-size: 24px; font-weight: 600 }
.error p { margin: 8px 0 16px }
.error ul { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 24px; margin: 0; padding: 0; list-style: none; font-size: 14px }
.error a { color: inherit; text-underline-offset: 4px }
`

export function ErrorPage() {
  return (
    <main className="error">
      <style dangerouslySetInnerHTML={{ __html: css }} />
      {i18n.languages.map((locale, i) => {
        const t = text[locale]
        const Title = i === 0 ? "h1" : "h2"
        return (
          <div key={locale} lang={locale}>
            <Title>{t.title}</Title>
            <p>{t.description}</p>
            <ul>
              {[[t.home, "/"] as const, ...legalPages[locale]].map(([label, path]) => (
                <li key={path}>
                  <a href={localize(locale, path)}>{label}</a>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </main>
  )
}
