import { homeText } from "@/lib/home"
import { i18n, type Locale } from "@/lib/i18n"
import { ogImage } from "@/lib/og-image"

export const revalidate = false
export const dynamicParams = false

/** For all pages without a picture of their own. */
export const GET = async (_req: Request, { params }: RouteContext<"/og/[locale]/home">) => ogImage(homeText[(await params).locale as Locale].title)

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
