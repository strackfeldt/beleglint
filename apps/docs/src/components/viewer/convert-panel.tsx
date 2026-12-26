"use client"

// The invoice in the other syntax, or as a ZUGFeRD PDF. Quiet buttons below the sheet; everything else only
// appears after one was pressed. Nothing is offered that breaks the rules, and no difference is left unsaid.
import { useEffect, useRef, useState, type ReactNode } from "react"
import type { Report } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { ProfileNote } from "@/components/checker/profile-note"
import { countsOf, FindingList, useTitles, verdictOf } from "@/components/checker/report"
import { startValidator } from "@/components/checker/start-validator"
import { text as checkerText } from "@/components/checker/text"
import type { Locale } from "@/lib/i18n"
import { invoiceCheck } from "./check-invoice"
import type { Converted, Target } from "./convert"
import type { ConvertRequest, ConvertResponse } from "./convert.worker"
import { describe, fieldOf } from "./fields"
import { paymentFacts, type Topic } from "./payment"
import type { Refusal } from "./pdf"
import type { PdfRequest, PdfResponse } from "./pdf.worker"
import { runWorker } from "./run-worker"
import { text } from "./text"
import { safeFileName, save } from "./untrusted"

type State =
  | { readonly phase: "idle" }
  | { readonly phase: "working" }
  /** `isFinal`: trying again changes nothing. */
  | { readonly phase: "failed"; readonly message: string; readonly isFinal?: boolean }
  /** `report` is missing if the invoice could not even be written, `pdf` also if it breaks the rules. */
  | { readonly phase: "done"; readonly converted: Converted; readonly report?: Report; readonly pdf?: Uint8Array }

const CONVERT_LIMIT_MS = 30_000
/** An invoice of 40,000 lines takes about 6 seconds. */
const DRAW_LIMIT_MS = 60_000
const MAX_FINDINGS = 100
/** Rows that are shown at once; a hostile file could have a million. */
const SHOWN = 1000

