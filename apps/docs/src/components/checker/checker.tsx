"use client"

// The invoice checker on the home page. It validates in a Web Worker with the rule files that
// scripts/copy-rules.mjs puts under /rules/.
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import type { Finding, Report, RuleSet } from "beleglint"
import { Specimen } from "./specimen"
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

export function Checker() {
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
    setResult(r.ok && "report" in r ? { report: r.report } : { error: r.ok ? "Unexpected answer" : r.error })
  }
  const open = async (file: File) => check({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, options)
  const openSample = async (name: string) => {
    const response = await fetch(`/samples/${name}`)
    if (response.ok) return check({ name, bytes: new Uint8Array(await response.arrayBuffer()) }, options)
    setInvoice({ name, bytes: new Uint8Array() })
    setResult({ error: `Could not load the sample (HTTP ${response.status}).` })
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
            <p className="title">Drop your invoice here</p>
            {picker("Choose a file", "button primary")}
            <p className="muted">XML (UBL or CII), or a ZUGFeRD or Factur-X PDF. It is checked in this browser tab and never uploaded.</p>
          </div>
          <div className="sample">
            <Specimen />
            <p>
              No invoice at hand? This one has three mistakes.
              <span className="actions">
                <button type="button" className="button" onClick={() => void openSample("broken.xml")}>
                  Check this invoice
                </button>
                <button type="button" className="link" onClick={() => void openSample("valid.xml")}>
                  Check the corrected one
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
                Start over
              </button>
              {picker("Check another file", "button")}
            </span>
          </div>
          <div aria-live="polite">
            {!result && (
              <div className="verdict busy">
                <p className="title">Checking…</p>
                <p>The first check loads the rules and takes a little longer.</p>
              </div>
            )}
            {result && "error" in result && (
              <div className="verdict invalid">
                <p className="title">Could not be checked</p>
                <p>{result.error}</p>
              </div>
            )}
            {result && "report" in result && <Findings report={result.report} />}
          </div>
          {result && (
            <details className="how" open={"error" in result}>
              <summary>How it was checked</summary>
              {"report" in result && <Facts report={result.report} />}
              <RuleChoice ruleSets={ruleSets} options={options} onChange={change} />
            </details>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`
const ORDER = { error: 0, warning: 1, information: 2 } as const
const LABEL = { error: "Error", warning: "Warning", information: "Note" } as const

/** Rules with a page in the rule reference; XML Schema errors have none. */
const ruleUrl = (id: string) => (/^(BR|PEPPOL|CII|UBL)-/.test(id) ? `/rules/${id}` : undefined)
/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
const textOf = (f: Finding) => f.message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

function Findings({ report }: { report: Report }) {
  const findings = report.findings.toSorted((a, b) => ORDER[a.severity] - ORDER[b.severity])
  const { error, warning, information } = report.counts
  const counts = [error && count(error, "error"), warning && count(warning, "warning"), information && count(information, "note")].filter(Boolean).join(", ")
  const verdict = !report.complete ? "incomplete" : report.valid ? "valid" : "invalid"
  return (
    <>
      <div className={`verdict ${verdict}`}>
        <p className="title">{{ valid: "Valid", invalid: "Invalid", incomplete: "Not fully checked" }[verdict]}</p>
        <p>
          {counts || "No errors, no warnings"}
          {verdict === "incomplete" && ". Some rules did not run, so there may be more to fix."}
        </p>
      </div>

      {report.problems.length > 0 && (
        <ul className="problems">
          {report.problems.map((p, i) => (
            <li key={i}>
              {p.ruleId && <code>{p.ruleId}</code>} could not be evaluated: {p.error}
            </li>
          ))}
        </ul>
      )}

      {findings.length > 0 && (
        <ol className="findings">
          {findings.map((f, i) => {
            const url = ruleUrl(f.ruleId)
            return (
              <li key={i}>
                <span className={`severity ${f.severity}`}>{LABEL[f.severity]}</span>
                {url ? <a href={url}>{f.ruleId}</a> : <span>{f.ruleId}</span>}
                <div>
                  <p>{textOf(f)}</p>
                  {f.location && <code>{f.location}</code>}
                  {f.line && <span className="muted">Line {f.line}</span>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </>
  )
}

const STATUS = { passed: "Passed", failed: "Failed", skipped: "Skipped" } as const

function Facts({ report }: { report: Report }) {
  const { ruleSet, document, steps } = report
  return (
    <dl>
      {ruleSet && (
        <>
          <dt>Rule set</dt>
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
          <dt>Embedded file</dt>
          <dd>{document.attachment}</dd>
        </>
      )}
      {document.specificationId && (
        <>
          <dt>Specification</dt>
          <dd>
            {document.profile}
            <code>{document.specificationId}</code>
          </dd>
        </>
      )}
      <dt>Steps</dt>
      <dd>
        <ul>
          {steps.map((s) => (
            <li key={s.name}>
              {s.name}: <span className={s.status}>{STATUS[s.status]}</span>
              {s.reason && <span className="muted"> ({s.reason})</span>}
            </li>
          ))}
        </ul>
      </dd>
      <dt>Time</dt>
      <dd>{Math.round(report.durationMs)} ms</dd>
    </dl>
  )
}

function RuleChoice({ ruleSets, options, onChange }: { ruleSets: ReadonlyArray<RuleSet>; options: Options; onChange: (options: Options) => void }) {
  const families = useMemo(() => Object.entries(Object.groupBy(ruleSets, (r) => r.id)).sort(([a], [b]) => a.localeCompare(b)), [ruleSets])
  return (
    <div className="options">
      <label>
        Check with
        <select value={options.ruleSet} onChange={(e) => onChange({ ...options, ruleSet: e.target.value })}>
          <option value="">The rules the invoice names</option>
          {families.map(([id, versions = []]) => (
            <optgroup key={id} label={versions[0]?.title}>
              <option value={id}>{id}, version by date</option>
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
        Rules valid on (default: issue date)
        <input type="date" value={options.date} onChange={(e) => onChange({ ...options, date: e.target.value })} />
      </label>
    </div>
  )
}
