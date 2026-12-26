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
