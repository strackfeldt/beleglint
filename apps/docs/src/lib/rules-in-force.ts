// What to say if beleglint has no version of the rules for the date that counts. The website and the desktop app
// say it in the same words. It is no warning: any invoice from before the first version is such a case, and most
// of them are checked correctly.
import type { Report } from "beleglint"

type Locale = "en" | "de"

const day = (date: string, locale: Locale) => new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date))

/** A sentence about the rules used instead, or nothing if they were in force. */
export const notInForceText = ({ ruleSet }: Pick<Report, "ruleSet">, locale: Locale): string | undefined => {
  const used = ruleSet?.notInForce
  if (!used) return undefined
  const date = day(used.date, locale)
  const isEarlier = used.date < used.validFrom
  const limit = day(isEarlier ? used.validFrom : used.validUntil!, locale)
  if (locale === "de") return `beleglint hat keine Regeln für den ${date}. Geprüft wurde mit denen, die ${isEarlier ? `ab dem ${limit} gelten` : `vor dem ${limit} galten`}.`
  return `beleglint has no rules for ${date}. The check used those in force ${isEarlier ? "from" : "before"} ${limit}.`
}
