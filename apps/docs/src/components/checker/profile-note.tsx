import type { Report } from "beleglint"
import { accountingProfileOf, accountingText } from "@/lib/accounting-profiles"
import type { Locale } from "@/lib/i18n"

/** Below the verdict "Valid", for profiles that are not a full invoice. */
export function ProfileNote({ report, locale }: { report: Report; locale: Locale }) {
  const profile = accountingProfileOf(report)
  return profile ? <ProfileNoteText text={accountingText[locale].one(profile)} locale={locale} /> : null
}

export function ProfileNoteText({ text, locale }: { text: string; locale: Locale }) {
  const { link, path } = accountingText[locale]
  return (
    <p className="profile-note">
      {text} <a href={path}>{link}</a>
    </p>
  )
}
