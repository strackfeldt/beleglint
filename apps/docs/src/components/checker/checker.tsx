"use client"

// The invoice checker on the home page. It validates in a Web Worker with the rule files that
// scripts/copy-rules.mjs puts under /rules/.
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import type { Finding, Report, RuleSet } from "beleglint"
import { localize, type Locale } from "@/lib/i18n"
import { Specimen } from "./specimen"
import { text, type CheckerText } from "./text"
import { useValidator } from "./use-validator"
import "./checker.css"

interface Invoice {
  readonly name: string
  readonly bytes: Uint8Array
}
interface Options {
  readonly ruleSet: string
  readonly date: string
}
type Result = { readonly report: Report } | { readonly error: string }

export function Checker({ locale }: { locale: Locale }) {
  const t = text[locale]
  const call = useValidator()
  const [ruleSets, setRuleSets] = useState<ReadonlyArray<RuleSet>>([])
  const [options, setOptions] = useState<Options>({ ruleSet: "", date: "" })
  const [invoice, setInvoice] = useState<Invoice>()
  const [result, setResult] = useState<Result>()
  const [dragging, setDragging] = useState(false)
  const latest = useRef(0)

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
  const open = async (file: File) => check({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, options)
  const openSample = async (name: string) => {
    const response = await fetch(`/samples/${name}`)
    if (response.ok) return check({ name, bytes: new Uint8Array(await response.arrayBuffer()) }, options)
    setInvoice({ name, bytes: new Uint8Array() })
    setResult({ error: t.sampleFailed(response.status) })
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

  const picker = (label: string, className: string) => (
    <label className={className}>
      <input
        type="file"
        accept=".xml,.pdf,application/xml,text/xml,application/pdf"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void open(file)
          e.target.value = "" // so that the same file can be chosen again after a fix
        }}
      />
      {label}
    </label>
  )

  return (
    <div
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
      {!invoice ? (
        <div className="start">
          <div className="drop">
            <p className="title">{t.drop}</p>
            {picker(t.choose, "button primary")}
            <p className="muted">{t.privacy}</p>
          </div>
          <div className="sample">
            <Specimen label={t.specimen} />
            <p>
              {t.sample}
              <span className="actions">
                <button type="button" className="button" onClick={() => void openSample("broken.xml")}>
                  {t.checkSample}
                </button>
                <button type="button" className="link" onClick={() => void openSample("valid.xml")}>
                  {t.checkCorrected}
                </button>
              </span>
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="file">
            <span className="name">{invoice.name}</span>
            <span className="actions">
              <button type="button" className="link" onClick={reset}>
                {t.reset}
              </button>
              {picker(t.another, "button")}
            </span>
          </div>
          <div aria-live="polite">
            {!result && (
              <div className="verdict busy">
                <p className="title">{t.busy}</p>
                <p>{t.busyText}</p>
              </div>
            )}
            {result && "error" in result && (
              <div className="verdict invalid">
                <p className="title">{t.failed}</p>
                <p>{result.error}</p>
              </div>
            )}
            {result && "report" in result && <Findings report={result.report} locale={locale} />}
          </div>
          {result && (
            <details className="how" open={"error" in result}>
              <summary>{t.how}</summary>
              {"report" in result && <Facts report={result.report} t={t} />}
              <RuleChoice t={t} ruleSets={ruleSets} options={options} onChange={change} />
            </details>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------

const ORDER = { error: 0, warning: 1, information: 2 } as const

/** Rules with a page in the rule reference; XML Schema errors have none. */
const ruleUrl = (id: string, locale: Locale) => (/^(BR|PEPPOL|CII|UBL)-/.test(id) ? localize(locale, `/rules/${id}`) : undefined)
/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
const textOf = (f: Finding) => f.message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

function Findings({ report, locale }: { report: Report; locale: Locale }) {
  const t = text[locale]
  const findings = report.findings.toSorted((a, b) => ORDER[a.severity] - ORDER[b.severity])
  const { error, warning, information } = report.counts
  const counts = [error && t.errors(error), warning && t.warnings(warning), information && t.notes(information)].filter(Boolean).join(", ")
  const verdict = !report.complete ? "incomplete" : report.valid ? "valid" : "invalid"
  return (
    <>
      <div className={`verdict ${verdict}`}>
        <p className="title">{t.verdicts[verdict]}</p>
        <p>
          {counts || t.noFindings}
          {verdict === "incomplete" && `. ${t.incomplete}`}
        </p>
      </div>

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
            return (
              <li key={i}>
                <span className={`severity ${f.severity}`}>{t.severities[f.severity]}</span>
                {url ? <a href={url}>{f.ruleId}</a> : <span>{f.ruleId}</span>}
                <div>
                  <p>{textOf(f)}</p>
                  {f.location && <code>{f.location}</code>}
                  {f.line && <span className="muted">{t.line(f.line)}</span>}
                </div>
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
