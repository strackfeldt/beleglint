import { Analytics } from "@vercel/analytics/next"
import { RootProvider } from "fumadocs-ui/provider/next"
import type { Metadata } from "next"
import { Barlow } from "next/font/google"
import type { ReactNode } from "react"
import type { Locale } from "@/lib/i18n"
import { appName, description, siteUrl } from "@/lib/shared"
import { uiProvider } from "@/lib/ui-translations"
import "@/app/global.css"

const barlow = Barlow({ subsets: ["latin"], weight: ["400", "500", "600"] })

const tagline = { en: "e-invoice validation in TypeScript", de: "E-Rechnungen prüfen in TypeScript" }

export const rootMetadata = (locale: Locale): Metadata => ({
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: ${tagline[locale]}`, template: `%s | ${appName}` },
  description: description[locale],
  icons: "/icon.svg",
})

export function Root({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <html lang={locale} className={barlow.className} suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <RootProvider i18n={uiProvider(locale)}>{children}</RootProvider>
        <Analytics />
      </body>
    </html>
  )
}
