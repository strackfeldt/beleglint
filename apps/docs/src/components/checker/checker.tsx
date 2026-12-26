"use client"

// The invoice checker on the home page. It starts with a sample that scripts/generate-samples.ts has
// checked, and validates other files in a Web Worker with the rule files that scripts/copy-rules.mjs
// puts under /rules/.
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import type { Report, RuleSet } from "beleglint"
import { localize, type Locale } from "@/lib/i18n"
import type { Samples } from "../../../scripts/generate-samples"
import samplesJson from "@/generated/samples.json"
import { InvoiceSheet, type SampleName } from "./invoice-sheet"
import { sourcesOf } from "@/components/batch/files"
import { HandOverLink } from "@/components/hand-over-link"
import { handOver, takeOver } from "@/lib/hand-over"
import { FILE_INPUT } from "./file-input"
import { Facts, Findings, useTitles, Verdict, type Titles } from "./report"
import { text, type CheckerText } from "./text"
import { useValidator } from "./use-validator"
import "./checker.css"

const samples = samplesJson as unknown as Samples

interface Invoice {
  readonly name: string
  readonly bytes: Uint8Array<ArrayBuffer>
}
interface Options {
  readonly ruleSet: string
  readonly date: string
}
type Result = { readonly report: Report } | { readonly error: string }

/** `sampleTitles`: titles of the rules in the sample, which are on the page from the start. */
export function Checker({ locale, sampleTitles }: { locale: Locale; sampleTitles: Titles }) {
  const t = text[locale]
  const call = useValidator()
  const [ruleSets, setRuleSets] = useState<ReadonlyArray<RuleSet>>([])
  const [options, setOptions] = useState<Options>({ ruleSet: "", date: "" })
  const [invoice, setInvoice] = useState<Invoice>()
  const [result, setResult] = useState<Result>()
  const [dragging, setDragging] = useState(false)
  const [sample, setSample] = useState<SampleName>("broken")
  /** The rule whose place in the sample is highlighted. */
  const [active, setActive] = useState<string>()
  const titles = useTitles(locale, sampleTitles)
  const router = useRouter()
  const latest = useRef(0)
  const panel = useRef<HTMLDivElement>(null)

  const loadRuleSets = useCallback(() => {
    void call({ kind: "ruleSets" }).then((r) => r.ok && "ruleSets" in r && setRuleSets(r.ruleSets))
  }, [call])
  useEffect(loadRuleSets, [loadRuleSets])

  const check = async (next: Invoice, { ruleSet, date }: Options) => {
    const run = ++latest.current
    setInvoice(next)
    setResult(undefined)
    const r = await call({ kind: "validate", bytes: next.bytes, options: { ...(ruleSet ? { ruleSet } : {}), ...(date ? { date } : {}) } })
    if (run !== latest.current) return // another file was chosen in the meantime
    // They could not be loaded when the page was opened, but have been for this check.
    if (!ruleSets.length && (r.ok || r.error.kind === "NoMatchingRuleSet")) loadRuleSets()
    setResult(r.ok && "report" in r ? { report: r.report } : { error: t.error(r.ok ? { kind: "other", message: "Unexpected answer" } : r.error) })
  }
  const open = async (file: File) => {
    const { current } = panel
    if (current && current.getBoundingClientRect().top < 0) current.scrollIntoView({ block: "start" })
    else current?.scrollIntoView({ block: "nearest" })
    // The file may come from a button further down: continue with the keyboard at the report.
    if (!current?.contains(document.activeElement)) current?.focus({ preventScroll: true })
    return check({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, options)
  }
  // From the viewer, to see what is wrong with an invoice.
  useEffect(() => {
    const [file] = takeOver("checker") ?? []
    if (file instanceof File) void open(file)
  }, [])
  const reset = () => {
    latest.current++ // ignore a check that is still running
    setInvoice(undefined)
    setResult(undefined)
    setOptions({ ruleSet: "", date: "" })
  }
  const change = (next: Options) => {
    setOptions(next)
    if (invoice) void check(invoice, next)
  }

  const fileInput = (
    <label className={invoice ? "button primary" : "button outline"}>
      <input
        id={FILE_INPUT}
        type="file"
        accept=".xml,.pdf,application/xml,text/xml,application/pdf"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void open(file)
          e.target.value = "" // so that the same file can be chosen again after a fix
        }}
      />
      {invoice ? t.another : t.choose}
    </label>
  )

  return (
    <div
      ref={panel}
      id="checker"
      tabIndex={-1}
      className="checker"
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
        } else if (file) void open(file)
      }}
    >
      <div className="panel">
        <div className="toolbar">
          {invoice ? (
            <>
              <span className="name">{invoice.name}</span>
              <button type="button" className="button" onClick={reset}>
                {t.reset}
              </button>
              <HandOverLink to="viewer" file={() => new File([invoice.bytes], invoice.name)} locale={locale} className="button outline">
                {t.read}
              </HandOverLink>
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
          {fileInput}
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
            {result && (
              <details className="how" open={"error" in result}>
                <summary>{t.how}</summary>
                {"report" in result && <Facts report={result.report} t={t} />}
                <RuleChoice t={t} ruleSets={ruleSets} options={options} onChange={change} />
              </details>
            )}
          </div>
        )}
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
