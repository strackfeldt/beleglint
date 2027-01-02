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
import type { CheckError } from "@/components/checker/validator.worker"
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
  /**
   * `report` is missing if the invoice could not even be written, `pdf` also if it breaks the rules.
   * `isUnchanged`: the PDF is made from the original file, and `report` is about that.
   */
  | { readonly phase: "done"; readonly converted: Converted; readonly report?: Report; readonly pdf?: Uint8Array; readonly isUnchanged?: boolean }

const CONVERT_LIMIT_MS = 30_000
/** An invoice of 40,000 lines takes about 6 seconds. */
const DRAW_LIMIT_MS = 60_000
const MAX_FINDINGS = 100
/** Rows that are shown at once; a hostile file could have a million. */
const SHOWN = 1000

/** A step ended everything: with a message, or with nothing after Cancel. */
type Stop = { readonly stop: State | undefined }
interface Steps {
  readonly check: (content: Uint8Array) => Promise<Report | Stop>
  readonly convert: (to: Target) => Promise<Converted | Stop>
  readonly draw: (xml: Uint8Array) => Promise<Uint8Array | Stop>
}

/** What is checked before anything can be saved. A PDF looks fine whatever is wrong, so it needs a valid original, too. */
export const convertInSteps = async (to: Target | "pdf", bytes: Uint8Array, isCii: boolean, { check, convert, draw }: Steps): Promise<State | undefined> => {
  const isGood = (report: Report) => report.valid && report.complete
  if (to === "pdf") {
    const report = await check(bytes)
    if ("stop" in report) return report.stop
    const unchanged = { phase: "done", converted: { xml: "", changed: [], differences: [] }, report, isUnchanged: true } as const
    if (!isGood(report)) return unchanged
    if (isCii) {
      // It goes into the PDF as it is, byte for byte.
      const pdf = await draw(bytes)
      return "stop" in pdf ? pdf.stop : { ...unchanged, pdf }
    }
  }
  const converted = await convert(to === "pdf" ? "cii" : to)
  if ("stop" in converted) return converted.stop
  if (converted.xml === undefined) return { phase: "done", converted }
  const content = new TextEncoder().encode(converted.xml)
  const report = await check(content)
  if ("stop" in report) return report.stop
  if (to !== "pdf" || !isGood(report)) return { phase: "done", converted, report }
  const pdf = await draw(content)
  return "stop" in pdf ? pdf.stop : { phase: "done", converted, report, pdf }
}

export function Convert({ bytes, original, name, onSave, locale }: { bytes: Uint8Array; original: ReadResult; name: string; onSave: (to: Target | "pdf") => void; locale: Locale }) {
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

  const work = (to: Target | "pdf", signal: AbortSignal) => {
    const failures = to === "pdf" ? { ...t.failures, crash: t.pdf.crash } : t.failures
    const failed = (message: string, isFinal?: boolean): Stop => ({ stop: { phase: "failed", message, ...(isFinal ? { isFinal } : {}) } })
    return convertInSteps(to, bytes, isCii, {
      // With a validator of its own, so that Cancel does not end the check of the original.
      check: async (content) => {
        const validator = invoiceCheck(startValidator, undefined, MAX_FINDINGS)
        try {
          const r = await validator.check(content, signal)
          if (!r) return { stop: undefined }
          if (r === "stalled") return failed(failures.timeout)
          if (r.ok) return "report" in r ? r.report : failed(failures.crash)
          return failed(checkErrorText(r.error, locale), r.error.kind === "NoMatchingRuleSet")
        } finally {
          validator.stop()
        }
      },
      convert: async (target) => {
        const settled = await runWorker<ConvertResponse>(() => new Worker(new URL("./convert.worker.ts", import.meta.url), { type: "module" }), { bytes, to: target } satisfies ConvertRequest, signal, CONVERT_LIMIT_MS)
        if (!settled) return { stop: undefined }
        if ("failure" in settled) return failed(failures[settled.failure])
        return settled.answer.ok ? settled.answer.converted : failed(settled.answer.message)
      },
      draw: async (xml) => {
        const request: PdfRequest = { xml, language: locale, specificationId: isCii ? original.document.specificationId : undefined }
        const settled = await runWorker<PdfResponse>(() => new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" }), request, signal, DRAW_LIMIT_MS)
        if (!settled) return { stop: undefined }
        if ("failure" in settled) return failed(failures[settled.failure])
        const { answer } = settled
        if (!answer.ok) return failed(answer.message)
        return "refusal" in answer ? failed(refusalText(answer.refusal, locale), true) : answer.pdf
      },
    })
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
        <Result {...state} original={original} closing={closing} heading={(title) => <h3 ref={heading} tabIndex={-1}>{title}</h3>} name={safeFileName(fileName, to === "pdf" ? "application/pdf" : "application/xml")} to={to} onSave={() => onSave(to)} locale={locale} />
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

/** Unlike in the checker, there are no rules to choose here. */
export const checkErrorText = (error: CheckError, locale: Locale): string =>
  error.kind === "NoMatchingRuleSet" ? text[locale].noRuleSet : checkerText[locale].error(error)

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

export function Result({ converted, report, pdf, isUnchanged = false, original, heading, closing, name, to, onSave, locale }: { converted: Converted; report?: Report; pdf?: Uint8Array; isUnchanged?: boolean; original: ReadResult; heading: (title: string) => ReactNode; closing?: ReactNode; name: string; to: Target | "pdf"; onSave?: () => void; locale: Locale }) {
  const t = text[locale].convert
  const format = t.names[to]
  const isPdf = to === "pdf"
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
  // An unchanged invoice still says what it leaves open.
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
          <button type="button" className={`button ${count ? "outline" : "primary"}`} disabled={mustAccept && !accepted} onClick={() => (save(name, pdf ?? new TextEncoder().encode(xml)), onSave?.())}>
            {count ? t.saveDifferent : t.save(format)}
          </button>
        )}
        {closing}
      </p>
    </>
  )
}
