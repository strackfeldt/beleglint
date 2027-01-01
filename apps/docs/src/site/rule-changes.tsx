import { type Locale } from "@/lib/i18n"
import { ruleChanges } from "@/lib/rule-changes"
import { rulesText } from "@/lib/rules"
import { repoUrl } from "@/lib/shared"

export function RuleChanges({ id, locale }: { id: string; locale: Locale }) {
  const list = ruleChanges(id, locale)
  if (!list.length) return null
  return (
    <ul>
      {list.map((c) => (
        <li key={c.release}>
          <strong>{c.release}:</strong> {c.text}
        </li>
      ))}
    </ul>
  )
}

/** At the end of each page about a rule or an error. */
export function Feedback({ id, locale }: { id: string; locale: Locale }) {
  const t = rulesText[locale]
  return (
    <p className="mt-10 border-t pt-6 text-sm text-fd-muted-foreground">
      {t.feedback} <a href={`${repoUrl}/issues/new?title=${encodeURIComponent(`${id} (${locale}): `)}`}>{t.feedbackLink}</a>
    </p>
  )
}
