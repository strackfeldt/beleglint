import type { Report } from "beleglint"
import { accountingProfileOf, accountingText } from "@/lib/accounting-profiles"
import type { Locale } from "@/lib/i18n"
import { notInForceText } from "@/lib/rules-in-force"

/** Below the verdict "Valid", for profiles that are not a full invoice. */
export function ProfileNote({ report, locale }: { report: Report; locale: Locale }) {
  const profile = accountingProfileOf(report)
  return profile ? <ProfileNoteText text={accountingText[locale].one(profile)} locale={locale} /> : null
}

/** Below any verdict, if beleglint has no rules for the date of the invoice. */
export function NotInForceNote({ report, locale }: { report: Report; locale: Locale }) {
  const text = notInForceText(report, locale)
  return text ? <p className="profile-note">{text}</p> : null
}

export function ProfileNoteText({ text, locale }: { text: string; locale: Locale }) {
  const { link, path } = accountingText[locale]
  return (
    <p className="profile-note">
      {text} <a href={path}>{link}</a>
    </p>
  )
}