export function Convert({ bytes, original, name, locale }: { bytes: Uint8Array; original: ReadResult; name: string; locale: Locale }) {
  const isCii = original.document.syntax === "cii"
  const other: Target = isCii ? "ubl" : "cii"
  const t = text[locale].convert
  const [to, setTo] = useState<Target | "pdf">(other)
  const [state, setState] = useState<State>({ phase: "idle" })
  const run = useRef<AbortController>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => () => run.current?.abort(), [])

  // The button that was pressed is gone: go on at the result, and back at the button when it is closed.
  useEffect(() => {
    if (state.phase === "done" || state.phase === "failed") heading.current?.focus()
    else if (state.phase === "idle" && wasOpen.current) button.current?.focus()
    wasOpen.current = state.phase !== "idle"
  }, [state])

  const work = async (to: Target | "pdf", signal: AbortSignal): Promise<State | undefined> => {
    const failures = to === "pdf" ? { ...t.failures, crash: t.pdf.crash } : t.failures
    // A CII invoice goes into the PDF as it is, byte for byte.
    let converted: Converted = { xml: "", changed: [], differences: [] }
    let content = bytes
    if (to !== "pdf" || !isCii) {
      const settled = await runWorker<ConvertResponse>(() => new Worker(new URL("./convert.worker.ts", import.meta.url), { type: "module" }), { bytes, to: to === "pdf" ? "cii" : to } satisfies ConvertRequest, signal, CONVERT_LIMIT_MS)
      if (!settled) return
      if ("failure" in settled) return { phase: "failed", message: failures[settled.failure] }
      if (!settled.answer.ok) return { phase: "failed", message: settled.answer.message }
      converted = settled.answer.converted
      if (converted.xml === undefined) return { phase: "done", converted }
      content = new TextEncoder().encode(converted.xml)
    }
    // A validator of its own, so that Cancel does not end the check of the original.
    const validator = invoiceCheck(startValidator, undefined, MAX_FINDINGS)
    let report: Report
    try {
      const r = await validator.check(content, signal)
      if (!r) return
      if (r === "stalled") return { phase: "failed", message: failures.timeout }
      if (!r.ok || !("report" in r)) return { phase: "failed", message: r.ok ? failures.crash : checkerText[locale].error(r.error) }
      report = r.report
    } finally {
      validator.stop()
    }
    if (to !== "pdf" || !report.valid || !report.complete) return { phase: "done", converted, report }
    const settled = await runWorker<PdfResponse>(
      () => new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" }),
      { xml: content, language: locale, specificationId: isCii ? original.document.specificationId : undefined } satisfies PdfRequest,
      signal,
      DRAW_LIMIT_MS,
    )
    if (!settled) return
    if ("failure" in settled) return { phase: "failed", message: failures[settled.failure] }
    const { answer } = settled
    if (!answer.ok) return { phase: "failed", message: answer.message }
    if ("refusal" in answer) return { phase: "failed", message: refusalText(answer.refusal, locale), isFinal: true }
    return { phase: "done", converted, report, pdf: answer.pdf }
  }
  const start = async (to: Target | "pdf") => {
    if (run.current) return // one at a time, also after a double click
    const controller = (run.current = new AbortController())
    setTo(to)
    setState({ phase: "working" })
    const next = await work(to, controller.signal)
    if (controller.signal.aborted) return
    run.current = undefined
    if (next) setState(next)
  }
  const close = () => {
    run.current?.abort()
    run.current = undefined
    setState({ phase: "idle" })
  }

  if (state.phase === "idle")
    return (
      <p className="convert">
        {/* A PDF with an invoice inside already is what this would make, and has the pages of the seller. */}
        {original.document.source !== "pdf" && (
          <button ref={to === "pdf" ? button : undefined} type="button" className="button" onClick={() => void start("pdf")}>
            {t.pdf.start}
          </button>
        )}
        <button ref={to === "pdf" ? undefined : button} type="button" className="button" onClick={() => void start(other)}>
          {t.start(t.names[other])}
        </button>
      </p>
    )
  const closing = (
    <button type="button" className="button" onClick={close}>
      {state.phase === "working" ? t.cancel : t.close}
    </button>
  )
  const fileName = `${name.replace(/\.(xml|pdf)$/i, "")}-${to === "pdf" ? "zugferd" : to}`
  return (
    <section className="convert open" aria-label={to === "pdf" ? t.pdf.start : t.start(t.names[to])}>
      {state.phase === "working" ? (
        <p role="status">{to === "pdf" ? t.pdf.working : t.working}</p>
      ) : state.phase === "failed" ? (
        <>
          <h3 ref={heading} tabIndex={-1}>
            {to === "pdf" ? t.pdf.failed : t.failed}
          </h3>
          <p>{state.message}</p>
        </>
      ) : (
        <Result {...state} original={original} closing={closing} heading={(title) => <h3 ref={heading} tabIndex={-1}>{title}</h3>} name={safeFileName(fileName, to === "pdf" ? "application/pdf" : "application/xml")} to={to} locale={locale} />
      )}
      {state.phase !== "done" && (
        <p className="actions">
          {state.phase === "failed" && !state.isFinal && (
            <button type="button" className="button outline" onClick={() => void start(to)}>
              {t.again}
            </button>
          )}
          {closing}
        </p>
      )}
    </section>
  )
}

export const refusalText = (refusal: Refusal, locale: Locale): string => {
  const t = text[locale].convert.pdf.refused
  return refusal.reason === "characters" ? t.characters(refusal.characters) : t[refusal.reason]
}

const TOPICS: ReadonlyArray<Topic> = ["payee", "amount", "kind", "account", "due"]

type Question = readonly [Topic, "conflict" | "invalid" | "unknown"]

/** What the original leaves open about the payment. The new file would look certain, so nobody may miss this. */
const openQuestions = (original: ReadResult): ReadonlyArray<Question> => {
  const { doubts, direction } = paymentFacts(original)
  return TOPICS.flatMap((topic): ReadonlyArray<Question> => {
    if (topic === "kind" && direction === undefined && !doubts.kind) return [[topic, "unknown"]]
    const kind = doubts[topic]?.kind
    // Anything else in a wrong form is left out; `changed` says so if it was the only one.
    return kind === "conflict" || (kind === "invalid" && (topic === "amount" || topic === "payee")) ? [[topic, kind]] : []
  })
}

const Warning = ({ title, items, advice }: { title: string; items: ReadonlyArray<string>; advice: string }) => (
  <div className="payee">
    <p className="strong">{title}</p>
    <ul>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
    <p>{advice}</p>
  </div>
)

