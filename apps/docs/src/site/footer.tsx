import Link from "next/link"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { noGuarantee } from "@/lib/no-guarantee"
import { LegalLinks } from "./legal-links"
import { appName, repoUrl, zugferdNotice } from "@/lib/shared"

type Column = { readonly title: string; readonly links: ReadonlyArray<readonly [label: string, url: string]> }

const text: Localized<{ columns: ReadonlyArray<Column>; independent: string }> = {
  en: {
    columns: [
      { title: "Product", links: [["Check invoices", "/checker"], ["Read an invoice", "/viewer"], ["Request a correction", "/correct"], ["Desktop app", "/desktop"], ["Command line", "/docs/cli"], ["For AI agents", "/docs/agents"]] },
      { title: "Documentation", links: [["Quick start", "/docs"], ["Read the report", "/docs/report"], ["Create invoices", "/docs/create"], ["Rule reference", "/rules"], ["What is checked", "/docs/conformance"]] },
      { title: "Project", links: [["GitHub", repoUrl], ["npm", "https://www.npmjs.com/package/beleglint"], ["Releases", `${repoUrl}/releases`], ["MIT licence", `${repoUrl}/blob/main/LICENSE`]] },
    ],
    independent: "An independent project, not the official KoSIT validator and not affiliated with KoSIT, CEN or FeRD.",
  },
  de: {
    columns: [
      { title: "Produkt", links: [["Rechnungen prüfen", "/checker"], ["Rechnung lesen", "/viewer"], ["Korrektur anfordern", "/correct"], ["Desktop-App", "/desktop"], ["Kommandozeile", "/docs/cli"], ["Für KI-Agenten", "/docs/agents"]] },
      { title: "Dokumentation", links: [["Schnellstart", "/docs"], ["Prüfbericht lesen", "/docs/report"], ["Rechnungen erstellen", "/docs/create"], ["Regeln nachschlagen", "/rules"], ["Was geprüft wird", "/docs/conformance"]] },
      { title: "Projekt", links: [["GitHub", repoUrl], ["npm", "https://www.npmjs.com/package/beleglint"], ["Versionen", `${repoUrl}/releases`], ["MIT-Lizenz", `${repoUrl}/blob/main/LICENSE`]] },
    ],
    independent: "Ein unabhängiges Projekt, nicht der offizielle KoSIT-Validator und nicht mit KoSIT, CEN oder FeRD verbunden.",
  },
}

export function Footer({ locale }: { locale: Locale }) {
  const t = text[locale]
  return (
    <footer className="border-t text-sm">
      <div className="mx-auto grid w-full max-w-6xl gap-x-8 gap-y-10 px-4 py-14 sm:grid-cols-3 lg:grid-cols-[2fr_1fr_1fr_1fr]">
        <div className="sm:col-span-3 lg:col-span-1">
          <p className="flex items-center gap-2 font-medium">
            <img src="/icon.svg" width={20} height={20} alt="" />
            {appName}
          </p>
          <p className="mt-3 max-w-xs text-fd-muted-foreground">{t.independent}</p>
          <p className="mt-3 max-w-xs text-xs text-fd-muted-foreground">{noGuarantee[locale]}</p>
          <p className="mt-3 max-w-xs text-xs text-fd-muted-foreground">{zugferdNotice[locale]}</p>
        </div>
        {t.columns.map(({ title, links }) => (
          <nav key={title} aria-label={title}>
            <p className="font-medium">{title}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {links.map(([label, url]) => (
                <li key={url}>
                  <Link href={url.startsWith("/") ? localize(locale, url) : url} className="text-fd-muted-foreground transition-colors hover:text-fd-foreground">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <LegalLinks locale={locale} className="border-t pt-6 text-fd-muted-foreground sm:col-span-3 lg:col-span-4" />
      </div>
    </footer>
  )
}
