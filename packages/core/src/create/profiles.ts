// What createInvoice can write. All profiles share the EN 16931 model; a profile adds rules to it, and
// with them required fields. A new profile is an entry here and its input type in ProfileInputs.
import type { Profile } from "./types.ts"

export interface ProfileDefinition {
  /** BT-24 */
  readonly specification: string
  /** BT-23 */
  readonly businessProcess?: string
  /** Families of rules the profile has beyond EN 16931, by the start of their IDs. */
  readonly adds: ReadonlyArray<RuleFamily>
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
}

export const profileOf = (name: Profile = "xrechnung"): ProfileDefinition => {
  if (!Object.hasOwn(PROFILES, name)) throw new TypeError(`Unknown profile ${JSON.stringify(name)}. Use ${Object.keys(PROFILES).map((p) => `"${p}"`).join(" or ")}.`)
  return PROFILES[name]
}

/** Whether the rules of the profile include this one. */
export const hasRule = (profile: ProfileDefinition, ruleId: string): boolean => {
  const family = FAMILIES.find((f) => ruleId.startsWith(f))
  return family === undefined || profile.adds.includes(family)
}
