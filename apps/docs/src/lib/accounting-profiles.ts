// What a valid file in the profiles MINIMUM and BASIC WL is, and what it is not. The website and the desktop
// app say it in the same words. Source, for both profiles: "Es stellt somit eine Buchungshilfe dar. In Deutschland
// nach UStG als vollständige Rechnung anerkannt: Nein", https://www.ferd-net.de/standards/zugferd-faq.
// The French publisher of Factur-X does not say this, so the texts name FeRD and Germany.

/** By rule set. */
export const ACCOUNTING_PROFILES: ReadonlyMap<string, string> = new Map([
  ["zugferd-minimum", "MINIMUM"],
  ["zugferd-basic-wl", "BASIC WL"],
])

interface Checked {
  readonly valid: boolean
  readonly complete: boolean
  readonly ruleSet?: { readonly id: string } | null | undefined
}

/** The name of the profile, if the file is valid but FeRD does not regard its profile as a full invoice. */
export const accountingProfileOf = ({ valid, complete, ruleSet }: Checked) => (valid && complete && ruleSet ? ACCOUNTING_PROFILES.get(ruleSet.id) : undefined)

const en = {
  one: (profile: string) => `The file follows the rules of the ${profile} profile. FeRD, the publisher of ZUGFeRD, regards this profile as an accounting aid. In Germany, it does not count as a full invoice.`,
  many: (n: number) =>
    `${n === 1 ? "1 valid file uses" : `${n} valid files use`} the profile MINIMUM or BASIC WL. FeRD, the publisher of ZUGFeRD, regards these profiles as accounting aids. In Germany, they do not count as full invoices.`,
  short: (profile: string) => `${profile}, accounting aid`,
  link: "About the profiles",
  path: "/docs/rule-sets#zugferd-and-factur-x",
}

export const accountingText: Readonly<Record<"en" | "de", typeof en>> = {
  en,
  de: {
    one: (profile) => `Die Datei folgt den Regeln des Profils ${profile}. Das FeRD, der Herausgeber von ZUGFeRD, sieht dieses Profil als Buchungshilfe an. In Deutschland gilt es nicht als vollständige Rechnung.`,
    many: (n) =>
      `${n === 1 ? "1 gültige Datei hat" : `${n} gültige Dateien haben`} das Profil MINIMUM oder BASIC WL. Das FeRD, der Herausgeber von ZUGFeRD, sieht diese Profile als Buchungshilfen an. In Deutschland gelten sie nicht als vollständige Rechnungen.`,
    short: (profile) => `${profile}, Buchungshilfe`,
    link: "Mehr zu den Profilen",
    path: "/de/docs/rule-sets#zugferd-und-factur-x",
  },
}
