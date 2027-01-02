import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { RequestCorrection } from "@/components/correct/request"
import { CorrectionStart } from "@/components/correct/start"
import type { Locale, Localized } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { pageMetadata } from "@/lib/page-metadata"
import { Footer } from "./footer"

/** The guide and the tools for issuers are only in previews: the tools do not exist yet. */
const isPreview = process.env.NODE_ENV === "development" || process.env.VERCEL_ENV === "preview"

const en = {
  metaTitle: "Request a corrected invoice",
  metaDescription: "You received an XRechnung or ZUGFeRD invoice with mistakes? Check it in your browser and get a finished email to the sender that says what is wrong. Free, without uploading the file.",
  title: "Request a corrected invoice",
  intro: "You received an e-invoice with mistakes? Open it, and we write the email to the sender for you. Only the business that issued an invoice may correct it.",
  previewTitle: "Correct an e-invoice",
  previewIntro: "Something is wrong with an invoice you wrote or received? See what is usual in such a case.",
  privacy: "Your invoice stays in this browser tab and is never uploaded.",
}
const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "Rechnungskorrektur anfordern",
    metaDescription: "Du hast eine fehlerhafte XRechnung oder ZUGFeRD-Rechnung bekommen? Prüf sie im Browser und erhalte eine fertige E-Mail an den Absender, in der steht, was nicht stimmt. Kostenlos und ohne Hochladen.",
    title: "Rechnungskorrektur anfordern",
    intro: "Du hast eine E-\u2060Rechnung mit Fehlern bekommen? Öffne sie, und wir schreiben dir die E-Mail an den Absender. Denn berichtigen darf eine Rechnung nur, wer sie ausgestellt hat.",
    previewTitle: "E-\u2060Rechnung korrigieren",
    previewIntro: "Mit einer Rechnung stimmt etwas nicht, egal ob geschrieben oder bekommen? Sieh nach, was in so einem Fall üblich ist.",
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
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-[52px]">{isPreview ? t.previewTitle : t.title}</h1>
        <p className="mt-4 max-w-2xl text-lg text-pretty text-fd-muted-foreground">{isPreview ? t.previewIntro : t.intro}</p>
        <div className={isPreview ? "mt-12" : "mt-8 max-sm:-mx-2"}>{isPreview ? <CorrectionStart locale={locale} /> : <RequestCorrection locale={locale} />}</div>
        <p className="mt-8 text-center text-sm text-balance text-fd-muted-foreground">{t.privacy}</p>
      </div>
      <Footer locale={locale} />
    </HomeLayout>
  )
}
