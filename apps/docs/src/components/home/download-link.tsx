"use client"

import type { ReactNode } from "react"
import { count } from "@/lib/events"

/** A link to a file of the desktop app that counts clicks. */
export function DownloadLink({ href, system, className, children }: { href: string; system: string; className?: string; children: ReactNode }) {
  return (
    <a href={href} className={className} onClick={() => count("Desktop download", { system })}>
      {children}
    </a>
  )
}
