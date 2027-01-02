"use client"

// For the recipient of an invoice with mistakes: checks the file and writes the email that asks the sender for a
// correction. It never changes the invoice, because only its issuer may do that.
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react"
import type { Report, ValidateOptions } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { Findings, useTitles, Verdict, verdictOf } from "@/components/checker/report"
import { startValidator } from "@/components/checker/start-validator"
import { text as checkerText } from "@/components/checker/text"
import { button } from "@/components/home/styles"
import { invoiceCheck } from "@/components/viewer/check-invoice"
import { checkErrorText } from "@/components/viewer/convert-panel"
import { readFile } from "@/components/viewer/read-file"
import { text as viewerText } from "@/components/viewer/text"
import { safeFileName, save } from "@/components/viewer/untrusted"
import { takeOver } from "@/lib/hand-over"
import type { Locale, Localized } from "@/lib/i18n"
import { noGuarantee } from "@/lib/no-guarantee"
import { correctionMail, mailLink, reportText, type Mail } from "./mail"
import "@/components/checker/checker.css"

const en = {
  empty: "Open the invoice you received",
  emptyText: "XRechnung, ZUGFeRD or Factur-X, as XML or PDF. You can also drop the file here.",
  choose: "Choose a file",
  another: "Choose another",
  fine: "The check found no errors",
  fineText: "Prices, quantities and tax rates can still be wrong; no check finds that. Then describe the mistake in the email.",
  mail: "Your email to the sender",
  mailText: "Read it and change what you like. We do not send anything.",
  language: "Language of the email",
  to: "To",
  noAddress: "The invoice has no email address",
  subject: "Subject",
  body: "Text",
  open: "Open in email program",
  copy: "Copy the text",
  copied: "Copied",
  copyFailed: "The browser did not allow copying. Select the text and copy it yourself.",
  report: "Download the report",
  attach: "Attach the report and the invoice yourself. A website cannot do that.",
  attachInvoiceOnly: "Attach the invoice yourself. A website cannot do that.",
  tooLong: "The text is too long to hand over to the email program. Copy it and paste it there.",
  keep: "Keep the invoice and the report, even after the correction has arrived.",
  keepInvoiceOnly: "Keep the invoice, even after the correction has arrived.",
  reportName: "check-report",
}
const text: Localized<typeof en> = {
  en,
  de: {
    empty: "Öffne die Rechnung, die du bekommen hast",
    emptyText: "XRechnung, ZUGFeRD oder Factur-X, als XML oder PDF. Du kannst die Datei auch hierher ziehen.",
    choose: "Datei wählen",
    another: "Andere wählen",
    fine: "Die Prüfung hat keine Fehler gefunden",
    fineText: "Preise, Mengen und Steuersätze können trotzdem falsch sein; das findet keine Prüfung. Beschreib den Fehler dann in der E-Mail.",
    mail: "Deine E-Mail an den Absender",
    mailText: "Lies sie durch und ändere, was du möchtest. Wir verschicken nichts.",
    language: "Sprache der E-Mail",
    to: "An",
    noAddress: "In der Rechnung steht keine E-Mail-Adresse",
    subject: "Betreff",
    body: "Text",
    open: "Im E-Mail-Programm öffnen",
    copy: "Text kopieren",
    copied: "Kopiert",
    copyFailed: "Der Browser hat das Kopieren nicht erlaubt. Markiere den Text und kopiere ihn selbst.",
    report: "Prüfbericht herunterladen",
    attach: "Häng den Prüfbericht und die Rechnung selbst an. Eine Website kann das nicht.",
    attachInvoiceOnly: "Häng die Rechnung selbst an. Eine Website kann das nicht.",
    tooLong: "Der Text ist zu lang, um ihn an das E-Mail-Programm zu übergeben. Kopiere ihn und füg ihn dort ein.",
    keep: "Bewahre die Rechnung und den Prüfbericht auf, auch wenn die Korrektur da ist.",
    keepInvoiceOnly: "Bewahre die Rechnung auf, auch wenn die Korrektur da ist.",
    reportName: "pruefbericht",
  },
}

interface Checked {
  readonly name: string
  /** Missing if the file is broken XML that only the validator could report on. */
  readonly read: ReadResult | undefined
  readonly report: Report
}
/** As many as the list shows at once. */
const MAX_FINDINGS = 1000

type State = { readonly phase: "empty" | "busy" } | { readonly phase: "failed"; readonly message: string } | ({ readonly phase: "checked" } & Checked)

