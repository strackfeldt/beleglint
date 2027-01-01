// The checked invoice as a sheet of paper, the same as in the viewer on the website.
import { useEffect, useEffectEvent, useState, type MouseEvent } from "react"
import { toast } from "sonner"
import { InvoiceView } from "@beleglint/docs/src/components/viewer/invoice-view.tsx"
import { usePrintTitle } from "@beleglint/docs/src/components/viewer/print-title.ts"
import type { Checked, Opened } from "../shared/types"
import { useText, viewer } from "./lib/text"
import "@beleglint/docs/src/components/checker/checker.css"
import "@beleglint/docs/src/components/viewer/viewer.css"

/** `checked`: missing until the check is done. Only the invoice that was checked is shown; `onChanged` is told if the file has another one now. */
export function InvoicePanel({ path, name, checked, onShown, onChanged }: { path: string; name: string; checked: Checked | undefined; onShown: (isShown: boolean) => void; onChanged: () => void }) {
  const { t, locale } = useText()
  const v = viewer[locale]
  const [latest, setLatest] = useState<{ readonly of: Checked; readonly opened: Opened }>()
  // Never that of an earlier check, not even for a moment.
  const opened = latest?.of === checked ? latest?.opened : undefined
  const changed = useEffectEvent(onChanged)

  useEffect(() => {
    if (!checked) return
    let isLate = false
    void window.api
      .read(path, checked.fingerprint)
      .catch((e: Error): Opened => ({ ok: false, kind: "other", message: e.message }))
      .then((next) => {
        if (isLate) return
        if (!next.ok && next.kind === "changed") changed()
        else setLatest({ of: checked, opened: next })
      })
    return () => void (isLate = true)
  }, [path, checked])

  const isShown = opened?.ok === true
  useEffect(() => {
    onShown(isShown)
    return () => onShown(false)
  }, [isShown, onShown])

  usePrintTitle(opened?.ok ? opened.result : undefined, locale)

  const save = async (file: string, content: Uint8Array) => {
    const saved = await window.api.saveFile(file, content, locale, [path]).catch((e: Error) => ({ status: "failed" as const, message: e.message }))
    if (saved.status === "saved") toast.success(t.check.saved)
    if (saved.status === "failed") toast.error(t.check.unsaved, { description: saved.message })
  }
  // The sender of the invoice chose these addresses, so the app asks first.
  const askBeforeOpening = (e: MouseEvent) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>("a[target=_blank]")
    if (!link) return
    e.preventDefault()
    void window.api.openLink(link.href, locale)
  }

  if (!opened?.ok)
    return (
      <div role="status" className="mx-auto max-w-3xl px-6 py-8 select-text">
        {opened ? (
          <>
            <h1 className="text-lg font-semibold tracking-tight">{v.failed}</h1>
            <p className="text-muted-foreground [overflow-wrap:anywhere]">{opened.kind === "input" ? v.errors({ kind: "input", message: opened.message }) : t.error({ kind: "ReadError", message: opened.message })}</p>
          </>
        ) : (
          <p className="text-muted-foreground">{v.reading}</p>
        )}
      </div>
    )
  return (
    // Two elements, because .checker has a --muted of its own.
    <div className="invoice-panel min-h-full select-text" onClick={askBeforeOpening} onAuxClick={askBeforeOpening}>
      <div className="checker viewer">
        <div className="desk">
          <InvoiceView result={opened.result} name={name} locale={locale} onSave={(file, content) => void save(file, content)} />
        </div>
      </div>
    </div>
  )
}
