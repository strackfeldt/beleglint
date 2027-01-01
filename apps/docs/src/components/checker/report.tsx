// How a report is shown, for one invoice and in the list of many invoices.
import { useEffect, useState } from "react"
import type { Finding, Report } from "beleglint"
import { localize, type Locale } from "@/lib/i18n"
import { schemaErrorKind } from "@/lib/schema-error-kinds"
import { NotInForceNote, ProfileNote } from "./profile-note"
import { bySeverity } from "./severity"
import { text, type CheckerText } from "./text"
import { textOf, verdictOf } from "./verdict"

export { verdictOf }

export type Titles = Readonly<Record<string, string>>

export function Verdict({ kind, title, text }: { kind: "valid" | "invalid" | "incomplete" | "busy"; title: string; text: string }) {
  return (
    <div className={`verdict ${kind}`}>
      <p className="title">{title}</p>
      <p>{text}</p>
    </div>
  )
}

/** The page about a finding in the rule reference. XML Schema errors share an ID and have a page for each kind. */
export const ruleUrl = ({ ruleId, message }: Pick<Finding, "ruleId" | "message">, locale: Locale) => {
  const id = ruleId === "XSD" ? (schemaErrorKind(message)?.id ?? ruleId) : /^(BR|PEPPOL|CII|UBL|FX-SCH|(DE|DK|GR|IS|IT|NL|NO|SE|SK)-[RS])-/.test(ruleId) ? ruleId : undefined
  return id && localize(locale, `/rules/${id}`)
}

/** "2 errors, 1 warning", or nothing if there are no findings. */
export const countsOf = ({ counts: { error, warning, information } }: Report, t: CheckerText) =>
  [error && t.errors(error), warning && t.warnings(warning), information && t.notes(information)].filter(Boolean).join(", ")

/** The titles of all rules; only `initial` until they are loaded. */
export const useTitles = (locale: Locale, initial: Titles) => {
  const [titles, setTitles] = useState(initial)
  useEffect(() => {
    const load = locale === "de" ? import("@/lib/rule-titles.de") : import("@/lib/rule-titles")
    void load.then((m) => setTitles(m.ruleTitles))
  }, [locale])
  return titles
}

interface FindingsProps {
  readonly report: Report
  readonly locale: Locale
  readonly titles: Titles
  readonly active?: string | undefined
  readonly onActive?: (rule: string | undefined) => void
}

export function Findings(props: FindingsProps) {
  const t = text[props.locale]
  const verdict = verdictOf(props.report)
  return (
    <>
      <Verdict kind={verdict} title={t.verdicts[verdict]} text={`${countsOf(props.report, t) || t.noFindings}${verdict === "incomplete" ? `. ${t.incomplete}` : ""}`} />
      <ProfileNote report={props.report} locale={props.locale} />
      <NotInForceNote report={props.report} locale={props.locale} />
      <FindingList {...props} />
    </>
  )
}

/** More than anyone reads, and few enough to show at once. */
const MAX_SHOWN = 1000

export function FindingList({ report, locale, titles, active, onActive }: FindingsProps) {
  const t = text[locale]
  const findings = report.findings.toSorted(bySeverity).slice(0, MAX_SHOWN)
  const more = report.findings.length + (report.omittedFindings ?? 0) - findings.length
  const problems = report.problems.slice(0, MAX_SHOWN)
  const moreProblems = report.problems.length + (report.omittedProblems ?? 0) - problems.length
  return (
    <>
      {problems.length > 0 && (
        <ul className="problems">
          {problems.map((p, i) => (
            <li key={i}>
              {p.ruleId && <code>{p.ruleId}</code>} {t.problem} {p.error}
            </li>
          ))}
        </ul>
      )}
      {moreProblems > 0 && <p className="muted">{t.moreProblems(moreProblems)}</p>}

      {findings.length > 0 && (
        <ol className="findings">
          {findings.map((f, i) => {
            const url = ruleUrl(f, locale)
            const title = f.ruleId === "XSD" ? schemaErrorKind(f.message)?.title[locale] : titles[f.ruleId]
            return (
              <li
                key={i}
                data-active={(active !== undefined && active === f.ruleId) || undefined}
                onMouseEnter={() => onActive?.(f.ruleId)}
                onMouseLeave={() => onActive?.(undefined)}
                onFocus={() => onActive?.(f.ruleId)}
                onBlur={() => onActive?.(undefined)}
              >
                <p className="rule">
                  <span className={`severity ${f.severity}`}>{t.severities[f.severity]}</span> {url ? <a href={url}>{f.ruleId}</a> : <span>{f.ruleId}</span>}
                </p>
                {title && <p className="problem">{title}</p>}
                <p className={title ? "muted" : undefined}>{textOf(f)}</p>
                {f.location && <code>{f.location}</code>}
                {f.line && <p className="muted">{t.line(f.line)}</p>}
              </li>
            )
          })}
        </ol>
      )}
      {more > 0 && <p className="muted">{t.more(more)}</p>}
    </>
  )
}

export function Facts({ report, t }: { report: Report; t: CheckerText }) {
  const { ruleSet, document, steps } = report
  return (
    <dl>
      {ruleSet && (
        <>
          <dt>{t.ruleSet}</dt>
          <dd>
            {ruleSet.title}
            <code>
              {ruleSet.id}@{ruleSet.version}
            </code>
          </dd>
        </>
      )}
      {document.attachment && (
        <>
          <dt>{t.embeddedFile}</dt>
          <dd>{document.attachment}</dd>
        </>
      )}
      {document.specificationId && (
        <>
          <dt>{t.specification}</dt>
          <dd>
            {document.profile}
            <code>{document.specificationId}</code>
          </dd>
        </>
      )}
      <dt>{t.steps}</dt>
      <dd>
        <ul>
          {steps.map((s) => (
            <li key={s.name}>
              {s.name}: <span className={s.status}>{t.statuses[s.status]}</span>
              {s.reason && <span className="muted"> ({t.reason(s.reason)})</span>}
            </li>
          ))}
        </ul>
      </dd>
      <dt>{t.time}</dt>
      <dd>{Math.round(report.durationMs)} ms</dd>
    </dl>
  )
}