export function Result({ converted, report, pdf, original, heading, closing, name, to, locale }: { converted: Converted; report?: Report; pdf?: Uint8Array; original: ReadResult; heading: (title: string) => ReactNode; closing?: ReactNode; name: string; to: Target | "pdf"; locale: Locale }) {
  const t = text[locale].convert
  const format = t.names[to]
  const isPdf = to === "pdf"
  /** The invoice in the PDF is the file that was opened. It hides nothing that the file says. */
  const isUnchanged = isPdf && original.document.syntax === "cii"
  const titles = useTitles(locale, {})
  const [all, setAll] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const { differences } = converted
  const count = differences.length
  const isHidden = !all && count > SHOWN

  const table = count > 0 && (
    <>
      <table className="differences">
        <thead>
          <tr>
            <th scope="col">{t.detail}</th>
            <th scope="col">{t.before}</th>
            <th scope="col">{t.after}</th>
          </tr>
        </thead>
        <tbody>
          {(isHidden ? differences.slice(0, SHOWN) : differences).map((difference, i) => {
            const { field, before, after } = describe(difference, locale)
            return (
              <tr key={i}>
                <th scope="row">{field}</th>
                <td>{before === undefined ? <span className="muted">{t.nothing}</span> : <bdi className="text">{before}</bdi>}</td>
                <td>{after === undefined ? <span className="muted">{t.nothing}</span> : <bdi className="text">{after}</bdi>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {isHidden && (
        <button type="button" className="button outline" onClick={() => setAll(true)}>
          {t.showAll(count)}
        </button>
      )}
    </>
  )

  if (converted.xml === undefined)
    return (
      <>
        {heading(t.impossible(format))}
        <p>{t.impossibleText}</p>
        <ul className="issues">
          {converted.issues.slice(0, SHOWN).map(({ path, message }, i) => (
            <li key={i}>
              <b>{fieldOf(path, locale)}</b> {message}
            </li>
          ))}
        </ul>
        {table && <p>{t.alsoLost}</p>}
        {table}
        <p className="actions">{closing}</p>
      </>
    )

  const isAllowed = report !== undefined && report.valid && report.complete
  const { xml, specification } = converted
  const open = isUnchanged ? [] : openQuestions(original)
  const questions = open.map(([topic, kind]) => (kind === "unknown" ? text[locale].directionUnknown : text[locale][kind][topic]))
  const changes = TOPICS.filter((topic) => converted.changed.includes(topic) && !open.some(([other]) => other === topic)).map((topic) => t.changed[topic])
  const mustAccept = questions.length > 0 || changes.length > 0
  return (
    <>
      {heading(!isAllowed ? (isUnchanged ? t.pdf.impossible : t.invalid(format)) : count ? t.differs(count) : t.same)}
      {report && (
        <p className="validity">
          <span>
            {isPdf ? t.pdf.checked : t.checked(format)} <b className={verdictOf(report)}>{checkerText[locale].verdicts[verdictOf(report)]}</b> <span className="muted">{countsOf(report, checkerText[locale])}</span>
          </span>
        </p>
      )}
      {questions.length > 0 && <Warning title={t.contradictory} items={questions} advice={t.contradictoryText} />}
      {changes.length > 0 && <Warning title={t.changes} items={changes} advice={t.changesText} />}
      {specification && (
        <p>
          {t.specification} <bdi>{specification.after ?? t.nothing}</bdi>. {t.instead} <bdi>{specification.before ?? t.nothing}</bdi>.
        </p>
      )}
      <p>{!isAllowed ? (report?.complete ? (isUnchanged ? t.pdf.invalidText : t.invalidText) : isUnchanged ? t.pdf.incompleteText : t.incompleteText) : count ? t.differsText : t.sameText(format)}</p>
      {!isAllowed && report && <FindingList report={report} locale={locale} titles={titles} />}
      {table}
      {isAllowed && report.findings.length > 0 && (
        <details>
          <summary>{t.remarks(countsOf(report, checkerText[locale]))}</summary>
          <FindingList report={report} locale={locale} titles={titles} />
        </details>
      )}
      {/* Only once every difference is on the page. */}
      {isAllowed && !isHidden && mustAccept && (
        <label className="accept">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          {t.accept}
        </label>
      )}
      {isAllowed && isPdf && (
        <>
          <p>
            {t.pdf.pages}
            {original.invoice.attachments?.some((a) => a.content) && ` ${t.pdf.attachments}`}
          </p>
          <ProfileNote report={report} locale={locale} />
        </>
      )}
      {isAllowed && <p>{t.keep(format)}</p>}
      <p className="actions">
        {isAllowed && !isHidden && (!isPdf || pdf) && (
          <button type="button" className={`button ${count ? "outline" : "primary"}`} disabled={mustAccept && !accepted} onClick={() => save(name, pdf ?? new TextEncoder().encode(xml))}>
            {count ? t.saveDifferent : t.save(format)}
          </button>
        )}
        {closing}
      </p>
    </>
  )
}
