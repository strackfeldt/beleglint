import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { CorrectionStart } from "@/components/correct/start"
import type { Locale, Localized } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { pageMetadata } from "@/lib/page-metadata"
import { Footer } from "./footer"

const en = {
  metaTitle: "Correct an e-invoice",
  metaDescription: "An XRechnung or ZUGFeRD invoice has mistakes or was rejected? Correct a Leitweg-ID, contact or bank details, or ask the sender for a correction. Free, in your browser, without uploading the file.",
  title: "Correct an e-invoice",
  intro: "Something is wrong with an invoice you wrote or received? Correct it, ask for a correction, or see what is usual in such a case.",
  privacy: "Your invoice stays in this browser tab and is never uploaded.",
}
const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "E-Rechnung korrigieren",
    metaDescription: "Eine XRechnung oder ZUGFeRD-Rechnung hat Fehler oder wurde abgelehnt? Korrigiere Leitweg-ID, Ansprechpartner oder Bankverbindung oder bitte den Absender um eine Korrektur. Kostenlos, im Browser und ohne Hochladen.",
    title: "E-\u2060Rechnung korrigieren",
    intro: "Mit einer Rechnung stimmt etwas nicht, egal ob geschrieben oder bekommen? Korrigiere sie, fordere eine Korrektur an oder sieh nach, was in so einem Fall üblich ist.",
    privacy: "Deine Rechnung bleibt in diesem Browser-Tab und wird nie hochgeladen.",
  },
}

export const correctMetadata = (locale: Locale): Metadata => ({
  title: text[locale].metaTitle,
  description: text[locale].metaDescription,
  ...pageMetadata(locale, "/correct"),
})

export function CorrectPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  return (
    <HomeLayout {...baseOptions(locale)} className="[--fd-layout-width:72rem]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-20 md:pt-16">
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-[52px]">{t.title}</h1>
        <p className="mt-4 max-w-2xl text-lg text-pretty text-fd-muted-foreground">{t.intro}</p>
        <div className="mt-12">
          <CorrectionStart locale={locale} />
        </div>
        <p className="mt-8 text-center text-sm text-balance text-fd-muted-foreground">{t.privacy}</p>
      </div>
      <Footer locale={locale} />
    </HomeLayout>
  )
}
