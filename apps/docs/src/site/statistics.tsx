"use client"

import { Analytics } from "@vercel/analytics/next"
import { pageAddress } from "@/lib/page-address"

/** Vercel Web Analytics. The privacy policy says what it records. */
export const Statistics = () => <Analytics beforeSend={(event) => ({ ...event, url: pageAddress(event.url) })} />
