// What createInvoice can write. All profiles share the EN 16931 model; a profile adds rules to it, and
// with them required fields. A new profile is an entry here and its input type in ProfileInputs.
import { NO_ORDER, PEPPOL_BILLING } from "../unsupported.ts"
import type { Profile } from "./types.ts"

export interface ProfileDefinition {
  /** BT-24 */
  readonly specification: string
  /** BT-23 */
  readonly businessProcess?: string
  /** Families of rules the profile has beyond EN 16931, by the start of their IDs. */
  readonly adds: ReadonlyArray<RuleFamily>
  /** What UBL calls the scheme of the tax number (BT-32), default "FC". */
  readonly taxNumberScheme?: string
  /** What UBL has for the buyer's order number (BT-13) if there is only the seller's, default "". */
  readonly noOrder?: string
  /** Peppol exists only in UBL here, has conditions of its own, and its rules come from the caller. */
  readonly isPeppol?: true
  /** ZUGFeRD EXTENDED exists only in CII, and has fields that EN 16931 does not have. */
  readonly isExtended?: true
}

const FAMILIES = ["BR-DE-", "PEPPOL-EN16931-"] as const
type RuleFamily = (typeof FAMILIES)[number]

const PROFILES: Readonly<Record<Profile, ProfileDefinition>> = {
  xrechnung: {
    specification: "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0",
    businessProcess: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0",
    adds: ["BR-DE-", "PEPPOL-EN16931-"],
  },
  en16931: { specification: "urn:cen.eu:en16931:2017", adds: [] },
  peppol: {
    specification: PEPPOL_BILLING,
    businessProcess: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0",
    adds: ["PEPPOL-EN16931-"],
    // As in OpenPeppol's examples. The Norwegian rule NO-R-002 finds the tax number only with this one.
    taxNumberScheme: "TAX",
    noOrder: NO_ORDER,
    isPeppol: true,
  },
  extended: { specification: "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended", adds: [], isExtended: true },
}

/** What the rules of EXTENDED call those of EN 16931 that have another name there; undefined if there is no such rule. A test compares them with the file. */
const EXTENDED_RULES: Readonly<Record<string, string | undefined>> = {
  ...Object.fromEntries(["BR-22", "BR-23", "BR-26", "BR-38", "BR-44"].map((id) => [id, `BR-FXEXT-${id}`])),
  "BR-CO-04": "BR-FXEXT-CO-04",
  ...Object.fromEntries(["BR-27", "BR-28", "BR-54", "BR-CO-17", "BR-O-02", "BR-O-03", "BR-O-04", "BR-O-11", "BR-CL-01", "BR-CL-08"].map((id) => [id, undefined])),
}
/** The name of a rule in this profile. */
export const nameOf = (profile: ProfileDefinition, ruleId: string): string | undefined => {
  // Which version of EN 16931 checks a Peppol invoice is up to the validator, and 1.3.17 has other names for the rules on L and M.
  if (profile.isPeppol) return /^BR-A[FG]-/.test(ruleId) ? undefined : ruleId
  if (!profile.isExtended) return ruleId
  if (Object.hasOwn(EXTENDED_RULES, ruleId)) return EXTENDED_RULES[ruleId]
  return ruleId.replace(/^BR-AF-/, "BR-IG-").replace(/^BR-AG-/, "BR-IP-")
}

export const profileOf = (name: Profile = "xrechnung"): ProfileDefinition => {
  if (!Object.hasOwn(PROFILES, name)) throw new TypeError(`Unknown profile ${JSON.stringify(name)}. Use ${new Intl.ListFormat("en", { type: "disjunction" }).format(Object.keys(PROFILES).map((p) => `"${p}"`))}.`)
  return PROFILES[name]
}

/** Whether the rules of the profile include this one. */
export const hasRule = (profile: ProfileDefinition, ruleId: string): boolean => {
  const family = FAMILIES.find((f) => ruleId.startsWith(f))
  return family === undefined || profile.adds.includes(family)
}
