"use client"

import { Analytics } from "@vercel/analytics/react"
import { usePathname } from "next/navigation"
import { pageAddress, shortenReferrer } from "@/lib/page-address"

// Vercel's script adds the referrer to the first page view by itself, and `beforeSend` does not get to see it.
// This runs before the script is loaded.
if (typeof document !== "undefined") shortenReferrer(document)

/**
 * Vercel Web Analytics. The privacy policy says what it records: change both together.
 *
 * This is what the component for Next.js does, except that it would build a route name that contains the names of
 * parameters whose value is part of the path.
 */
export function Statistics() {
  const path = usePathname()
  return (
    <Analytics
      framework="next"
      path={path}
      route={path}
      beforeSend={withoutParameters}
      // Set by Vercel during the build.
      basePath={process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_BASEPATH}
      configString={process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_CLIENT_CONFIG}
    />
  )
}

const withoutParameters = <T extends { url: string }>(event: T): T => ({ ...event, url: pageAddress(event.url) })
