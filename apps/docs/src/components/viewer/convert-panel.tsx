"use client"

// The invoice in the other syntax. One quiet button below the sheet; everything else only appears after it
// was pressed. Nothing is offered that breaks the rules, and no difference is left unsaid.
import { useEffect, useRef, useState, type ReactNode } from "react"
import type { Report } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { countsOf, FindingList, useTitles, verdictOf } from "@/components/checker/report"
import { startValidator } from "@/components/checker/start-validator"
import { text as checkerText } from "@/components/checker/text"
import type { Locale } from "@/lib/i18n"
import { invoiceCheck } from "./check-invoice"
import type { Converted, Target } from "./convert"
import type { ConvertRequest, ConvertResponse } from "./convert.worker"
import { describe, fieldOf } from "./fields"
import { paymentFacts, type Topic } from "./payment"
import { runWorker } from "./run-worker"
import { text } from "./text"
import { safeFileName, save } from "./untrusted"

type State =
  | { readonly phase: "idle" }
  | { readonly phase: "working" }
  | { readonly phase: "failed"; readonly message: string }
  /** `report` is missing if the invoice could not even be written. */
  | { readonly phase: "done"; readonly converted: Converted; readonly report?: Report }

const CONVERT_LIMIT_MS = 30_000
const MAX_FINDINGS = 100
/** Rows that are shown at once; a hostile file could have a million. */
const SHOWN = 1000

export function Convert({ bytes, original, name, locale }: { bytes: Uint8Array; original: ReadResult; name: string; locale: Locale }) {
  const to: Target = original.document.syntax === "cii" ? "ubl" : "cii"
  const t = text[locale].convert
  const format = t.names[to]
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

  const convert = async () => {
    run.current?.abort()
    const { signal } = (run.current = new AbortController())
    setState({ phase: "working" })
    const settled = await runWorker<ConvertResponse>(() => new Worker(new URL("./convert.worker.ts", import.meta.url), { type: "module" }), { bytes, to } satisfies ConvertRequest, signal, CONVERT_LIMIT_MS)
    if (!settled || signal.aborted) return
    if ("failure" in settled) return setState({ phase: "failed", message: t.failures[settled.failure] })
    if (!settled.answer.ok) return setState({ phase: "failed", message: settled.answer.message })
    const { converted } = settled.answer
    if (converted.xml === undefined) return setState({ phase: "done", converted })
    // A validator of its own, so that Cancel does not end the check of the original.
    const validator = invoiceCheck(startValidator, undefined, MAX_FINDINGS)
    try {
      const r = await validator.check(new TextEncoder().encode(converted.xml), signal)
      if (!r || signal.aborted) return
      if (r === "stalled") return setState({ phase: "failed", message: t.failures.timeout })
      setState(r.ok && "report" in r ? { phase: "done", converted, report: r.report } : { phase: "failed", message: r.ok ? t.failures.crash : checkerText[locale].error(r.error) })
    } finally {
      validator.stop()
    }
  }
  const close = () => {
    run.current?.abort()
    setState({ phase: "idle" })
  }

  if (state.phase === "idle")
    return (
      <p className="convert">
        <button ref={button} type="button" className="button" onClick={() => void convert()}>
          {t.start(format)}
        </button>
      </p>
    )
  const closing = (
    <button type="button" className="button" onClick={close}>
      {state.phase === "working" ? t.cancel : t.close}
    </button>
  )
  return (
    <section className="convert open" aria-label={t.start(format)}>
      {state.phase === "working" ? (
        <p role="status">{t.working}</p>
      ) : state.phase === "failed" ? (
        <>
          <h3 ref={heading} tabIndex={-1}>
            {t.failed}
          </h3>
          <p>{state.message}</p>
        </>
      ) : (
        <Result {...state} original={original} closing={closing} heading={(title) => <h3 ref={heading} tabIndex={-1}>{title}</h3>} name={safeFileName(`${name.replace(/\.(xml|pdf)$/i, "")}-${to}`, "application/xml")} format={format} locale={locale} />
      )}
      {state.phase !== "done" && (
        <p className="actions">
          {state.phase === "failed" && (
            <button type="button" className="button outline" onClick={() => void convert()}>
              {t.again}
            </button>
          )}
          {closing}
        </p>
      )}
    </section>
  )
}

const TOPICS: ReadonlyArray<Topic> = ["payee", "amount", "kind", "account", "due"]

type Question = readonly [Topic, "conflict" | "invalid" | "unknown"]

/** What the original leaves open about the payment. The new file would look certain, so nobody may miss this. */
const openQuestions = (original: ReadResult): ReadonlyArray<Question> => {
  const { doubts, direction } = paymentFacts(original)
  return TOPICS.flatMap((topic): ReadonlyArray<Question> => {
    if (topic === "kind" && direction === undefined && !doubts.kind) return [[topic, "unknown"]]
    const kind = doubts[topic]?.kind
    // An IBAN or a date in a wrong form is only left out, and listed as such. Without an amount or a payee, there would be another one.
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

export function Result({ converted, report, original, heading, closing, name, format, locale }: { converted: Converted; report?: Report; original: ReadResult; heading: (title: string) => ReactNode; closing?: ReactNode; name: string; format: string; locale: Locale }) {
  const t = text[locale].convert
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
  const open = openQuestions(original)
  const questions = open.map(([topic, kind]) => (kind === "unknown" ? text[locale].directionUnknown : text[locale][kind][topic]))
  const changes = TOPICS.filter((topic) => converted.changed.includes(topic) && !open.some(([other]) => other === topic)).map((topic) => t.changed[topic])
  const mustAccept = questions.length > 0 || changes.length > 0
  return (
    <>
      {heading(!isAllowed ? t.invalid(format) : count ? t.differs(count) : t.same)}
      {report && (
        <p className="validity">
          <span>
            {t.checked(format)} <b className={verdictOf(report)}>{checkerText[locale].verdicts[verdictOf(report)]}</b> <span className="muted">{countsOf(report, checkerText[locale])}</span>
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
      <p>{!isAllowed ? (report?.complete ? t.invalidText : t.incompleteText) : count ? t.differsText : t.sameText(format)}</p>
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
      {isAllowed && <p>{t.keep(format)}</p>}
      <p className="actions">
        {isAllowed && !isHidden && (
          <button type="button" className={`button ${count ? "outline" : "primary"}`} disabled={mustAccept && !accepted} onClick={() => save(name, new TextEncoder().encode(xml))}>
            {count ? t.saveDifferent : t.save(format)}
          </button>
        )}
        {closing}
      </p>
    </>
  )
}
