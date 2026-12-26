// The PDF of a checked invoice, before it is saved: what it will say differently, and why there may be none.
// The rules for that are those of the viewer on the website (apps/docs/src/components/viewer/convert-panel.tsx).
import { useEffect, useRef, useState } from "react"
import { TriangleAlertIcon } from "lucide-react"
import { toast } from "sonner"
import { describe, fieldOf } from "@beleglint/docs/src/components/viewer/fields.ts"
import type { Difference, PreparedPdf, ReadyPdf } from "../shared/types"
import { Button } from "@/components/ui/button"
import { Findings } from "./check-tab"
import { refusalText, useText, viewer } from "./lib/text"

export function PdfPanel({ path, prepared, onClose }: { path: string; prepared: PreparedPdf; onClose: () => void }) {
  const p = useText().t.pdf
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  const ready = prepared.status === "ready" ? prepared : undefined
  const count = ready?.converted?.differences.length ?? 0
  const title = !ready ? p.failed : !ready.converted ? p.ready : count ? p.differs(count) : p.same
  return (
    <section aria-label={p.start} className="flex flex-col gap-4 rounded-md border bg-card px-4 py-4 select-text">
      <h2 ref={heading} tabIndex={-1} className="font-semibold outline-none">
        {title}
      </h2>
      {ready ? (
        <Ready path={path} pdf={ready} onClose={onClose} />
      ) : (
        <>
          <NotCreated prepared={prepared as Exclude<PreparedPdf, ReadyPdf>} />
          <Button variant="outline" size="sm" className="self-start" onClick={onClose}>
            {p.close}
          </Button>
        </>
      )}
    </section>
  )
}

function NotCreated({ prepared }: { prepared: Exclude<PreparedPdf, ReadyPdf> }) {
  const { t, locale } = useText()
  const p = t.pdf
  switch (prepared.status) {
    case "unchecked":
      return <p>{prepared.error.kind === "NoMatchingRuleSet" ? p.noRules : t.error(prepared.error)}</p>
    case "invalid": {
      const { report, isConverted } = prepared
      return (
        <>
          <p>{isConverted ? (report.complete ? p.convertedInvalid : p.convertedIncomplete) : report.complete ? p.invalid : p.incomplete}</p>
          <Findings report={report} />
        </>
      )
    }
    case "impossible":
      return (
        <>
          <p>{p.impossible}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {prepared.issues.slice(0, SHOWN).map(({ path, message }, i) => (
              <li key={i}>
                <span className="font-medium">{fieldOf(path, locale)}:</span> {message}
              </li>
            ))}
          </ul>
        </>
      )
    case "refused":
      return <p>{refusalText(prepared.refusal, locale)}</p>
    default:
      return <p className="[overflow-wrap:anywhere]">{prepared.message}</p>
  }
}

/** Rows that are shown at once; a hostile file could have a million. */
const SHOWN = 1000

function Ready({ path, pdf: { pdf, converted, hasFiles }, onClose }: { path: string; pdf: ReadyPdf; onClose: () => void }) {
  const { t, locale } = useText()
  const p = t.pdf
  const v = viewer[locale]
  const [all, setAll] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const differences = converted?.differences ?? []
  const isHidden = !all && differences.length > SHOWN
  const questions = (converted?.questions ?? []).map(({ topic, kind }) => (kind === "unknown" ? v.directionUnknown : v[kind][topic]))
  const changes = (converted?.changed ?? []).map((topic) => v.convert.changed[topic])
  const mustAccept = questions.length > 0 || changes.length > 0

  const save = async () => {
    setSaving(true)
    setError(undefined)
    const result = await window.api.savePdf(path, pdf, locale).finally(() => setSaving(false))
    if (result.status === "failed") return setError(result.message)
    if (result.status === "cancelled") return
    toast.success(p.saved, { action: { label: t.create.show, onClick: () => void window.api.showInFolder(result.path) }, duration: 10_000 })
    onClose()
  }

  return (
    <>
      {questions.length > 0 && <Warning title={v.convert.contradictory} items={questions} advice={v.convert.contradictoryText} />}
      {changes.length > 0 && <Warning title={v.convert.changes} items={changes} advice={v.convert.changesText} />}
      {converted?.specification && (
        <p className="[overflow-wrap:anywhere]">
          {v.convert.specification} <bdi>{converted.specification.after ?? v.convert.nothing}</bdi>. {v.convert.instead} <bdi>{converted.specification.before ?? v.convert.nothing}</bdi>.
        </p>
      )}
      <p>{!converted ? p.unchanged : differences.length ? p.differsText : p.sameText}</p>
      {differences.length > 0 && <Differences items={isHidden ? differences.slice(0, SHOWN) : differences} />}
      {isHidden && (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setAll(true)}>
          {v.convert.showAll(differences.length)}
        </Button>
      )}
      {converted && converted.report.findings.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer rounded-md outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">{p.remarks}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <Findings report={converted.report} />
          </div>
        </details>
      )}
      <p className="text-muted-foreground">
        {p.pages} {hasFiles && p.files} {p.keep}
      </p>
      {error && (
        <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
          <span className="font-medium">{p.unsaved}.</span> {error}
        </p>
      )}
      {/* Only once every difference can be seen. */}
      {!isHidden && mustAccept && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          {p.accept}
        </label>
      )}
      <div className="flex gap-2">
        {!isHidden && (
          <Button size="sm" variant={differences.length ? "outline" : "default"} disabled={saving || (mustAccept && !accepted)} onClick={() => void save()}>
            {differences.length ? p.saveDifferent : p.save}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={saving} onClick={onClose}>
          {p.cancel}
        </Button>
      </div>
    </>
  )
}

function Warning({ title, items, advice }: { title: string; items: ReadonlyArray<string>; advice: string }) {
  return (
    <div className="flex gap-3 rounded-md bg-muted px-3 py-2.5">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-medium">{title}</p>
        {items.map((item) => (
          <p key={item}>{item}</p>
        ))}
        <p className="text-muted-foreground">{advice}</p>
      </div>
    </div>
  )
}

function Differences({ items }: { items: ReadonlyArray<Difference> }) {
  const { locale } = useText()
  const c = viewer[locale].convert
  const value = (text: string | undefined) => (text === undefined ? <span className="text-muted-foreground">{c.nothing}</span> : <bdi className="whitespace-pre-wrap">{text}</bdi>)
  return (
    <table className="w-full table-fixed text-left [overflow-wrap:anywhere]">
      <thead className="border-b text-muted-foreground">
        <tr>
          {[c.detail, c.before, c.after].map((name) => (
            <th key={name} scope="col" className="py-1.5 pr-3 font-normal">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y">
        {items.map((difference, i) => {
          const { field, before, after } = describe(difference, locale)
          return (
            <tr key={i} className="align-top">
              <th scope="row" className="py-1.5 pr-3 font-medium">
                {field}
              </th>
              <td className="py-1.5 pr-3">{value(before)}</td>
              <td className="py-1.5">{value(after)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
