import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { Viewer } from "@/components/viewer/viewer"
import { type Locale, type Localized } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { pageMetadata } from "@/lib/page-metadata"
import { Footer } from "./footer"

const en = {
  metaTitle: "XRechnung and ZUGFeRD viewer",
  metaDescription: "Open an XRechnung, ZUGFeRD or Factur-X invoice in your browser and read it like a letter: who, what, how much, and where to pay. Free, without uploading the file.",
  picture: "An invoice as the viewer shows it: invoice 2026-0042, 1,297.00 euros due by 31 December 2026",
  title: "Read an e-invoice",
  intro: "Open the XML or PDF you received and see who bills what, and how to pay it.",
  privacy: "Your invoice is read in this browser tab and never uploaded.",
}

const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "Viewer für XRechnung und ZUGFeRD",
    metaDescription: "Öffne eine XRechnung, ZUGFeRD- oder Factur-X-Rechnung im Browser und lies sie wie einen Brief: von wem, wofür, wie viel und wohin du zahlst. Kostenlos und ohne Hochladen.",
    picture: "Eine Rechnung, wie der Viewer sie zeigt: Rechnung 2026-0042, 1.297,00 Euro fällig bis 31. Dezember 2026",
    title: "E-\u2060Rechnung lesen",
    intro: "Öffne das XML oder PDF, das du bekommen hast, und sieh, wer was berechnet und wie du bezahlst.",
    privacy: "Deine Rechnung wird in diesem Browser-Tab gelesen und nie hochgeladen.",
  },
}

export const viewerTitle = (locale: Locale) => text[locale].title

export const viewerMetadata = (locale: Locale): Metadata => ({
  title: text[locale].metaTitle,
  description: text[locale].metaDescription,
  ...pageMetadata(locale, "/viewer", { picture: { url: `/og/${locale}/viewer`, alt: text[locale].picture } }),
})

export function ViewerPage({ locale }: { locale: Locale }) {
  const t = text[locale]
  return (
    <HomeLayout {...baseOptions(locale)} className="[--fd-layout-width:72rem]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-20 md:pt-16">
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.035em] text-balance md:text-[52px]">{t.title}</h1>
        <p className="mt-4 max-w-2xl text-lg text-pretty text-fd-muted-foreground">{t.intro}</p>
        <div className="mt-8 max-sm:-mx-2">
          <Viewer locale={locale} />
        </div>
        <p className="mt-4 text-center text-sm text-balance text-fd-muted-foreground">{t.privacy}</p>
      </div>
      <Footer locale={locale} />
    </HomeLayout>
  )
}
