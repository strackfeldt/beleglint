"use client"

// The invoice checker on the home page and on /checker, for one file or many. It starts with a sample that scripts/generate-samples.ts has
// checked, and validates other files in a Web Worker with the rule files that scripts/copy-rules.mjs
// puts under /rules/.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import type { Report, RuleSet, ValidateOptions } from "beleglint"
import type { Locale } from "@/lib/i18n"
import type { Samples } from "../../../scripts/generate-samples"
import samplesJson from "@/generated/samples.json"
import { InvoiceSheet, type SampleName } from "./invoice-sheet"
import { BatchResults } from "@/components/batch/batch"
import { sourcesOf, type Source } from "@/components/batch/files"
import { reasonOf } from "@/components/batch/text"
import { useBatch } from "@/components/batch/use-batch"
import { HandOverLink } from "@/components/hand-over-link"
import { count, isSample } from "@/lib/events"
import { takeOver } from "@/lib/hand-over"
import { noGuarantee } from "@/lib/no-guarantee"
import { Choose, FILE_INPUT } from "./choose"
import { Facts, Findings, useTitles, Verdict, type Titles } from "./report"
import { text, type CheckerText } from "./text"
import { useValidator } from "./use-validator"
import "./checker.css"

const samples = samplesJson as unknown as Samples

interface Invoice {
  readonly name: string
  /** Missing if the file could not be read. */
  readonly bytes?: Uint8Array<ArrayBuffer>
}
interface Options {
  readonly ruleSet: string
  readonly date: string
}
/** The invoice decides. */
const AUTOMATIC: Options = { ruleSet: "", date: "" }
const chosen = ({ ruleSet, date }: Options): ValidateOptions => ({ ...(ruleSet ? { ruleSet } : {}), ...(date ? { date } : {}) })
type Result = { readonly report: Report } | { readonly error: string }

