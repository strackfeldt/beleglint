"use client"

import { track } from "@vercel/analytics"
import type { ReactNode } from "react"

/** A link to a file of the desktop app that counts clicks in Vercel Web Analytics, which adds the page itself. */
export function DownloadLink({ href, system, className, children }: { href: string; system: string; className?: string; children: ReactNode }) {
  return (
    <a href={href} className={className} onClick={() => track("Desktop download", { system })}>
      {children}
    </a>
  )
}
