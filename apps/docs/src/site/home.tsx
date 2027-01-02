import Link from "next/link"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import type { ReactNode } from "react"
import { AppTour } from "@/components/home/app-tour"
import { CheckButton } from "@/components/home/check-button"
import { Downloads } from "@/components/home/downloads"
import { OpenInViewer } from "@/components/home/open-in-viewer"
import { button, link } from "@/components/home/styles"
import { XmlToPaper } from "@/components/home/xml-to-paper"
import { Install } from "@/components/install"
import { JsonLd } from "@/components/json-ld"
import { commonRules, homeText, snippets } from "@/lib/home"
import { localize, type Locale } from "@/lib/i18n"
import { businessRules, shortTitle } from "@/lib/rules"
import { homeStructuredData, websiteStructuredData } from "@/lib/structured-data"
import { SampleChecker } from "./checker"
import { Footer } from "./footer"

const heading = "text-3xl font-semibold tracking-[-0.025em] text-balance md:text-[40px] md:leading-[1.1]"
const lead = "text-lg text-pretty text-fd-muted-foreground"

function Section({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-14 border-t">
      <div className="mx-auto w-full max-w-6xl px-4 py-20 md:py-28">{children}</div>
    </section>
  )
}

export function Home({ locale }: { locale: Locale }) {
  const t = homeText[locale]
  return (
    <>
      <JsonLd data={homeStructuredData(locale)} />
      <JsonLd data={websiteStructuredData} />
      <div className="mx-auto w-full max-w-6xl px-4 pt-14 pb-20 md:pt-20 md:pb-28">
        <h1 className="max-w-4xl text-[44px] leading-[1.02] font-semibold tracking-[-0.04em] text-balance md:text-[64px]">{t.title}</h1>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
          <p className={`max-w-xl ${lead}`}>{t.intro}</p>
          <div className="flex flex-wrap gap-2">
            <CheckButton>{t.check}</CheckButton>
            <Link href={localize(locale, "/desktop")} className={button.secondary}>
              {t.getApp}
            </Link>
          </div>
        </div>
        <section aria-labelledby="mistakes-title" className="mt-12 md:mt-16">
          <h2 id="mistakes-title" className="text-2xl font-semibold tracking-[-0.02em]">
            {t.mistakes}
          </h2>
          <p className="mt-1.5 text-fd-muted-foreground">{t.mistakesText}</p>
          <div className="mt-5 max-sm:-mx-2">
            <SampleChecker locale={locale} />
          </div>
          <p className="mx-auto mt-4 max-w-3xl text-center text-sm text-balance text-fd-muted-foreground">{t.privacy}</p>
        </section>
      </div>

      <Section id="viewer">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="viewer-title" className={heading}>
            {t.viewer}
          </h2>
          <div>
            <p className={`mb-6 ${lead}`}>{t.viewerText}</p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <OpenInViewer locale={locale} label={t.open} />
              <Link href={localize(locale, "/viewer")} className={link}>
                {t.viewerLink}
              </Link>
            </div>
          </div>
        </div>
        <div className="mt-14">
          <XmlToPaper locale={locale} label={t.viewerPicture} />
        </div>
      </Section>

      <Section id="desktop">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="desktop-title" className={heading}>
            {t.desktop}
          </h2>
          <div>
            <p className={`mb-6 ${lead}`}>{t.desktopText}</p>
            <Downloads locale={locale} />
            <p className="mt-4">
              <Link href={localize(locale, "/desktop")} className={link}>
                {t.desktopLink}
              </Link>
            </p>
          </div>
        </div>
        <div className="mt-14">
          <AppTour locale={locale} label={t.tour} stops={t.stops} />
        </div>
      </Section>

      <Section id="code">
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[2fr_3fr]">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <h2 id="code-title" className={heading}>
              {t.code}
            </h2>
            <p className={`mt-4 ${lead}`}>{t.codeText}</p>
            <Install name="beleglint" />
            <ul className="mt-6 flex flex-col gap-2">
              {t.codeLinks.map(([label, url]) => (
                <li key={url}>
                  <Link href={localize(locale, url)} className={link}>
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex min-w-0 flex-col gap-8">
            {(
              [
                [t.validate, "ts", snippets.validate],
                [t.create, "ts", snippets.create],
                [t.createPdf, "ts", snippets.createPdf],
                [t.terminal, "text", snippets.terminal],
              ] as const
            ).map(([title, lang, code]) => (
              <div key={title} className={lang === "text" ? "wrap-code" : undefined}>
                <h3 className="font-medium">{title}</h3>
                <ServerCodeBlock lang={lang} code={code} />
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section id="trust">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="trust-title" className={heading}>
            {t.trust}
          </h2>
          <div>
            <p className={lead}>{t.trustText}</p>
            <p className="mt-4">
              <Link href={`${localize(locale, "/docs/conformance")}#${t.conformanceAnchor}`} className={link}>
                {t.conformance}
              </Link>
            </p>
          </div>
        </div>
        <div className="mt-14 grid gap-x-12 gap-y-10 md:grid-cols-2">
          {(
            [
              [t.checkedTitle, t.checked, true],
              [t.notCheckedTitle, t.notChecked, false],
            ] as const
          ).map(([title, items, yes]) => (
            <div key={title}>
              <h3 className="pb-3 font-medium">{title}</h3>
              <ul>
                {items.map(([name, detail, url]) => (
                  <li key={name} className="flex gap-3 border-t py-3 text-[15px]">
                    <svg aria-hidden="true" viewBox="0 0 16 16" className={`mt-1 size-4 shrink-0 ${yes ? "text-fd-primary" : "text-fd-muted-foreground"}`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <path d={yes ? "m3 8.5 3.2 3.2L13 4.8" : "M4 8h8"} />
                    </svg>
                    <div>
                      <p>
                        {url ? (
                          <Link href={localize(locale, url)} className={link}>
                            {name}
                          </Link>
                        ) : (
                          name
                        )}
                      </p>
                      <p className="text-sm text-fd-muted-foreground">{detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Section>

      <Section id="rules">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="rules-title" className={heading}>
            {t.rules}
          </h2>
          <div>
            <p className={lead}>{t.rulesText(businessRules.length)}</p>
            <p className="mt-4">
              <Link href={localize(locale, "/rules")} className={link}>
                {t.allRules}
              </Link>
            </p>
          </div>
        </div>
        <ul className="mt-14 grid gap-x-12 md:grid-cols-2">
          {commonRules.map((id) => (
            <li key={id} className="border-t">
              <Link href={localize(locale, `/rules/${id}`)} prefetch={false} className="grid gap-x-4 py-3 text-[15px] sm:grid-cols-[6rem_1fr] transition-colors hover:bg-fd-muted">
                <span className="text-fd-muted-foreground">{id}</span>
                <span className="first-letter:uppercase">{shortTitle(id, locale)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <section aria-labelledby="closing-title" className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-12 gap-y-8 px-4 py-20 md:py-28">
          <h2 id="closing-title" className={`max-w-xl ${heading}`}>
            {t.closing}
          </h2>
          <div className="flex flex-wrap gap-2">
            <CheckButton>{t.check}</CheckButton>
            <Link href={localize(locale, "/docs")} className={button.secondary}>
              {t.docs}
            </Link>
          </div>
        </div>
      </section>
      <Footer locale={locale} />
    </>
  )
}
