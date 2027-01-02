import { RootProvider } from "fumadocs-ui/provider/next"
import type { Metadata } from "next"
import { Geist, Geist_Mono } from "next/font/google"
import type { ReactNode } from "react"
import type { Locale } from "@/lib/i18n"
import { isTestBuild } from "@/lib/operator"
import { openGraph } from "@/lib/page-metadata"
import { appName, description, siteUrl } from "@/lib/shared"
import { uiProvider } from "@/lib/ui-translations"
import { Statistics } from "./statistics"
import "@/app/global.css"

const sans = Geist({ subsets: ["latin"], variable: "--font-geist" })
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" })

const tagline = { en: "check, read and create e-invoices", de: "E-Rechnungen prüfen, lesen und erstellen" }

const testBuild = { en: "Test build: the details in the legal notice are not real.", de: "Testversion: Die Angaben im Impressum sind nicht echt." }

export const rootMetadata = (locale: Locale): Metadata => ({
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: ${tagline[locale]}`, template: `%s | ${appName}` },
  description: description[locale],
  icons: "/icon.svg",
  openGraph: openGraph(locale), // for the pages about errors, which have no address
  ...(isTestBuild ? { robots: { index: false, follow: false } } : {}),
})

export function Root({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <html lang={locale} className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <RootProvider i18n={uiProvider(locale)}>{children}</RootProvider>
        {isTestBuild && (
          <p data-test-build className="pointer-events-none fixed inset-x-0 bottom-0 z-50 bg-yellow-300 px-4 py-1.5 text-center text-sm font-medium text-black">
            {testBuild[locale]}
          </p>
        )}
        <Statistics />
      </body>
    </html>
  )
}
