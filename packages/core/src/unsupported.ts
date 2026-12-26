// What to tell someone whose invoice no rule set matches, if we know its specification.
import { type Explained, explained } from "./advice.ts"
import type { Report, RuleSet, Syntax } from "./types.ts"

export const PEPPOL_BILLING = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"

/** What may follow it. OpenPeppol's unit tests of its rule R004 accept the first, and expect the error of that rule for the second. */
const PEPPOL_ADDITIONS = ["#", "::"]
export const isPeppolBilling = (id: string) => id === PEPPOL_BILLING || PEPPOL_ADDITIONS.some((a) => id.startsWith(PEPPOL_BILLING + a))
/** The same for the current node, in XPath. White space around it is not allowed, as in all other rule sets. */
export const IS_PEPPOL_BILLING = `(${[`. = '${PEPPOL_BILLING}'`, ...PEPPOL_ADDITIONS.map((a) => `starts-with(., '${PEPPOL_BILLING}${a}')`)].join(" or ")}) and not(matches(., '\\s$'))`

/** What Peppol prescribes for the buyer's order number (BT-13) if an invoice only has the seller's (BT-14). */
export const NO_ORDER = "NA"

/** How the IDs of the rule sets in peppol-rules.ts start. */
export const PEPPOL_RULE_SETS = "peppol-bis-billing-"
/** The step in them that runs OpenPeppol's file. */
export const PEPPOL_STEP = "Peppol BIS Billing 3.0"

/** Whether the rule sets of peppol-rules.ts checked the document. A custom rule set can have a similar name. */
export const isPeppolReport = ({ ruleSet, steps }: Pick<Report, "ruleSet" | "steps">): boolean =>
  (ruleSet?.id === `${PEPPOL_RULE_SETS}ubl-invoice` || ruleSet?.id === `${PEPPOL_RULE_SETS}ubl-creditnote`) && steps.some((s) => s.name === PEPPOL_STEP)
/** Whether their file is not one that OpenPeppol published, as far as beleglint knows. The title says why. */
export const isUnofficialPeppol = (report: Pick<Report, "ruleSet" | "steps">): boolean => isPeppolReport(report) && /-(?:modified|unverified)$/.test(report.ruleSet!.version)

/** Why a Peppol invoice that was just written has not been checked. */
export const uncheckedPeppol = (problem: string): Explained =>
  explained(problem, "peppol-rules", 'Pass a validator that has them: createValidator({ customRuleSets: await loadPeppolRules() }) with loadPeppolRules from "beleglint/peppol" downloads them from OpenPeppol, readPeppolRules reads them from your files. Or use validate: false to write the invoice without checking it. See https://beleglint.tstr.app/docs/create#peppol')

/** What the report says about an identifier that goes on after Peppol's, like that of EHF in Norway. */
export const noteFor = (id: string, ruleSet: Pick<RuleSet, "id">): string | undefined =>
  id.startsWith(`${PEPPOL_BILLING}#`) && ruleSet.id.startsWith(PEPPOL_RULE_SETS)
    ? "the identifier names a further specification, whose own rules were not checked"
    : undefined

export const hintFor = (id: string, syntax: Syntax | undefined): Explained | undefined => {
  if (isPeppolBilling(id))
    return syntax === "cii"
      ? { message: "This is a Peppol BIS Billing 3 invoice in the CII syntax. beleglint checks Peppol invoices only in UBL." }
      : explained("This is a Peppol BIS Billing 3 invoice.", "peppol-rules", 'The rules of OpenPeppol are not part of beleglint, but it can use them: pass --peppol on the command line, or createValidator({ customRuleSets: await loadPeppolRules() }) with loadPeppolRules from "beleglint/peppol". See https://beleglint.tstr.app/docs/peppol')
  if (/\burn:(fdc:)?peppol\b/.test(id)) return { message: `This invoice uses the Peppol specification ${id}. Of the Peppol specifications, beleglint can check only BIS Billing 3.` }
  const xrechnung = /:xrechnung_(\d+\.\d+)/.exec(id)?.[1]
  if (xrechnung && Number.parseInt(xrechnung) >= 4)
    return { message: `This invoice uses XRechnung ${xrechnung}, and this version of beleglint has no rules for it. If KoSIT has published them, a newer version of beleglint may have them; until then, ask for an invoice in XRechnung 3.0.` }
  const en = /^urn:cen\.eu:en16931:(\d{4})/.exec(id)?.[1]
  if (en && en !== "2017") return { message: `This invoice uses EN 16931:${en}, and this version of beleglint has rules only for EN 16931:2017. A newer version of beleglint may have them.` }
  return undefined
}
