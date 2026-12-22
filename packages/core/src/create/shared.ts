import type { XmlNode } from "./tree.ts"
import type { Adjustment } from "./types.ts"

/** XRechnung 3.0 */
export const SPECIFICATION = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0"
export const BUSINESS_PROCESS = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"

export interface Document {
  readonly root: XmlNode
  readonly namespaces: Readonly<Record<string, string>>
}

/** IBANs are often stored with spaces for reading. */
export const compactIban = (iban: string) => iban.replace(/\s+/g, "")

export const percentPart = (a: Adjustment): Extract<Adjustment, { percent: unknown }> | undefined => ("percent" in a && a.percent !== undefined ? a : undefined)

/** btoa takes a binary string; build it in parts because argument lists are limited. */
export const toBase64 = (bytes: Uint8Array): string => {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
