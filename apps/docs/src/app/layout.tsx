import { Analytics } from "@vercel/analytics/next"
import { RootProvider } from "fumadocs-ui/provider/next"
import type { Metadata } from "next"
import { Barlow } from "next/font/google"
import { appName, description, siteUrl } from "@/lib/shared"
import "./global.css"

const barlow = Barlow({ subsets: ["latin"], weight: ["400", "500", "600"] })

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: e-invoice validation in TypeScript`, template: `%s | ${appName}` },
  description,
  icons: "/icon.svg",
}

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={barlow.className} suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <RootProvider>{children}</RootProvider>
        <Analytics />
      </body>
    </html>
  )
}
