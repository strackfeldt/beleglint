import Link from "next/link"
import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { BatchChecker } from "@/components/batch/batch"
import { text as batchText, type Status } from "@/components/batch/text"
import { link } from "@/components/home/styles"
import { alternates, localize, type Locale, type Localized } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { Footer } from "./footer"

const en = {
  metaTitle: "Check many e-invoices at once",
  metaDescription: "Check a whole folder of XRechnung, ZUGFeRD and Factur-X invoices in your browser, without uploading them. See which ones would be rejected and why, and download the results as CSV.",
  title: "Check many invoices at once",
  intro: "Check a whole folder of XRechnung, ZUGFeRD or Factur-X files and see which ones would be rejected, and why.",
  privacy: "Everything is checked in this browser tab. No invoice is uploaded, and the list is gone when you close the tab.",
  meaning: "What the results mean",
  results: {
    valid: "All rules ran, and none reported an error. There may still be warnings.",
    invalid: "At least one rule reported an error. The recipient may reject the invoice.",
    incomplete: "Some rules did not run, often because of basic mistakes in the XML. The errors listed are real; fix them and check again, because there may be more.",
    failed: "There is no result: the file is damaged, is a PDF without an embedded invoice, or names a standard that beleglint has no rules for.",
  } satisfies Record<Status, string>,
  more: "Do you do this often?",
  moreText: "The desktop app checks folders without a browser. The command line fits scripts and automated checks.",
  app: "Desktop app",
  cli: "Command line",
  read: "Read a single invoice",
}

const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "Viele E-Rechnungen auf einmal prüfen",
    metaDescription: "Prüf einen ganzen Ordner mit XRechnung, ZUGFeRD und Factur-X im Browser, ohne etwas hochzuladen. Sieh, welche Rechnungen abgelehnt würden und warum, und lade das Ergebnis als CSV herunter.",
    title: "Viele Rechnungen auf einmal prüfen",
    intro: "Prüf einen ganzen Ordner mit XRechnungen, ZUGFeRD- oder Factur-X-Dateien und sieh, welche abgelehnt würden und warum.",
    privacy: "Alles wird in diesem Browser-Tab geprüft. Keine Rechnung wird hochgeladen, und die Liste ist weg, sobald du den Tab schließt.",
    meaning: "Was die Ergebnisse bedeuten",
    results: {
      valid: "Alle Regeln wurden geprüft, und keine meldet einen Fehler. Warnungen sind trotzdem möglich.",
      invalid: "Mindestens eine Regel meldet einen Fehler. Der Empfänger kann die Rechnung ablehnen.",
      incomplete: "Einige Regeln wurden nicht ausgeführt, oft wegen grundlegender Fehler im XML. Die gemeldeten Fehler stimmen; behebe sie und prüf noch einmal, denn es kann weitere geben.",
      failed: "Es gibt kein Ergebnis: Die Datei ist beschädigt, ist ein PDF ohne eingebettete Rechnung oder nennt einen Standard, für den beleglint keine Regeln hat.",
    },
    more: "Machst du das öfter?",
    moreText: "Die Desktop-App prüft Ordner ohne Browser. Die Kommandozeile passt zu Skripten und automatischen Prüfungen.",
    app: "Desktop-App",
    cli: "Kommandozeile",
    read: "Eine einzelne Rechnung lesen",
  },
}

export const batchMetadata = (locale: Locale): Metadata => ({
  title: text[locale].metaTitle,
  description: text[locale].metaDescription,
  alternates: alternates(locale, "/batch"),
})

export function BatchPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  const { statuses } = batchText[locale]
  return (
    <HomeLayout {...baseOptions(locale)} className="[--fd-layout-width:72rem]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-14 pb-20 md:pt-20">
        <h1 className="max-w-3xl text-4xl leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-[52px]">{t.title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-pretty text-fd-muted-foreground">{t.intro}</p>
        <div className="mt-10 max-sm:-mx-2">
          <BatchChecker locale={locale} />
        </div>
        <p className="mt-4 text-center text-sm text-balance text-fd-muted-foreground">
          {t.privacy}{" "}
          <Link href={localize(locale, "/viewer")} className={`${link} whitespace-nowrap`}>
            {t.read}
          </Link>
        </p>

        <div className="mt-20 grid gap-x-12 gap-y-12 lg:grid-cols-[2fr_1fr]">
          <section aria-labelledby="meaning">
            <h2 id="meaning" className="text-2xl font-semibold tracking-[-0.02em]">
              {t.meaning}
            </h2>
            <dl className="mt-5">
              {(["valid", "invalid", "incomplete", "failed"] as const).map((status) => (
                <div key={status} className="grid gap-x-6 gap-y-1 border-t py-3 text-[15px] sm:grid-cols-[12rem_1fr]">
                  <dt className="font-medium">{statuses[status]}</dt>
                  <dd className="text-fd-muted-foreground">{t.results[status]}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="more">
            <h2 id="more" className="text-2xl font-semibold tracking-[-0.02em]">
              {t.more}
            </h2>
            <p className="mt-5 text-[15px] text-fd-muted-foreground">{t.moreText}</p>
            <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
              <Link href={`${localize(locale, "/")}#desktop`} className={link}>
                {t.app}
              </Link>
              <Link href={localize(locale, "/docs/cli")} className={link}>
                {t.cli}
              </Link>
            </p>
          </section>
        </div>
      </div>
      <Footer locale={locale} />
    </HomeLayout>
  )
}
