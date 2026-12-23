import { i18nProvider, uiTranslations } from "fumadocs-ui/i18n"
import { i18n, type Locale } from "./i18n"

/** The texts of Fumadocs' own components. */
const translations = i18n
  .translations()
  .extend(uiTranslations())
  .add({
    en: { displayName: "English" },
    de: {
      displayName: "Deutsch",
      "Back to Home(404 not found page)": "Zur Startseite",
      "Choose a language(language switcher)": "Sprache wählen",
      "Close Search(search dialog)(aria-label)": "Suche schließen",
      "Close Sidebar(aria-label)": "Seitenleiste schließen",
      "Close Sidebar(sidebar)(aria-label)": "Seitenleiste schließen",
      "Collapse Sidebar(sidebar)(aria-label)": "Seitenleiste einklappen",
      "Copied Anchor Link(heading anchor)(aria-label)": "Link zum Abschnitt kopiert",
      "Copied Markdown(page actions)": "Markdown kopiert",
      "Copied Text(code block)(aria-label)": "Kopiert",
      "Copy Anchor Link(heading anchor)(aria-label)": "Link zum Abschnitt kopieren",
      "Copy Markdown(page actions)": "Markdown kopieren",
      "Copy Text(code block)(aria-label)": "Kopieren",
      "Dark(theme switcher)(aria-label)": "Dunkel",
      "Hide Sidebar(sidebar)": "Seitenleiste ausblenden",
      "Language(language switcher)": "Sprache",
      "Light(theme switcher)(aria-label)": "Hell",
      "Next Page(pagination)": "Nächste Seite",
      "No Headings(table of contents)": "Keine Überschriften",
      "No results found(search dialog)": "Keine Ergebnisse",
      "On this page(table of contents)": "Auf dieser Seite",
      "Open Search(search trigger)(aria-label)": "Suche öffnen",
      "Open Sidebar(aria-label)": "Seitenleiste öffnen",
      "Open Sidebar(sidebar)(aria-label)": "Seitenleiste öffnen",
      "Open in ChatGPT(page actions)": "In ChatGPT öffnen",
      "Open in Claude(page actions)": "In Claude öffnen",
      "Open in Cursor(page actions)": "In Cursor öffnen",
      "Open in GitHub(page actions)": "Auf GitHub öffnen",
      "Open in Scira AI(page actions)": "In Scira AI öffnen",
      "Open(page actions)": "Öffnen",
      "Options(aria-label)": "Optionen",
      "Page Not Found(404 not found page)": "Seite nicht gefunden",
      "Previous Page(pagination)": "Vorherige Seite",
      "Read {url}, I want to ask questions about it.(page actions)": "Lies {url}, ich möchte Fragen dazu stellen.",
      "Search failed(search dialog)": "Suche fehlgeschlagen",
      "Search failed, showing results for {query}(search dialog)": "Suche fehlgeschlagen, Ergebnisse für {query}",
      "Search(search dialog)": "Suchen",
      "Search(search trigger)": "Suchen",
      "Show Sidebar(sidebar)": "Seitenleiste einblenden",
      "Skip to Content(skip link)": "Zum Inhalt springen",
      "System(theme switcher)(aria-label)": "System",
      "Table of Contents(inline table of contents)": "Inhaltsverzeichnis",
      "The page you are looking for might have been removed, had its name changed, or is temporarily unavailable.(404 not found page)":
        "Diese Seite gibt es nicht. Vielleicht wurde sie entfernt oder umbenannt.",
      "Theme(site menu)": "Farbschema",
      "Toggle Menu(home layout header)(aria-label)": "Menü öffnen oder schließen",
      "Toggle Theme(theme switcher)(aria-label)": "Farbschema wechseln",
      "View as Markdown(page actions)": "Als Markdown ansehen",
    },
  })

export const uiProvider = (locale: Locale) => i18nProvider(translations, locale)
