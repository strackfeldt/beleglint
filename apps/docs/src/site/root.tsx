import { Analytics } from "@vercel/analytics/next"
import { RootProvider } from "fumadocs-ui/provider/next"
import type { Metadata } from "next"
import { Geist, Geist_Mono } from "next/font/google"
import type { ReactNode } from "react"
import type { Locale } from "@/lib/i18n"
import { appName, description, siteUrl } from "@/lib/shared"
import { uiProvider } from "@/lib/ui-translations"
import "@/app/global.css"

const sans = Geist({ subsets: ["latin"], variable: "--font-geist" })
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" })

const tagline = { en: "check, read and create e-invoices", de: "E-Rechnungen prüfen, lesen und erstellen" }

export const rootMetadata = (locale: Locale): Metadata => ({
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: ${tagline[locale]}`, template: `%s | ${appName}` },
  description: description[locale],
  icons: "/icon.svg",
})

export function Root({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <html lang={locale} className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <RootProvider i18n={uiProvider(locale)}>{children}</RootProvider>
        <Analytics />
      </body>
    </html>
  )
}
