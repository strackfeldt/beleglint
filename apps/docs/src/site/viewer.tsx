import Link from "next/link"
import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { link } from "@/components/home/styles"
import { Viewer } from "@/components/viewer/viewer"
import { alternates, localize, type Locale, type Localized } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { Footer } from "./footer"

const en = {
  metaTitle: "XRechnung and ZUGFeRD viewer",
  metaDescription: "Open an XRechnung, ZUGFeRD or Factur-X invoice in your browser and read it like a letter: who, what, how much, and where to pay. Free, without uploading the file.",
  title: "Read an e-invoice",
  intro: "Open the XML or PDF you received and see who bills what, and how to pay it.",
  privacy: "Your invoice is read in this browser tab and never uploaded.",
  many: "Check many at once",
}

const text: Localized<typeof en> = {
  en,
  de: {
    metaTitle: "Viewer für XRechnung und ZUGFeRD",
    metaDescription: "Öffne eine XRechnung, ZUGFeRD- oder Factur-X-Rechnung im Browser und lies sie wie einen Brief: von wem, wofür, wie viel und wohin du zahlst. Kostenlos und ohne Hochladen.",
    title: "E-\u2060Rechnung lesen",
    intro: "Öffne das XML oder PDF, das du bekommen hast, und sieh, wer was berechnet und wie du bezahlst.",
    privacy: "Deine Rechnung wird in diesem Browser-Tab gelesen und nie hochgeladen.",
    many: "Viele auf einmal prüfen",
  },
}

export const viewerTitle = (locale: Locale) => text[locale].title

export const viewerMetadata = (locale: Locale): Metadata => {
  const { metaTitle: title, metaDescription: description } = text[locale]
  return {
    title,
    description,
    alternates: alternates(locale, "/viewer"),
    openGraph: { title, description, url: localize(locale, "/viewer"), images: `/og/${locale}/viewer` },
    twitter: { card: "summary_large_image" },
  }
}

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
        <p className="mt-4 text-center text-sm text-balance text-fd-muted-foreground">
          {t.privacy}{" "}
          <Link href={localize(locale, "/batch")} className={`${link} whitespace-nowrap`}>
            {t.many}
          </Link>
        </p>
      </div>
      <Footer locale={locale} />
    </HomeLayout>
  )
}