export function RequestCorrection({ locale }: { locale: Locale }) {
  const t = text[locale]
  const [state, setState] = useState<State>({ phase: "empty" })
  const [dragging, setDragging] = useState(false)
  const validator = useRef<ReturnType<typeof invoiceCheck>>(undefined)
  const run = useRef<AbortController>(undefined)
  const titles = useTitles(locale, {})

  useEffect(() => {
    const own = (validator.current = invoiceCheck(startValidator, undefined, MAX_FINDINGS))
    return own.stop
  }, [])

  const open = useCallback(
    async (file: File, rules?: ValidateOptions) => {
      run.current?.abort()
      const { signal } = (run.current = new AbortController())
      setState({ phase: "busy" })
      const opened = await readFile(file, signal)
      if (!opened || signal.aborted) return
      // Malformed XML cannot be read as an invoice, but the validator still reports what is wrong with it.
      const bytes = opened.ok ? opened.bytes : opened.error.kind === "input" ? opened.bytes : undefined
      if (!bytes) return setState({ phase: "failed", message: viewerText[locale].errors(opened.ok ? { kind: "other", message: "" } : opened.error) })
      const r = await validator.current!.check(bytes, signal, rules)
      if (!r || signal.aborted) return
      if (r === "stalled") return setState({ phase: "failed", message: viewerText[locale].checkStalled })
      if (r.ok && "report" in r) return setState({ phase: "checked", name: file.name, read: opened.ok ? opened.result : undefined, report: r.report })
      setState({ phase: "failed", message: opened.ok ? checkErrorText(r.ok ? { kind: "other", message: "Unexpected answer" } : r.error, locale) : viewerText[locale].errors(opened.error) })
    },
    [locale],
  )
  useEffect(() => {
    const found = takeOver("correction")
    const file = found?.files[0]
    if (file instanceof File) void open(file, found?.rules)
    return () => run.current?.abort()
  }, [open])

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
                <p className="text-lg font-medium">{t.empty}</p>
                <p className="muted">{t.emptyText}</p>
              </div>
            ) : (
              <bdi className="name">{state.phase === "checked" ? state.name : ""}</bdi>
            )}
            <label className={state.phase === "empty" ? `${button.primary} has-focus-visible:ring-2 has-focus-visible:ring-fd-ring` : "button outline"}>
              <input
                type="file"
                accept=".xml,.pdf,application/xml,text/xml,application/pdf"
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
      {state.phase === "checked" && <MailDraft key={`${state.name} ${state.report.durationMs}`} checked={state} locale={locale} />}
    </div>
  )
}

const field = "mt-1 block w-full rounded-lg border bg-fd-background px-3 py-2 text-[15px] font-normal outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"

function MailDraft({ checked: { name, read, report }, locale }: { checked: Checked; locale: Locale }) {
  const t = text[locale]
  const [language, setLanguage] = useState(locale)
  const titles = useTitles(language, {})
  /** What was changed by hand. Each language has a text of its own; the recipient stays the same. */
  const [changed, setChanged] = useState<Partial<Record<Locale, Partial<Mail>>>>({})
  const [to, setTo] = useState<string>()
  const [copied, setCopied] = useState<"yes" | "failed">()
  const mail: Mail = { ...correctionMail(read, report, titles, language), ...changed[language], ...(to === undefined ? {} : { to }) }
  const { href, hasBody } = mailLink(mail)
  const change = (part: Partial<Mail>) => (setChanged({ ...changed, [language]: { ...changed[language], ...part } }), setCopied(undefined))
  const today = new Date().toLocaleDateString("sv-SE") // YYYY-MM-DD, in local time

  return (
    <section aria-labelledby="mail" className="mt-12">
      <h2 id="mail" className="text-2xl font-semibold tracking-[-0.02em]">
        {t.mail}
      </h2>
      {verdictOf(report) === "valid" && (
        <p className="mt-3 max-w-2xl">
          <strong>{t.fine}.</strong> {t.fineText}
        </p>
      )}
      <p className="mt-3 max-w-2xl text-fd-muted-foreground">{t.mailText}</p>
      <div className="mt-6 grid max-w-3xl gap-4 text-sm font-medium">
        <label>
          {t.language}
          <select className={`${field} max-w-48`} value={language} onChange={(e) => (setLanguage(e.target.value as Locale), setCopied(undefined))}>
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>
        </label>
        <label>
          {t.to}
          <input type="email" className={field} value={mail.to} placeholder={t.noAddress} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label>
          {t.subject}
          <input className={field} value={mail.subject} onChange={(e) => change({ subject: e.target.value })} />
        </label>
        <label>
          {t.body}
          <textarea className={`${field} field-sizing-content min-h-72`} lang={language} value={mail.body} onChange={(e) => change({ body: e.target.value })} />
        </label>
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <a href={href} className={button.primary}>
          {t.open}
        </a>
        <button
          type="button"
          className={button.secondary}
          onClick={() =>
            void navigator.clipboard.writeText(mail.body).then(
              () => setCopied("yes"),
              () => setCopied("failed"),
            )
          }
        >
          {copied === "yes" ? t.copied : t.copy}
        </button>
        {report.findings.length > 0 && (
          <button type="button" className={button.secondary} onClick={() => save(`${t.reportName}-${safeFileName(name, "application/xml").replace(/\.xml$/, "")}.txt`, new TextEncoder().encode(reportText(name, read, report, titles, language, today)))}>
            {t.report}
          </button>
        )}
      </div>
      <p role="status" className="mt-3 text-sm empty:hidden">
        {copied === "failed" ? t.copyFailed : ""}
      </p>
      <ul className="mt-4 max-w-2xl list-disc space-y-1 ps-5 text-sm text-fd-muted-foreground">
        {!hasBody && <li className="text-fd-foreground">{t.tooLong}</li>}
        <li>{verdictOf(report) !== "valid" ? t.attach : t.attachInvoiceOnly}</li>
        <li>{verdictOf(report) !== "valid" ? t.keep : t.keepInvoiceOnly}</li>
      </ul>
      <p className="mt-6 max-w-2xl text-xs text-fd-muted-foreground">{noGuarantee[locale]}</p>
    </section>
  )
}
