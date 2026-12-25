// What to tell someone whose invoice no rule set matches, if we know its specification.
import type { Syntax } from "./types.ts"

export const PEPPOL_BILLING = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"

export const hintFor = (id: string, syntax: Syntax | undefined): string | undefined => {
  if (id.startsWith(PEPPOL_BILLING))
    return syntax === "cii"
      ? "This is a Peppol BIS Billing 3 invoice in the CII syntax. beleglint checks Peppol invoices only in UBL."
      : 'This is a Peppol BIS Billing 3 invoice. The rules of OpenPeppol are not part of beleglint, but it can use them: pass --peppol on the command line, or loadPeppolRules() from "beleglint/peppol" to createValidator. See https://beleglint.vercel.app/docs/peppol'
  if (/\burn:(fdc:)?peppol\b/.test(id)) return `This invoice uses the Peppol specification ${id}. Of the Peppol specifications, beleglint can check only BIS Billing 3.`
  const xrechnung = /:xrechnung_(\d+\.\d+)/.exec(id)?.[1]
  if (xrechnung && Number.parseInt(xrechnung) >= 4)
    return `This invoice uses XRechnung ${xrechnung}, and this version of beleglint has no rules for it. If KoSIT has published them, a newer version of beleglint may have them; until then, ask for an invoice in XRechnung 3.0.`
  const en = /^urn:cen\.eu:en16931:(\d{4})/.exec(id)?.[1]
  if (en && en !== "2017") return `This invoice uses EN 16931:${en}, and this version of beleglint has rules only for EN 16931:2017. A newer version of beleglint may have them.`
  return undefined
}
