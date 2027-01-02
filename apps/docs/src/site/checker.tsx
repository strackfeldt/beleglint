import Link from "next/link"
import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import type { Samples } from "../../scripts/generate-samples"
import { text as batchText, type Status } from "@/components/batch/text"
import { Checker } from "@/components/checker/checker"
import { link } from "@/components/home/styles"
import samples from "@/generated/samples.json"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { baseOptions } from "@/lib/layout.shared"
import { shortTitle } from "@/lib/rules"
import { Footer } from "./footer"

const en = {
  metaTitle: "Check XRechnung and ZUGFeRD invoices",
  metaDescription: "Check one XRechnung, ZUGFeRD or Factur-X invoice or a whole folder in your browser, without uploading them. See which ones would be rejected and why, and download the results as CSV.",
  title: "Check e-invoices",
  intro: "Open an XRechnung, ZUGFeRD or Factur-X file, or a whole folder, and see which invoices would be rejected, and why.",
  privacy: "Everything is checked in this browser tab and never uploaded, even if your browser calls opening a folder “uploading”.",
  meaning: "What the results mean",
  results: {
    valid: "All rules ran, and none reported an error. There may still be warnings.",
    invalid: "At least one rule reported an error. The recipient may reject the invoice.",
    incomplete: "Some rules did not run, often because of basic mistakes in the XML. The errors listed are real; fix them and check again, because there may be more.",
    failed: "There is no result: the file is damaged, is a PDF without an embedded invoice, or names a standard that beleglint has no rules for.",
  } satisfies Record<Status, string>,
  more: "Do you do this often?",
  moreText: "The desktop app checks without a browser and also writes invoices. The command line fits scripts and automated checks.",
  app: "Desktop app",
  cli: "Command line",
}

const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "XRechnung und ZUGFeRD prüfen",
    metaDescription: "Prüf eine XRechnung, ZUGFeRD- oder Factur-X-Rechnung oder einen ganzen Ordner im Browser, ohne etwas hochzuladen. Sieh, welche Rechnungen abgelehnt würden und warum, und lade das Ergebnis als CSV herunter.",
    title: "E-\u2060Rechnungen prüfen",
    intro: "Öffne eine XRechnung, ZUGFeRD- oder Factur-X-Datei oder einen ganzen Ordner und sieh, welche Rechnungen abgelehnt würden und warum.",
    privacy: "Alles wird in diesem Browser-Tab geprüft und nie hochgeladen, auch wenn dein Browser beim Öffnen eines Ordners von „Hochladen“ spricht.",
    meaning: "Was die Ergebnisse bedeuten",
    results: {
      valid: "Alle Regeln wurden geprüft, und keine meldet einen Fehler. Warnungen sind trotzdem möglich.",
      invalid: "Mindestens eine Regel meldet einen Fehler. Der Empfänger kann die Rechnung ablehnen.",
      incomplete: "Einige Regeln wurden nicht ausgeführt, oft wegen grundlegender Fehler im XML. Die gemeldeten Fehler stimmen; behebe sie und prüf noch einmal, denn es kann weitere geben.",
      failed: "Es gibt kein Ergebnis: Die Datei ist beschädigt, ist ein PDF ohne eingebettete Rechnung oder nennt einen Standard, für den beleglint keine Regeln hat.",
    },
    more: "Machst du das öfter?",
    moreText: "Die Desktop-App prüft ohne Browser und schreibt auch Rechnungen. Die Kommandozeile passt zu Skripten und automatischen Prüfungen.",
    app: "Desktop-App",
    cli: "Kommandozeile",
  },
}

const { broken } = samples as unknown as Samples

/** The checker with its sample, on its own page and on the home page. */
export function SampleChecker({ locale }: { locale: Locale }) {
  return <Checker locale={locale} sampleTitles={Object.fromEntries(broken.findings.map((f) => [f.ruleId, shortTitle(f.ruleId, locale) ?? ""]))} />
}

export const checkerMetadata = (locale: Locale): Metadata => ({
  title: text[locale].metaTitle,
  description: text[locale].metaDescription,
  ...pageMetadata(locale, "/checker"),
})

export function CheckerPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  const { statuses } = batchText[locale]
  return (
    <HomeLayout {...baseOptions(locale)} className="[--fd-layout-width:72rem]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-20 md:pt-16">
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-[52px]">{t.title}</h1>
        <p className="mt-4 max-w-2xl text-lg text-pretty text-fd-muted-foreground">{t.intro}</p>
        <div className="mt-8 max-sm:-mx-2">
          <SampleChecker locale={locale} />
        </div>
        <p className="mt-4 text-center text-sm text-balance text-fd-muted-foreground">{t.privacy}</p>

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
              <Link href={localize(locale, "/desktop")} className={link}>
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
