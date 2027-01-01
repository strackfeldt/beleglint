"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import type { ValidateOptions } from "beleglint"
import { handOver, type Target } from "@/lib/hand-over"
import { localize, type Locale } from "@/lib/i18n"

const paths: Record<Target, string> = { checker: "/checker", viewer: "/viewer", correction: "/correct" }

/** A link to a page that opens this file there. In a new tab, the page starts empty. */
export function HandOverLink({ to, file, rules, locale, className, children }: { to: Target; file: () => File; rules?: ValidateOptions; locale: Locale; className?: string; children: ReactNode }) {
  return (
    <Link
      href={localize(locale, paths[to])}
      className={className}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) handOver(to, [file()], rules)
      }}
    >
      {children}
    </Link>
  )
}
