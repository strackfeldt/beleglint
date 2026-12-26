import Link from "next/link"
import { localize, type Locale, type Localized } from "@/lib/i18n"

/** The short names of the two pages, which German law expects on every page. */
export const legalPages: Localized<ReadonlyArray<readonly [label: string, path: string]>> = {
  en: [["Legal notice", "/legal-notice"], ["Privacy", "/privacy"]],
  de: [["Impressum", "/legal-notice"], ["Datenschutz", "/privacy"]],
}

export function LegalLinks({ locale, className }: { locale: Locale; className: string }) {
  return (
    <ul className={`flex flex-wrap gap-x-6 gap-y-2 ${className}`}>
      {legalPages[locale].map(([label, path]) => (
        <li key={path}>
          <Link href={localize(locale, path)} className="transition-colors hover:text-fd-foreground">
            {label}
          </Link>
        </li>
      ))}
    </ul>
  )
}
