import { createFileRoute } from "@tanstack/react-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { Finding, Report, RuleSet } from "beleglint"
import type { Request, Response } from "../validator.worker"

export const Route = createFileRoute("/")({ component: Checker })

// --- worker client --------------------------------------------------------------------------------

type Pending = Map<number, (r: Response) => void>
const useWorker = () => {
  const ref = useRef<{ worker: Worker; pending: Pending; next: number } | null>(null)
  useEffect(() => {
    const worker = new Worker(new URL("../validator.worker.ts", import.meta.url), { type: "module" })
    const pending: Pending = new Map()
    worker.onmessage = (ev: MessageEvent<Response>) => {
      pending.get(ev.data.id)?.(ev.data)
      pending.delete(ev.data.id)
    }
    ref.current = { worker, pending, next: 1 }
    return () => worker.terminate()
  }, [])
  return useCallback(<R extends Response>(req: Omit<Request, "id"> & Record<string, unknown>) => {
    const w = ref.current
    if (!w) return Promise.reject(new Error("worker not ready"))
    const id = w.next++
    return new Promise<R>((resolve) => {
      w.pending.set(id, (r) => resolve(r as R))
      w.worker.postMessage({ ...req, id })
    })
  }, [])
}

interface Conformance {
  readonly matchRate: number | null
  readonly comparisons?: number
  readonly documents?: number
  readonly kositValidator?: string
  readonly configs?: ReadonlyArray<string>
  readonly generatedAt?: string
}

// --- page -------------------------------------------------------------------------------------------

