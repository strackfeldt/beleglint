"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { handOver, type Target } from "@/lib/hand-over"
import { localize, type Locale } from "@/lib/i18n"

const paths: Record<Target, string> = { checker: "/", batch: "/batch", viewer: "/viewer" }

/** A link to a page that opens this file there. In a new tab, the page starts empty. */
export function HandOverLink({ to, file, locale, className, children }: { to: Target; file: () => File; locale: Locale; className?: string; children: ReactNode }) {
  return (
    <Link
      href={`${localize(locale, paths[to])}${to === "checker" ? "#checker" : ""}`}
      className={className}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) handOver(to, [file()])
      }}
    >
      {children}
    </Link>
  )
}
