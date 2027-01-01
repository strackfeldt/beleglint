"use client"

// Opens one invoice, checks it, and hands both on. All correction tools begin with this.
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react"
import type { Report, ValidateOptions } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { Findings, useTitles, Verdict } from "@/components/checker/report"
import { startValidator } from "@/components/checker/start-validator"
import { text as checkerText } from "@/components/checker/text"
import { button } from "@/components/home/styles"
import { invoiceCheck } from "@/components/viewer/check-invoice"
import { checkErrorText } from "@/components/viewer/convert-panel"
import { readFile } from "@/components/viewer/read-file"
import { text as viewerText } from "@/components/viewer/text"
import type { Locale, Localized } from "@/lib/i18n"
import "@/components/checker/checker.css"

const text: Localized<{ choose: string; another: string }> = {
  en: { choose: "Choose a file", another: "Choose another" },
  de: { choose: "Datei wählen", another: "Andere wählen" },
}

/** From the checker, with the rules that were chosen there. */
export interface Given {
  readonly file: File
  readonly rules?: ValidateOptions | undefined
}
export interface Checked {
  readonly name: string
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly read: ReadResult
  readonly report: Report
  readonly rules?: ValidateOptions | undefined
}
/** As many as the list shows at once. */
const MAX_FINDINGS = 1000

type State = { readonly phase: "empty" | "busy" } | { readonly phase: "failed"; readonly message: string } | ({ readonly phase: "checked" } & Checked)

/** Checks invoices, one at a time. The answer is a report, or a message why there is none. */
export const useCheck = (locale: Locale) => {
  const validator = useRef<ReturnType<typeof invoiceCheck>>(undefined)
  useEffect(() => {
    const own = (validator.current = invoiceCheck(startValidator, undefined, MAX_FINDINGS))
    return own.stop
  }, [])
  return useCallback(
    async (bytes: Uint8Array, signal: AbortSignal, rules?: ValidateOptions): Promise<Report | string | undefined> => {
      const r = await validator.current!.check(bytes, signal, rules)
      if (!r || signal.aborted) return
      if (r === "stalled") return viewerText[locale].checkStalled
      return r.ok && "report" in r ? r.report : checkErrorText(r.ok ? { kind: "other", message: "Unexpected answer" } : r.error, locale)
    },
    [locale],
  )
}

/** `given` is opened at once. `children` get a new `key` with each file, so they start again. */
export function OpenInvoice({ given, title, hint, accept, locale, children }: { given?: Given | undefined; title: string; hint: string; accept: string; locale: Locale; children: (checked: Checked, key: number) => ReactNode }) {
  const t = text[locale]
  const [state, setState] = useState<State>({ phase: "empty" })
  const [opened, setOpened] = useState(0)
  const [dragging, setDragging] = useState(false)
  const run = useRef<AbortController>(undefined)
  const check = useCheck(locale)
  const titles = useTitles(locale, {})

  const open = useCallback(
    async (file: File, rules?: ValidateOptions) => {
      run.current?.abort()
      const { signal } = (run.current = new AbortController())
      setState({ phase: "busy" })
      setOpened((n) => n + 1)
      const opened = await readFile(file, signal)
      if (!opened || signal.aborted) return
      if (!opened.ok) return setState({ phase: "failed", message: viewerText[locale].errors(opened.error) })
      const report = await check(opened.bytes, signal, rules)
      if (report === undefined) return
      setState(typeof report === "string" ? { phase: "failed", message: report } : { phase: "checked", name: file.name, bytes: opened.bytes, read: opened.result, report, rules })
    },
    [check, locale],
  )
  useEffect(() => {
    if (given) void open(given.file, given.rules)
    return () => run.current?.abort()
  }, [given, open])

  return (
    <div
      onDragOver={(e) => (e.preventDefault(), setDragging(true))}
      onDragLeave={(e: DragEvent<HTMLDivElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const [file] = e.dataTransfer.files
        if (file) void open(file)
      }}
    >
      <div className="checker" data-dragging={dragging || undefined}>
        <div className="panel">
          <div className={state.phase === "empty" ? "flex flex-col items-center gap-3 px-4 py-14 text-center" : "toolbar"}>
            {state.phase === "empty" ? (
              <div>
                <p className="text-lg font-medium">{title}</p>
                <p className="muted">{hint}</p>
              </div>
            ) : (
              <bdi className="name">{state.phase === "checked" ? state.name : ""}</bdi>
            )}
            <label className={state.phase === "empty" ? `${button.primary} has-focus-visible:ring-2 has-focus-visible:ring-fd-ring` : "button outline"}>
              <input
                type="file"
                accept={accept}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void open(file)
                  e.target.value = "" // so that the same file can be chosen again
                }}
              />
              {state.phase === "empty" ? t.choose : t.another}
            </label>
          </div>
          <div aria-live="polite">
            {state.phase !== "empty" && (
              <div className="result wide">
                {state.phase === "busy" && <Verdict kind="busy" title={checkerText[locale].busy} text={checkerText[locale].busyText} />}
                {state.phase === "failed" && <Verdict kind="invalid" title={checkerText[locale].failed} text={state.message} />}
                {state.phase === "checked" && <Findings report={state.report} locale={locale} titles={titles} />}
              </div>
            )}
          </div>
        </div>
      </div>
      {state.phase === "checked" && children(state, opened)}
    </div>
  )
}
