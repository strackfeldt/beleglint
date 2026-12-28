"use client"

import { useRouter } from "next/navigation"
import { handOver } from "@/lib/hand-over"
import { localize, type Locale } from "@/lib/i18n"
import { button } from "./styles"

/** Asks for an invoice and shows it on the page of the viewer. */
export function OpenInViewer({ locale, label }: { locale: Locale; label: string }) {
  const router = useRouter()
  return (
    <label className={`${button.primary} relative has-focus-visible:ring-2 has-focus-visible:ring-fd-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-fd-background`}>
      <input
        type="file"
        accept=".xml,.pdf,application/xml,text/xml,application/pdf"
        className="pointer-events-none absolute size-px opacity-0"
        onChange={(e) => {
          const [file] = e.target.files ?? []
          e.target.value = "" // so that the same file can be chosen again
          if (!file) return
          handOver("viewer", [file])
          router.push(localize(locale, "/viewer"))
        }}
      />
      {label}
    </label>
  )
}
