import type { Metadata } from "next"
import Link from "next/link"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { AppShot } from "@/components/home/app-shot"
import { Downloads } from "@/components/home/downloads"
import { link } from "@/components/home/styles"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { baseOptions } from "@/lib/layout.shared"
import { repoUrl } from "@/lib/shared"
import { Footer } from "./footer"

interface Feature {
  /** Part of the file names in public/app. */
  readonly id: string
  readonly title: string
  readonly text: string
  readonly points: ReadonlyArray<string>
  readonly alt: string
}

const en = {
  metaTitle: "Desktop app: write and check e-invoices",
  metaDescription: "Write an XRechnung or a ZUGFeRD PDF with your logo, and check invoices with the official rules. Free for Windows, macOS and Linux, and beleglint does not upload your invoices.",
  title: "Write e-invoices on your computer",
  intro: "The free desktop app writes XRechnung and ZUGFeRD invoices, checks the ones you have, and works with your AI assistant. beleglint does not upload your invoices.",
  features: [
    {
      id: "create",
      title: "Write an invoice",
      text: "Fill in a form that is laid out like an invoice. The app calculates the totals and only saves once the invoice passes the official rules.",
      points: ["Save as XRechnung (XML) or as a ZUGFeRD PDF", "Your logo, colour and footer on the PDF, with a preview", "Or put the invoice into a PDF of your own", "Discounts for early payment (Skonto)"],
      alt: "The Create tab with a form laid out like an invoice",
    },
    {
      id: "check",
      title: "Check what you have",
      text: "The same check as on this website, without a browser. Drop XML files, PDFs or folders, and see what is wrong and where.",
      points: ["The rules come with the app, so it works offline", "Read each invoice like a letter, and print it", "Save the results of all files as CSV", "Turn a valid XML invoice into a ZUGFeRD PDF"],
      alt: "The Check tab with a list of invoices and the findings of the selected one",
    },
    {
      id: "assistants",
      title: "Work with an assistant",
      text: "A local MCP server lets Claude and other assistants use the app. It is off until you turn it on. What an assistant reads may go to its provider.",
      points: ["Assistants check invoices and explain what is wrong", "They write invoices and ZUGFeRD PDFs, and never replace a file", "Or they prepare a draft that you complete and save yourself", "Only programs on your computer that have the token can connect"],
      alt: "The Assistants tab with the local MCP server switched on",
    },
  ] as ReadonlyArray<Feature>,
  compare: "Website or app?",
  compareText: "Neither uploads your invoices, and both check with the same rules.",
  what: "What you can do",
  website: "Website",
  app: "App",
  yes: "Yes",
  no: "No",
  rows: [
    ["Check invoices and folders", true, true],
    ["Turn XML into a ZUGFeRD PDF", true, true],
    ["Read an invoice like a letter", true, true],
    ["Save the results as CSV", true, true],
    ["Convert between UBL and CII", true, false],
    ["Write invoices", false, true],
    ["Use your logo, colour or your own PDF", false, true],
    ["Work with AI assistants", false, true],
    ["Work without internet", false, true],
  ] as ReadonlyArray<readonly [what: string, website: boolean, app: boolean]>,
  peppol: "Neither checks Peppol invoices.",
  peppolLink: "Check Peppol invoices",
  good: "Good to know",
  facts: [
    ["Updates", "The app asks GitHub for a new version when it starts and every six hours, and installs it when you quit. If macOS refuses that, a button opens the download page instead. It sends nothing else."],
    ["Source code", "The app is open source, like the rest of beleglint."],
  ] as ReadonlyArray<readonly [name: string, text: string]>,
  source: "Source code on GitHub",
}

