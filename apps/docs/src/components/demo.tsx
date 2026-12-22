"use client"

import { Checker } from "@beleglint/checker-ui"

const samples = [
  { label: "a valid XRechnung", url: "/samples/valid.xml" },
  { label: "one with three mistakes", url: "/samples/broken.xml" },
]

const ruleUrl = (id: string) => (/^(BR|PEPPOL|CII|UBL)-/.test(id) ? `/rules/${id}` : undefined)

export function Demo() {
  return <Checker samples={samples} ruleUrl={ruleUrl} />
}