function Checker() {
  const call = useWorker()
  const [ruleSets, setRuleSets] = useState<ReadonlyArray<RuleSet>>([])
  const [syncedAt, setSyncedAt] = useState<string>()
  const [conformance, setConformance] = useState<Conformance>()
  const [choice, setChoice] = useState("")
  const [date, setDate] = useState("")
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array }>()
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState<string>()
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    // Give the worker a tick to start, then load the rule-set list and the conformance summary.
    const t = setTimeout(() => {
      void call<Extract<Response, { ruleSets: unknown }>>({ kind: "ruleSets" }).then((r) => {
        if (r.ok && "ruleSets" in r) (setRuleSets(r.ruleSets), setSyncedAt(r.syncedAt))
      })
    }, 0)
    fetch("/conformance.json")
      .then((r) => r.json() as Promise<Conformance>)
      .then(setConformance)
      .catch(() => setConformance({ matchRate: null }))
    return () => clearTimeout(t)
  }, [call])

  const run = useCallback(
    async (f: { name: string; bytes: Uint8Array }) => {
      setBusy(true)
      setError(undefined)
      setReport(undefined)
      const r = await call<Response>({ kind: "validate", bytes: f.bytes, options: { ...(choice ? { ruleSet: choice } : {}), ...(date ? { date } : {}) } })
      setBusy(false)
      if (!r.ok) setError(r.error)
      else if ("report" in r) setReport(r.report)
    },
    [call, choice, date],
  )

  const load = async (f: File) => {
    const next = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }
    setFile(next)
    void run(next)
  }

  const families = useMemo(() => {
    const byId = new Map<string, RuleSet[]>()
    for (const rs of ruleSets) byId.set(rs.id, [...(byId.get(rs.id) ?? []), rs])
    return [...byId.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [ruleSets])

  return (
    <div className="page">
      <header>
        <img src="/icon.svg" width={36} height={36} alt="" />
        <div>
          <h1>beleglint</h1>
          <p className="tagline">Check XRechnung and ZUGFeRD / Factur-X invoices against the official EN 16931 and XRechnung rules.</p>
        </div>
      </header>

      <main>
        <label
          className={`drop${dragging ? " dragging" : ""}`}
          onDragOver={(e) => (e.preventDefault(), setDragging(true))}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const f = e.dataTransfer.files[0]
            if (f) void load(f)
          }}
        >
          <input type="file" accept=".xml,.pdf,application/xml,text/xml,application/pdf" onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
          <strong>{file ? file.name : "Drop an invoice here or choose a file"}</strong>
          <span>XML (CII or UBL) or ZUGFeRD / Factur-X PDF. Your file is checked in this browser tab and never uploaded.</span>
        </label>

        <details className="options">
          <summary>Options</summary>
          <div className="row">
            <label>
              Rule set
              <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="">Automatic (by specification identifier and invoice date)</option>
                {families.map(([id, versions]) => (
                  <optgroup key={id} label={versions[0]!.title}>
                    <option value={id}>{id} — version by date</option>
                    {versions.map((v) => (
                      <option key={v.version} value={`${v.id}@${v.version}`}>
                        {v.id}@{v.version}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label>
              Validation date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            {file && (
              <button type="button" onClick={() => void run(file)} disabled={busy}>
                Check again
              </button>
            )}
          </div>
        </details>

        {busy && <p className="status">Checking… (the first check loads and compiles the rules; later checks are faster)</p>}
        {error && <p className="status error">{error}</p>}
        {report && <ReportView report={report} />}
      </main>

      <footer>
        <p>
          <strong>Not the official KoSIT validator.</strong> beleglint runs the unmodified official rule files with its own engine.
          {conformance?.matchRate != null && (
            <>
              {" "}
              Last comparison with KoSIT validator {conformance.kositValidator}: {(conformance.matchRate * 100).toFixed(2)} % identical results on {conformance.comparisons} documents
              {conformance.generatedAt ? ` (${conformance.generatedAt.slice(0, 10)})` : ""}.
            </>
          )}
        </p>
        <p>PDF/A-3 conformance of ZUGFeRD / Factur-X PDFs is not checked; only the embedded XML is validated.</p>
        <RuleVersions ruleSets={ruleSets} syncedAt={syncedAt} />
        <p>
          <a href="https://github.com/strackfeldt/beleglint">Source</a> · MIT · Rules: EN 16931 (EUPL-1.2), XRechnung and KoSIT configuration (Apache-2.0)
        </p>
      </footer>
    </div>
  )
}

function RuleVersions({ ruleSets, syncedAt }: { ruleSets: ReadonlyArray<RuleSet>; syncedAt: string | undefined }) {
  const versions = useMemo(() => {
    const out = new Set<string>()
    for (const rs of ruleSets) {
      const [base, kosit] = rs.version.split("+kosit.")
      out.add(rs.id.startsWith("en16931") ? `EN 16931 ${base}` : `XRechnung Schematron ${base}`)
      if (kosit) out.add(`KoSIT configuration ${kosit}`)
    }
    return [...out].sort()
  }, [ruleSets])
  if (!ruleSets.length) return null
  return (
    <p>
      Rules: {versions.join(" · ")}
      {syncedAt ? ` · last sync ${syncedAt.slice(0, 10)}` : ""}
    </p>
  )
}

// --- report ------------------------------------------------------------------------------------------

const SEVERITY_ORDER = { error: 0, warning: 1, information: 2 } as const

function ReportView({ report }: { report: Report }) {
  const [filter, setFilter] = useState<"all" | Finding["severity"]>("all")
  const findings = [...report.findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  const shown = filter === "all" ? findings : findings.filter((f) => f.severity === filter)
  const verdict = !report.complete ? "incomplete" : report.valid ? "valid" : "invalid"
  return (
    <section className="report">
      <div className={`verdict ${verdict}`}>
        <span className="badge">{verdict === "valid" ? "Valid" : verdict === "invalid" ? "Invalid" : "Not fully checked"}</span>
        <span>
          {report.counts.error} errors · {report.counts.warning} warnings · {report.counts.information} notes · {Math.round(report.durationMs)} ms
        </span>
      </div>

      <dl className="facts">
        {report.ruleSet && (
          <>
            <dt>Rule set</dt>
            <dd>
              {report.ruleSet.title} <code>{report.ruleSet.id}@{report.ruleSet.version}</code>
              <div className="muted">{report.ruleSet.reason}</div>
            </dd>
          </>
        )}
        {report.document.attachment && (
          <>
            <dt>Extracted from PDF</dt>
            <dd>
              <code>{report.document.attachment}</code>
            </dd>
          </>
        )}
        {report.document.specificationId && (
          <>
            <dt>Specification</dt>
            <dd>
              <code>{report.document.specificationId}</code>
              {report.document.profile ? ` (${report.document.profile})` : ""}
            </dd>
          </>
        )}
        <dt>Steps</dt>
        <dd>
          {report.steps.map((s) => (
            <div key={s.name}>
              <span className={`step ${s.status}`}>{s.status}</span> {s.name}
              {s.reason ? <span className="muted"> — {s.reason}</span> : null}
            </div>
          ))}
        </dd>
      </dl>

      {report.problems.length > 0 && (
        <div className="status error">
          The engine could not evaluate some rules, so the result is incomplete:
          <ul>
            {report.problems.map((p, i) => (
              <li key={i}>
                {p.ruleId ? <code>{p.ruleId}</code> : null} {p.error}
              </li>
            ))}
          </ul>
        </div>
      )}

      {findings.length > 0 && (
        <>
          <div className="filters">
            {(["all", "error", "warning", "information"] as const).map((f) => (
              <button key={f} type="button" className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
                {f === "all" ? `All (${findings.length})` : `${f} (${report.counts[f]})`}
              </button>
            ))}
          </div>
          <ol className="findings">
            {shown.map((f, i) => (
              <li key={i} className={f.severity}>
                <div className="head">
                  <span className={`sev ${f.severity}`}>{f.severity}</span>
                  <code>{f.ruleId}</code>
                  {f.line ? <span className="muted">line {f.line}</span> : null}
                </div>
                <div className="msg">{f.message}</div>
                {f.location && <code className="loc">{f.location}</code>}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