const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "Desktop-App: E-Rechnungen schreiben und prüfen",
    metaDescription: "Schreib eine XRechnung oder ein ZUGFeRD-PDF mit deinem Logo und prüf Rechnungen mit den offiziellen Regeln. Kostenlos für Windows, macOS und Linux, und beleglint lädt deine Rechnungen nicht hoch.",
    title: "Schreib E-\u2060Rechnungen auf deinem Computer",
    intro: "Die kostenlose Desktop-App schreibt XRechnungen und ZUGFeRD-Rechnungen, prüft die, die du schon hast, und arbeitet mit deinem KI-Assistenten zusammen. beleglint lädt deine Rechnungen nicht hoch.",
    features: [
      {
        id: "create",
        title: "Rechnung schreiben",
        text: "Füll ein Formular aus, das wie eine Rechnung aufgebaut ist. Die App rechnet die Summen aus und speichert erst, wenn die Rechnung die offiziellen Regeln erfüllt.",
        points: ["Als XRechnung (XML) oder als ZUGFeRD-PDF speichern", "Dein Logo, deine Farbe und deine Fußzeile im PDF, mit Vorschau", "Oder die Rechnung in dein eigenes PDF einbetten", "Skonto für frühe Zahlung"],
        alt: "Der Tab „Erstellen“ mit einem Formular, das wie eine Rechnung aufgebaut ist",
      },
      {
        id: "check",
        title: "Vorhandene Rechnungen prüfen",
        text: "Dieselbe Prüfung wie auf dieser Website, ohne Browser. Zieh XML-Dateien, PDFs oder Ordner hinein und sieh, was falsch ist und wo.",
        points: ["Die Regeln sind in der App enthalten, sie funktioniert also offline", "Jede Rechnung wie einen Brief lesen und drucken", "Die Ergebnisse aller Dateien als CSV speichern", "Aus einer gültigen XML-Rechnung ein ZUGFeRD-PDF machen"],
        alt: "Der Tab „Prüfen“ mit einer Liste von Rechnungen und den Fehlern der ausgewählten",
      },
      {
        id: "assistants",
        title: "Mit Assistenten arbeiten",
        text: "Über einen lokalen MCP-Server können Claude und andere Assistenten die App benutzen. Er ist aus, bis du ihn einschaltest. Was ein Assistent liest, kann an seinen Anbieter gehen.",
        points: ["Assistenten prüfen Rechnungen und erklären, was falsch ist", "Sie schreiben Rechnungen und ZUGFeRD-PDFs und ersetzen nie eine Datei", "Oder sie bereiten einen Entwurf vor, den du selbst ergänzt und speicherst", "Nur Programme auf deinem Computer, die das Token haben, können sich verbinden"],
        alt: "Der Tab „Assistenten“ mit eingeschaltetem lokalem MCP-Server",
      },
    ],
    compare: "Website oder App?",
    compareText: "Beide laden deine Rechnungen nicht hoch und prüfen mit denselben Regeln.",
    what: "Was du tun kannst",
    website: "Website",
    app: "App",
    yes: "Ja",
    no: "Nein",
    rows: [
      ["Rechnungen und Ordner prüfen", true, true],
      ["Aus XML ein ZUGFeRD-PDF machen", true, true],
      ["Eine Rechnung wie einen Brief lesen", true, true],
      ["Ergebnisse als CSV speichern", true, true],
      ["Zwischen UBL und CII umwandeln", true, false],
      ["Rechnungen schreiben", false, true],
      ["Eigenes Logo, eigene Farbe oder eigenes PDF", false, true],
      ["Mit KI-Assistenten arbeiten", false, true],
      ["Ohne Internet arbeiten", false, true],
    ],
    peppol: "Peppol-Rechnungen prüfen beide nicht.",
    peppolLink: "Peppol-Rechnungen prüfen",
    good: "Gut zu wissen",
    facts: [
      ["Updates", "Die App fragt beim Start und alle sechs Stunden bei GitHub nach einer neuen Version und installiert sie, wenn du sie beendest. Lehnt macOS das ab, öffnet ein Knopf stattdessen die Download-Seite. Sonst sendet sie nichts."],
      ["Quellcode", "Die App ist quelloffen, wie alles an beleglint."],
    ],
    source: "Quellcode auf GitHub",
  },
}

