// The ZUGFeRD / Factur-X profile of an invoice and what follows from it for the PDF.
// Rules: Factur-X 1.10 = ZUGFeRD 2.6 (8 December 2026), chapters 6.2, 6.3, 6.6.1 and 7.7. Compared with
// 2.5 only the version of the XRECHNUNG profile differs: it is that of the XRechnung now.
import type { Document } from "../dom.ts"
import type { PdfProfile } from "./types.ts"
import { table } from "./table.ts"

const RSM = "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"

export interface ProfileInfo {
  readonly profile: PdfProfile
  readonly fileName: "factur-x.xml" | "xrechnung.xml"
  /** fx:Version */
  readonly version: string
  /** What the XML is to the PDF: the same invoice, or only some data of it. */
  readonly relationship: "Alternative" | "Data"
}

const PROFILES: Readonly<Record<string, PdfProfile>> = table({
  "urn:factur-x.eu:1p0:minimum": "MINIMUM",
  "urn:factur-x.eu:1p0:basicwl": "BASIC WL",
  "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic": "BASIC",
  "urn:cen.eu:en16931:2017": "EN 16931",
  "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended": "EXTENDED",
})
const XRECHNUNG = /^urn:cen\.eu:en16931:2017#(?:compliant|conformant)#urn:xeinkauf\.de:kosit:(?:extension:)?xrechnung_(\d+\.\d+)(?:#|$)/

/**
 * ZUGFeRD 2.0 was the first with these profiles, but its PDFs differ: another file name and other metadata. An invoice
 * with its identifier is still valid by the rules, but does not belong in a PDF of today.
 */
export const isZugferd20 = (guideline: string): boolean => /^(?:urn:cen\.eu:en16931:2017#(?:compliant|conformant)#)?urn:zugferd\.de:2p0:/.test(guideline)

export const profileOf = (guideline: string): ProfileInfo | undefined => {
  const version = XRECHNUNG.exec(guideline)?.[1]
  if (version) return { profile: "XRECHNUNG", fileName: "xrechnung.xml", version, relationship: "Alternative" }
  const profile = PROFILES[guideline]
  return profile && { profile, fileName: "factur-x.xml", version: "1.0", relationship: profile === "MINIMUM" || profile === "BASIC WL" ? "Data" : "Alternative" }
}

/** The guideline identifier (BT-24) of a CII invoice, or what the document is instead. */
export const guidelineOf = (doc: Document): { readonly guideline: string } | { readonly root: string } => {
  const root = doc.documentElement
  if (root?.namespaceURI !== RSM || root.localName !== "CrossIndustryInvoice") return { root: root?.localName ?? "" }
  const child = (e: typeof root | undefined, name: string) => e?.children.find((c) => c.localName === name)
  return { guideline: child(child(child(root, "ExchangedDocumentContext"), "GuidelineSpecifiedDocumentContextParameter"), "ID")?.textContent?.trim() ?? "" }
}
