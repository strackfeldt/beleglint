"use client"

// Checks many invoices in the browser and lists the results. Reports and texts are those of the checker
// on the home page.
import { memo, useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import { bySeverity } from "@/components/checker/severity"
import { NotInForceNote, ProfileNote, ProfileNoteText } from "@/components/checker/profile-note"
import { countsOf, Facts, FindingList, textOf, useTitles, verdictOf, type Titles } from "@/components/checker/report"
import { text as checkerText } from "@/components/checker/text"
import { accountingProfileOf, accountingText } from "@/lib/accounting-profiles"
import { takeOver } from "@/lib/hand-over"
import type { Locale } from "@/lib/i18n"
import type { Outcome } from "./check-file"
import { download, toCsv } from "./csv"
import { sourcesOf, type Source } from "./files"
import { reasonOf, text, type Status } from "./text"
import { useBatch, type Batch } from "./use-batch"
import "@/components/checker/checker.css"
import "./batch.css"

/** What needs attention comes first. */
const STATUSES = ["invalid", "incomplete", "failed", "valid"] as const
const PAGE = 100

const statusOf = (outcome: Outcome): Status => ("report" in outcome ? verdictOf(outcome.report) : "failed")

/** Findings that the worker has left out, see `maxFindings`. */
const hiddenOf = ({ report }: Extract<Outcome, { report: unknown }>) => report.counts.error + report.counts.warning + report.counts.information - report.findings.length

export const csvOf = ({ files, outcomes }: Pick<Batch, "files" | "outcomes">, locale: Locale, titles: Titles) => {
  const t = text[locale]
  const rows = files.map(({ path }, i) => {
    const outcome = outcomes[i]
    if (!outcome) return [path, t.waiting, "", "", "", "", "", "", ""]
    const status = t.statuses[statusOf(outcome)]
    if ("error" in outcome) return [path, status, "", "", "", reasonOf(outcome.error, locale), "", "", ""]
    const { report } = outcome
    const { error, warning, information } = report.counts
    // A rule often fires on many lines of an invoice; once is enough here.
    const findings = new Set(report.findings.toSorted(bySeverity).map((f) => `${f.ruleId}: ${titles[f.ruleId] ?? textOf(f).trim()}`))
    const hidden = hiddenOf(outcome)
    const profile = accountingProfileOf(report)
    return [
      path,
      status,
      error,
      warning,
      information,
      [...findings, ...(hidden > 0 ? [t.hiddenShort(hidden)] : [])].join("; "),
      report.ruleSet ? `${report.ruleSet.id}@${report.ruleSet.version}` : "",
      report.document.specificationId?.trim() ?? "",
      profile ? accountingText[locale].one(profile) : "",
    ]
  })
  return toCsv([t.columns, ...rows], t.separator)
}

export function BatchChecker({ locale }: { locale: Locale }) {
  const t = text[locale]
  const { batch, open, resume, cancel, clear } = useBatch()
  const { phase, files, outcomes, skipped, problem } = batch
  const titles = useTitles(locale, {})
  const [dragging, setDragging] = useState(false)
  const [filter, setFilter] = useState<Status | "all">("all")
  const [shown, setShown] = useState(PAGE)
  const heading = useRef<HTMLParagraphElement>(null)

  const start = (sources: ReadonlyArray<Source>) => {
    if (!sources.length) return
    setFilter("all")
    setShown(PAGE)
    void open(sources)
  }
  useEffect(() => {
    const sources = takeOver("batch")
    if (sources) void open(sources)
  }, [open])

  // The button that was pressed is gone in the next phase; continue at the heading with the keyboard.
  const before = useRef(phase)
  useEffect(() => {
    if (before.current !== phase && document.activeElement === document.body) heading.current?.focus({ preventScroll: true })
    before.current = phase
  }, [phase])

  const groups = useMemo(() => {
    const all = { all: [] as number[], valid: [] as number[], invalid: [] as number[], incomplete: [] as number[], failed: [] as number[] }
    outcomes.forEach((outcome, i) => {
      if (!outcome) return
      all.all.push(i)
      all[statusOf(outcome)].push(i)
    })
    return all
  }, [outcomes])
  const accounting = useMemo(() => outcomes.filter((o) => o && "report" in o && accountingProfileOf(o.report)).length, [outcomes])
  const checked = groups.all.length
  const busy = phase === "collecting" || phase === "running"
  const rows = groups[filter]

  const title = {
    idle: t.drop,
    collecting: t.collecting,
    running: t.running,
    stopped: t.stopped(files.length - checked),
    done: files.length ? t.done(checked) : t.nothing,
  }[phase]
  const heard = phase === "done" || phase === "stopped" ? STATUSES.filter((s) => groups[s].length).map((s) => `${t.statuses[s]}: ${groups[s].length}`) : []

  const status = (
    <p ref={heading} tabIndex={-1} role="status" className="title">
      {title}
      {heard.length > 0 && <span className="sr-only">. {heard.join(", ")}</span>}
    </p>
  )

  return (
    <div
      className="checker batch"
      data-dragging={(dragging && !busy) || undefined}
      onDragOver={(e) => (e.preventDefault(), setDragging(true))}
      onDragLeave={(e: DragEvent<HTMLDivElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (!busy) start(sourcesOf(e.dataTransfer))
      }}
    >
      <div className="panel">
        {!files.length && !busy ? (
          <div className="start">
            {status}
            <p className="muted">{skipped > 0 ? t.skipped(skipped) : t.formats}</p>
            <div className="choices">
              <Choose label={t.files} primary onChoose={start} />
              <Choose label={t.folder} folder onChoose={start} />
            </div>
            <p className="muted native">{t.native}</p>
          </div>
        ) : (
          <>
            <div className="head">
              <div className="summary">
                {status}
                {phase === "running" && (
                  <div className="progress">
                    <progress value={checked} max={files.length} aria-label={t.running} />
                    <span className="muted">{t.progress(checked, files.length)}</span>
                  </div>
                )}
                {problem && <p className="error">{reasonOf(problem, locale)}</p>}
                {skipped > 0 && !busy && <p className="muted">{t.skipped(skipped)}</p>}
                {/* Once for all of them; in the list, a few words mark each file. The element is always there, so that
                    screen readers announce the note when it appears. */}
                <div role="status">{accounting > 0 && !busy && <ProfileNoteText text={accountingText[locale].many(accounting)} locale={locale} />}</div>
              </div>
              <div className="actions">
                {busy ? (
                  <button type="button" className="button outline" onClick={cancel}>
                    {t.cancel}
                  </button>
                ) : (
                  <>
                    <button type="button" className="button" onClick={clear}>
                      {t.clear}
                    </button>
                    {phase === "stopped" && (
                      <button type="button" className="button outline" onClick={() => void resume()}>
                        {t.resume}
                      </button>
                    )}
                    <button type="button" className="button primary" onClick={() => download(`${t.file}-${new Date().toLocaleDateString("sv")}.csv`, csvOf(batch, locale, titles))}>
                      {t.csv}
                    </button>
                  </>
                )}
              </div>
            </div>

            {phase !== "collecting" && (
              <div className="switch" role="group" aria-label={t.show}>
                {(["all", ...STATUSES] as const).map((name) => (
                  <button key={name} type="button" aria-pressed={filter === name} onClick={() => (setFilter(name), setShown(PAGE))}>
                    {name === "all" ? t.all : t.statuses[name]} <span className="number">{groups[name].length}</span>
                  </button>
                ))}
              </div>
            )}

            {rows.length > 0 ? (
              <ul className="files">
                {rows.slice(0, shown).map((i) => (
                  <Row key={i} path={files[i]!.path} outcome={outcomes[i]!} locale={locale} titles={titles} />
                ))}
              </ul>
            ) : (
              phase !== "collecting" && <p className="none muted">{t.none}</p>
            )}
            {rows.length > shown && (
              <p className="more">
                <button type="button" className="button outline" onClick={() => setShown(shown + PAGE)}>
                  {t.more(Math.min(PAGE, rows.length - shown))}
                </button>
              </p>
            )}
          </>
        )}
        <p className="drop-hint" aria-hidden={!dragging}>
          {t.dropNow}
        </p>
      </div>
    </div>
  )
}

function Choose({ label, primary = false, folder = false, onChoose }: { label: string; primary?: boolean; folder?: boolean; onChoose: (files: ReadonlyArray<File>) => void }) {
  return (
    <label className={`button ${primary ? "primary" : "outline"}`}>
      <input
        type="file"
        multiple
        {...(folder ? { webkitdirectory: "" } : { accept: ".xml,.pdf,application/xml,text/xml,application/pdf" })}
        onChange={(e) => {
          onChoose([...(e.target.files ?? [])])
          e.target.value = "" // so that the same files can be chosen again after a fix
        }}
      />
      {label}
    </label>
  )
}

/** Its details are only rendered while they are open; there can be thousands of findings in all. */
export const Row = memo(function Row({ path, outcome, locale, titles }: { path: string; outcome: Outcome; locale: Locale; titles: Titles }) {
  const [open, setOpen] = useState(false)
  const t = text[locale]
  const c = checkerText[locale]
  const status = statusOf(outcome)
  const profile = "report" in outcome ? accountingProfileOf(outcome.report) : undefined
  const slash = path.lastIndexOf("/", path.length - 2) + 1
  return (
    <li>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="file">
            <bdi className="path">
              {slash > 0 && <span className="muted">{path.slice(0, slash)}</span>}
              {path.slice(slash)}
            </bdi>
            <span className="muted detail">{"report" in outcome ? [profile && accountingText[locale].short(profile), countsOf(outcome.report, c)].filter(Boolean).join(", ") : reasonOf(outcome.error, locale)}</span>
          </span>
          <span className={`status ${status}`}>{t.statuses[status]}</span>
        </summary>
        {open && (
          <div className="details">
            {"error" in outcome ? (
              <p className="note">{reasonOf(outcome.error, locale)}</p>
            ) : (
              <>
                {status === "incomplete" && <p className="note">{c.incomplete}</p>}
                {!countsOf(outcome.report, c) && <p className="note">{c.noFindings}</p>}
                <ProfileNote report={outcome.report} locale={locale} />
                <NotInForceNote report={outcome.report} locale={locale} />
                <FindingList report={outcome.report} locale={locale} titles={titles} />
                {hiddenOf(outcome) > 0 && <p className="note muted">{t.hidden(hiddenOf(outcome))}</p>}
                <div className="how">
                  <Facts report={outcome.report} t={c} />
                </div>
              </>
            )}
          </div>
        )}
      </details>
    </li>
  )
})