const heading = "text-2xl font-semibold tracking-[-0.02em] text-balance md:text-[32px] md:leading-[1.15]"

export const desktopMetadata = (locale: Locale): Metadata => ({
  title: text[locale].metaTitle,
  description: text[locale].metaDescription,
  ...pageMetadata(locale, "/desktop"),
})

function Mark({ yes, label }: { yes: boolean; label: string }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 16 16" className={`mx-auto size-4 ${yes ? "text-fd-primary" : "text-fd-muted-foreground/60"}`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={yes ? "m3 8.5 3.2 3.2L13 4.8" : "M4 8h8"} />
    </svg>
  )
}

export function DesktopPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  return (
    <HomeLayout {...baseOptions(locale)} className="[--fd-layout-width:72rem]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-20 md:pt-16">
        <h1 className="max-w-3xl text-4xl leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-[52px]">{t.title}</h1>
        <p className="mt-4 mb-8 max-w-2xl text-lg text-pretty text-fd-muted-foreground">{t.intro}</p>
        <Downloads locale={locale} />

        {t.features.map((feature) => (
          <section key={feature.id} id={feature.id} aria-labelledby={`${feature.id}-title`} className="mt-20 grid scroll-mt-20 items-center gap-x-12 gap-y-8 lg:grid-cols-[2fr_3fr]">
            <div>
              <h2 id={`${feature.id}-title`} className={heading}>
                {feature.title}
              </h2>
              <p className="mt-4 text-pretty text-fd-muted-foreground">{feature.text}</p>
              <ul className="mt-5 text-[15px]">
                {feature.points.map((point) => (
                  <li key={point} className="border-t py-2.5">
                    {point}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <AppShot id={feature.id} locale={locale} alt={feature.alt} sizes="(min-width: 1024px) 660px, 100vw" className="rounded-xl border shadow-[0_24px_60px_-30px_rgb(0_30_28/0.35)]" />
            </div>
          </section>
        ))}

        <div className="mt-24 grid gap-x-12 gap-y-14 lg:grid-cols-[3fr_2fr]">
          <section aria-labelledby="compare">
            <h2 id="compare" className={heading}>
              {t.compare}
            </h2>
            <p className="mt-4 text-fd-muted-foreground">{t.compareText}</p>
            <table className="mt-5 w-full text-[15px]">
              <thead>
                <tr className="text-fd-muted-foreground">
                  <th scope="col" className="py-2.5 text-start font-normal">
                    {t.what}
                  </th>
                  <th scope="col" className="w-20 font-normal">
                    {t.website}
                  </th>
                  <th scope="col" className="w-20 font-normal">
                    {t.app}
                  </th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map(([what, website, app]) => (
                  <tr key={what} className="border-t">
                    <th scope="row" className="py-2.5 pe-4 text-start font-normal">
                      {what}
                    </th>
                    {[website, app].map((yes, i) => (
                      <td key={i}>
                        <Mark yes={yes} label={yes ? t.yes : t.no} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-sm text-fd-muted-foreground">
              {t.peppol}{" "}
              <Link href={localize(locale, "/docs/peppol")} className={link}>
                {t.peppolLink}
              </Link>
            </p>
          </section>
          <section aria-labelledby="good">
            <h2 id="good" className={heading}>
              {t.good}
            </h2>
            <dl className="mt-5 text-[15px]">
              {t.facts.map(([name, fact]) => (
                <div key={name} className="border-t py-3">
                  <dt className="font-medium">{name}</dt>
                  <dd className="mt-1 text-pretty text-fd-muted-foreground">{fact}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-[15px]">
              <a href={`${repoUrl}/tree/main/apps/desktop`} className={link}>
                {t.source}
              </a>
            </p>
          </section>
        </div>
      </div>
      <Footer locale={locale} />
    </HomeLayout>
  )
}