/** `sampleTitles`: titles of the rules in the sample, which are on the page from the start. */
export function Checker({ locale, sampleTitles }: { locale: Locale; sampleTitles: Titles }) {
  const t = text[locale]
  const call = useValidator()
  const [ruleSets, setRuleSets] = useState<ReadonlyArray<RuleSet>>([])
  const [options, setOptions] = useState(AUTOMATIC)
  /** How many files were opened. A new number empties the date field, which keeps a half-typed date otherwise. */
  const [opened, setOpened] = useState(0)
  const [isHowOpen, setHowOpen] = useState(false)
  const [invoice, setInvoice] = useState<Invoice>()
  const [result, setResult] = useState<Result>()
  const [dragging, setDragging] = useState(false)
  const [sample, setSample] = useState<SampleName>("broken")
  /** The rule whose place in the sample is highlighted. */
  const [active, setActive] = useState<string>()
  const titles = useTitles(locale, sampleTitles)
  const batch = useBatch()
  const { phase } = batch.batch
  /** Several files have a list of results instead of one report. */
  const many = phase !== "idle"
  const busy = phase === "collecting" || phase === "running"
  const latest = useRef(0)
  const bytes = invoice?.bytes
  const panel = useRef<HTMLDivElement>(null)

  const loadRuleSets = useCallback(() => {
    void call({ kind: "ruleSets" }).then((r) => r.ok && "ruleSets" in r && setRuleSets(r.ruleSets))
  }, [call])
  useEffect(loadRuleSets, [loadRuleSets])

  /** The answer is missing if another file was chosen in the meantime. */
  const check = async (next: Required<Invoice>, options: Options) => {
    const run = ++latest.current
    setInvoice(next)
    setResult(undefined)
    const r = await call({ kind: "validate", bytes: next.bytes, options: chosen(options) })
    if (run !== latest.current) return
    // They could not be loaded when the page was opened, but have been for this check.
    if (!ruleSets.length && (r.ok || r.error.kind === "NoMatchingRuleSet")) loadRuleSets()
    if (!r.ok) setHowOpen(true) // choosing other rules may help
    setResult(r.ok && "report" in r ? { report: r.report } : { error: t.error(r.ok ? { kind: "other", message: "Unexpected answer" } : r.error) })
    return r.ok ? "completed" : "failed"
  }
  const show = () => {
    const { current } = panel
    if (current && current.getBoundingClientRect().top < 0) current.scrollIntoView({ block: "start" })
    else current?.scrollIntoView({ block: "nearest" })
    // The file may come from a button further down: continue with the keyboard at the report.
    if (!current?.contains(document.activeElement)) current?.focus({ preventScroll: true })
  }
  const open = async (file: File) => {
    const run = ++latest.current
    batch.clear()
    show()
    // Rules chosen for one invoice may find nothing wrong in another, so they do not stay.
    setOptions(AUTOMATIC)
    setHowOpen(false)
    setOpened((n) => n + 1)
    const buffer = await file.arrayBuffer().catch(() => undefined)
    if (run !== latest.current) return
    if (buffer) {
      const outcome = await check({ name: file.name, bytes: new Uint8Array(buffer) }, AUTOMATIC)
      if (outcome && !isSample(file)) count("Invoice check", { files: "one", outcome })
      return
    }
    // Moved, changed or deleted since it was chosen.
    setInvoice({ name: file.name })
    setResult({ error: reasonOf({ kind: "unreadable" }, locale) })
    count("Invoice check", { files: "one", outcome: "failed" })
  }
  const reset = () => {
    latest.current++ // ignore a check that is still running
    setInvoice(undefined)
    setResult(undefined)
    setOptions(AUTOMATIC)
    setHowOpen(false)
  }
  const take = (sources: ReadonlyArray<Source>) => {
    const [first] = sources
    if (!first) return
    if (sources.length === 1 && first instanceof File && !first.webkitRelativePath) return void open(first)
    reset()
    show()
    void batch.open(sources)
  }
  const closeList = () => {
    batch.clear()
    panel.current?.focus({ preventScroll: true }) // the button is gone
  }
  // From the viewer: an invoice, to see what is wrong with it, or several that were dropped there.
  useEffect(() => take(takeOver("checker")?.files ?? []), [])
  const change = (next: Options) => {
    setOptions(next)
    if (invoice && bytes) void check({ name: invoice.name, bytes }, next)
  }

  return (
    <div
      ref={panel}
      id="checker"
      tabIndex={-1}
      className={many ? "checker batch" : "checker"}
      data-dragging={(dragging && !busy) || undefined}
      onDragOver={(e) => (e.preventDefault(), setDragging(true))}
      onDragLeave={(e: DragEvent<HTMLDivElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (busy) return // a slip should not end a long check
        const sources = sourcesOf(e.dataTransfer)
        const [file] = e.dataTransfer.files
        const folder = sources.some((s) => "isDirectory" in s && s.isDirectory)
        take(file && sources.length === 1 && !folder ? [file] : sources)
      }}
    >
      <div className="panel">
        {many ? (
          <BatchResults controls={batch} locale={locale} titles={titles} onChoose={take} onClose={closeList} />
        ) : (
          <>
            <div className="toolbar">
              {invoice ? (
                <>
                  <span className="name">{invoice.name}</span>
                  <button type="button" className="button" onClick={reset}>
                    {t.reset}
                  </button>
                  {bytes && (
                    <HandOverLink to="viewer" file={() => new File([bytes], invoice.name)} locale={locale} className="button outline">
                      {t.read}
                    </HandOverLink>
                  )}
                  {bytes && result && "report" in result && result.report.counts.error > 0 && (
                    <HandOverLink to="correction" file={() => new File([bytes], invoice.name)} rules={chosen(options)} locale={locale} className="button outline">
                      {t.correct}
                    </HandOverLink>
                  )}
                </>
              ) : (
                <div className="switch" role="group" aria-label={t.sample}>
                  {(["broken", "valid"] as const).map((name) => (
                    <button key={name} type="button" aria-pressed={sample === name} onClick={() => setSample(name)}>
                      {t.samples[name]}
                    </button>
                  ))}
                </div>
              )}
              {!invoice && <Choose label={t.folder} folder onChoose={take} />}
              <Choose id={FILE_INPUT} label={invoice ? t.another : t.choose} primary={!!invoice} onChoose={take} />
            </div>

            {!invoice ? (
              <div className="split">
                <div className="desk">
                  <InvoiceSheet key={sample} sample={sample} label={t.sheets[sample]} active={active} onActive={setActive} />
                </div>
                <div className="result" aria-live="polite">
                  <Findings report={samples[sample]} locale={locale} titles={titles} active={active} onActive={setActive} />
                </div>
              </div>
            ) : (
              <div className="result wide">
                <div aria-live="polite">
                  {!result && <Verdict kind="busy" title={t.busy} text={t.busyText} />}
                  {result && "error" in result && <Verdict kind="invalid" title={t.failed} text={result.error} />}
                  {result && "report" in result && <Findings report={result.report} locale={locale} titles={titles} />}
                </div>
                {/* Also there during a check: changing the rules starts one, and the keyboard must stay where it is. */}
                {bytes && (
                  <details className="how" open={isHowOpen} onToggle={(e) => setHowOpen(e.currentTarget.open)}>
                    <summary>{t.how}</summary>
                    {result && "report" in result && <Facts report={result.report} t={t} />}
                    <RuleChoice key={opened} t={t} ruleSets={ruleSets} options={options} onChange={change} />
                  </details>
                )}
              </div>
            )}
          </>
        )}
        {((many && !busy) || (result && "report" in result)) && <p className="no-guarantee">{noGuarantee[locale]}</p>}
        <p className="drop-hint" aria-hidden={!dragging}>
          {t.drop}
        </p>
      </div>
    </div>
  )
}

function RuleChoice({ t, ruleSets, options, onChange }: { t: CheckerText; ruleSets: ReadonlyArray<RuleSet>; options: Options; onChange: (options: Options) => void }) {
  const families = useMemo(() => Object.entries(Object.groupBy(ruleSets, (r) => r.id)).sort(([a], [b]) => a.localeCompare(b)), [ruleSets])
  return (
    <div className="options">
      <label>
        {t.checkWith}
        <select value={options.ruleSet} onChange={(e) => onChange({ ...options, ruleSet: e.target.value })}>
          <option value="">{t.auto}</option>
          {families.map(([id, versions = []]) => (
            <optgroup key={id} label={versions[0]?.title}>
              <option value={id}>{id}, {t.byDate}</option>
              {versions.map((v) => (
                <option key={v.version} value={`${id}@${v.version}`}>
                  {id}@{v.version}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label>
        {t.date}
        <input type="date" max="9999-12-31" value={options.date} onChange={(e) => onChange({ ...options, date: e.target.value })} />
      </label>
    </div>
  )
}
