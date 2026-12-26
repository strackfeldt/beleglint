"use client"

// Shows one invoice for a person to read. The file is read and checked in two Web Workers that know
// nothing of each other: whatever happens to the check, the invoice stays readable.
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react"
import type { Report } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { sourcesOf } from "@/components/batch/files"
import { ProfileNote } from "@/components/checker/profile-note"
import { countsOf, verdictOf } from "@/components/checker/report"
import { startValidator } from "@/components/checker/start-validator"
import { text as checkerText } from "@/components/checker/text"
import { HandOverLink } from "@/components/hand-over-link"
import { handOver, takeOver } from "@/lib/hand-over"
import { localize, type Locale } from "@/lib/i18n"
import { invoiceCheck } from "./check-invoice"
import { Convert } from "./convert-panel"
import { InvoiceView } from "./invoice-view"
import { paymentFacts } from "./payment"
import { readFile } from "./read-file"
import { kindOf, text } from "./text"
import "@/components/checker/checker.css"
import "./viewer.css"

interface Shown {
  readonly file: File
  readonly bytes: Uint8Array
  readonly result: ReadResult
}
type State = { readonly phase: "empty" | "reading" } | { readonly phase: "failed"; readonly message: string } | ({ readonly phase: "shown" } & Shown)
type Check = { readonly report: Report } | { readonly error: string }

const SAMPLE = "valid.xml"

export function Viewer({ locale }: { locale: Locale }) {
  const t = text[locale]
  const validator = useRef<ReturnType<typeof invoiceCheck>>(undefined)
  const router = useRouter()
  const [state, setState] = useState<State>({ phase: "empty" })
  const [check, setCheck] = useState<Check>()
  const [dragging, setDragging] = useState(false)
  const run = useRef<AbortController>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const own = (validator.current = invoiceCheck(startValidator))
    return own.stop
  }, [])

  const begin = useCallback(() => {
    run.current?.abort()
    const controller = (run.current = new AbortController())
    setState({ phase: "reading" })
    setCheck(undefined)
    return controller
  }, [])

  const show = useCallback(
    async (file: File, { signal }: AbortController) => {
      const opened = await readFile(file, signal)
      if (!opened || signal.aborted) return
      if (!opened.ok) return setState({ phase: "failed", message: t.errors(opened.error) })
      setState({ phase: "shown", file, bytes: opened.bytes, result: opened.result })
      const r = await validator.current!.check(opened.bytes, signal)
      if (!r || signal.aborted) return
      if (r === "stalled") return setCheck({ error: t.checkStalled })
      setCheck(r.ok && "report" in r ? { report: r.report } : { error: !r.ok && r.error.kind === "NoMatchingRuleSet" ? t.noRuleSet : checkerText[locale].error(r.ok ? { kind: "other", message: "Unexpected answer" } : r.error) })
    },
    [locale, t],
  )
  const open = useCallback((file: File) => void show(file, begin()), [begin, show])

  const openSample = async () => {
    const controller = begin()
    try {
      const response = await fetch(`/samples/${SAMPLE}`, { signal: controller.signal })
      if (!response.ok) throw new Error(response.statusText)
      await show(new File([await response.arrayBuffer()], SAMPLE), controller)
    } catch {
      if (!controller.signal.aborted) setState({ phase: "failed", message: t.sampleFailed })
    }
  }

  useEffect(() => {
    const [file] = takeOver("viewer") ?? []
    if (file instanceof File) open(file)
    return () => run.current?.abort()
  }, [open])

  // The button that was pressed is gone, or the file came from elsewhere: go on at the invoice.
  useEffect(() => {
    if (state.phase === "shown") heading.current?.focus({ preventScroll: true })
  }, [state])

  // The browser suggests the title of the page as the name of the PDF. It is only set while printing, so
  // that nothing about the invoice is in the title otherwise.
  useEffect(() => {
    if (state.phase !== "shown") return
    const { invoice } = state.result
    const title = document.title
    const before = () => void (document.title = [kindOf(invoice.typeCode, paymentFacts(state.result).direction, locale), invoice.number].filter(Boolean).join(" "))
    const after = () => void (document.title = title)
    addEventListener("beforeprint", before)
    addEventListener("afterprint", after)
    return () => {
      after()
      removeEventListener("beforeprint", before)
      removeEventListener("afterprint", after)
    }
  }, [state, locale])

  const choose = (label: string, className: string) => (
    <label className={`button ${className}`}>
      <input
        type="file"
        accept=".xml,.pdf,application/xml,text/xml,application/pdf"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) open(file)
          e.target.value = "" // so that the same file can be chosen again
        }}
      />
      {label}
    </label>
  )

  return (
    <div
      className="checker viewer"
      data-dragging={dragging || undefined}
      onDragOver={(e) => (e.preventDefault(), setDragging(true))}
      onDragLeave={(e: DragEvent<HTMLDivElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const sources = sourcesOf(e.dataTransfer)
        const [file] = e.dataTransfer.files
        if (sources.length > 1 || sources.some((s) => "isDirectory" in s && s.isDirectory)) {
          handOver("batch", sources)
          router.push(localize(locale, "/batch"))
        } else if (file) open(file)
      }}
    >
      <div className="panel">
        {state.phase === "shown" && (
          <div className="toolbar">
            <div className="about">
              <bdi className="name">{state.file.name}</bdi>
              <Validity check={check} file={state.file} locale={locale} />
              {/* Always there, so that screen readers announce the note when it appears. */}
              <div role="status">{check && "report" in check && <ProfileNote report={check.report} locale={locale} />}</div>
            </div>
            {choose(t.another, "outline")}
            <button type="button" className="button primary" onClick={() => window.print()}>
              {t.print}
            </button>
          </div>
        )}
        <div className="desk">
          {state.phase === "shown" ? (
            <>
              <InvoiceView key={state.file.name + state.file.size} result={state.result} name={state.file.name} locale={locale} heading={heading} />
              <Convert bytes={state.bytes} original={state.result} name={state.file.name} locale={locale} />
            </>
          ) : (
            <div className="paper blank">
              <div role="status">
                <p className="start">{state.phase === "empty" ? t.drop : state.phase === "reading" ? t.reading : t.failed}</p>
                {state.phase !== "reading" && <p className="muted">{state.phase === "failed" ? state.message : t.formats}</p>}
              </div>
              <div className="choices" hidden={state.phase === "reading"}>
                {choose(t.open, "primary")}
                <button type="button" className="button outline" onClick={() => void openSample()}>
                  {t.sample}
                </button>
              </div>
            </div>
          )}
        </div>
        <p className="drop-hint" aria-hidden={!dragging}>
          {t.dropNow}
        </p>
      </div>
    </div>
  )
}

/** One line about the check. The findings themselves are on the page of the checker. */
function Validity({ check, file, locale }: { check: Check | undefined; file: File; locale: Locale }) {
  const t = text[locale]
  const c = checkerText[locale]
  const verdict = check && ("report" in check ? verdictOf(check.report) : "failed")
  const counts = check && "report" in check ? countsOf(check.report, c) : undefined
  return (
    <p className="validity">
      <span role="status">
        {!check ? <span className="muted">{t.checking}</span> : <b className={verdict}>{"report" in check ? c.verdicts[verdictOf(check.report)] : t.notChecked}</b>}
        {check && "error" in check && <span className="muted"> {check.error}</span>}
        {counts && <span className="muted"> {counts}</span>}
      </span>
      {check && "report" in check && (
        <HandOverLink to="checker" file={() => file} locale={locale}>
          {verdict === "invalid" ? t.details : t.report}
        </HandOverLink>
      )}
    </p>
  )
}
