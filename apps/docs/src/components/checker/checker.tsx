"use client"

// The invoice checker on the home page. It starts with a sample that scripts/generate-samples.ts has
// checked, and validates other files in a Web Worker with the rule files that scripts/copy-rules.mjs
// puts under /rules/.
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import type { Finding, Report, RuleSet } from "beleglint"
import { localize, type Locale } from "@/lib/i18n"
import type { Samples } from "../../../scripts/generate-samples"
import samplesJson from "@/generated/samples.json"
import { InvoiceSheet, type SampleName } from "./invoice-sheet"
import { FILE_INPUT } from "./file-input"
import { text, type CheckerText } from "./text"
import { useValidator } from "./use-validator"
import "./checker.css"

const samples = samplesJson as unknown as Samples

interface Invoice {
  readonly name: string
  readonly bytes: Uint8Array
}
interface Options {
  readonly ruleSet: string
  readonly date: string
}
type Titles = Readonly<Record<string, string>>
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
  const [titles, setTitles] = useState(sampleTitles)
  const latest = useRef(0)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const load = locale === "de" ? import("@/lib/rule-titles.de") : import("@/lib/rule-titles")
    void load.then((m) => setTitles(m.ruleTitles))
  }, [locale])

  useEffect(() => {
    void call({ kind: "ruleSets" }).then((r) => r.ok && "ruleSets" in r && setRuleSets(r.ruleSets))
  }, [call])

  const check = async (next: Invoice, { ruleSet, date }: Options) => {
    const run = ++latest.current
    setInvoice(next)
    setResult(undefined)
    const r = await call({ kind: "validate", bytes: next.bytes, options: { ...(ruleSet ? { ruleSet } : {}), ...(date ? { date } : {}) } })
    if (run !== latest.current) return // another file was chosen in the meantime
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
        const file = e.dataTransfer.files[0]
        if (file) void open(file)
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

function Verdict({ kind, title, text }: { kind: "valid" | "invalid" | "incomplete" | "busy"; title: string; text: string }) {
  return (
    <div className={`verdict ${kind}`}>
      <p className="title">{title}</p>
      <p>{text}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------

const ORDER = { error: 0, warning: 1, information: 2 } as const

/** Rules with a page in the rule reference; XML Schema errors have none. */
const ruleUrl = (id: string, locale: Locale) => (/^(BR|PEPPOL|CII|UBL)-/.test(id) ? localize(locale, `/rules/${id}`) : undefined)
/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
const textOf = (f: Finding) => f.message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

interface FindingsProps {
  readonly report: Report
  readonly locale: Locale
  readonly titles: Titles
  readonly active?: string | undefined
  readonly onActive?: (rule: string | undefined) => void
}

function Findings({ report, locale, titles, active, onActive }: FindingsProps) {
  const t = text[locale]
  const findings = report.findings.toSorted((a, b) => ORDER[a.severity] - ORDER[b.severity])
  const { error, warning, information } = report.counts
  const counts = [error && t.errors(error), warning && t.warnings(warning), information && t.notes(information)].filter(Boolean).join(", ")
  const verdict = !report.complete ? "incomplete" : report.valid ? "valid" : "invalid"
  return (
    <>
      <Verdict kind={verdict} title={t.verdicts[verdict]} text={`${counts || t.noFindings}${verdict === "incomplete" ? `. ${t.incomplete}` : ""}`} />

      {report.problems.length > 0 && (
        <ul className="problems">
          {report.problems.map((p, i) => (
            <li key={i}>
              {p.ruleId && <code>{p.ruleId}</code>} {t.problem} {p.error}
            </li>
          ))}
        </ul>
      )}

      {findings.length > 0 && (
        <ol className="findings">
          {findings.map((f, i) => {
            const url = ruleUrl(f.ruleId, locale)
            const title = titles[f.ruleId]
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
    </>
  )
}

function Facts({ report, t }: { report: Report; t: CheckerText }) {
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
        <input type="date" value={options.date} onChange={(e) => onChange({ ...options, date: e.target.value })} />
      </label>
    </div>
  )
}
