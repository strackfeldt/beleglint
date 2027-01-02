"use client"

// For the issuer of an invoice that was rejected: changes data that German VAT law does not require, and saves the same
// invoice again, with the same number. Nothing can be saved that breaks the rules, or before every change was shown.
import { useEffect, useRef, useState, type ReactNode } from "react"
import type { Finding, Report } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { FindingList, ruleUrl, textOf, titleOf, useTitles, Verdict, verdictOf } from "@/components/checker/report"
import { text as checkerText } from "@/components/checker/text"
import { button, link } from "@/components/home/styles"
import { refusalText } from "@/components/viewer/convert-panel"
import { runWorker } from "@/components/viewer/run-worker"
import { safeFileName, save, withoutInvisible } from "@/components/viewer/untrusted"
import type { Locale, Localized } from "@/lib/i18n"
import { fieldText, schemeName, schemes } from "./field-text"
import { fieldIds, fieldsOf, isBlockingError, isIban, tidy, type FieldId, type Values } from "./fields"
import type { Fields, Fixed } from "./fix"
import type { FixRequest, FixResponse } from "./fix.worker"
import { distinct, isSelfBilled, resendMail } from "./mail"
import { field, MailDraft } from "./mail-draft"
import { OpenInvoice, useCheck, type Checked, type Given } from "./open-invoice"
import { WithTerms } from "./terms"

const en = {
  empty: "Open the invoice you wrote",
  emptyText: "XRechnung, ZUGFeRD or Factur-X, as XML or PDF. You can also drop the file here.",
  own: "Only change invoices that you issued yourself, or for the business that did.",
  loading: "Reading the fields…",
  title: "What should change?",
  wrong: "The check found a mistake here:",
  line: "line",
  others: "Change something else",
  fixed: "You can change only these fields here. Number, date, names, addresses, items, amounts and VAT stay as they are.",
  unfixable: (n: number): string => (n === 1 ? "This mistake cannot be corrected here:" : "These mistakes cannot be corrected here:"),
  unfixableText: "Correct it in your invoicing software.",
  unfixableBlocked: "So this invoice cannot be saved here. Correct it in your invoicing software.",
  unmapped: (n: number): string => (n === 1 ? "This error could not be matched to a field:" : "These errors could not be matched to a field:"),
  unmappedText: "It may clear when you fix a field below; otherwise correct it in your invoicing software.",
  unreadable: "This file cannot be edited here. Create it again in your invoicing software.",
  guide: "See what is usual then",
  kind: "Kind of address",
  noKind: "Please choose",
  needKind: "Choose the kind of address, too.",
  badIban: "This IBAN is not valid: check its length and digits.",
  usual: "Use the usual value",
  locked: "This invoice has several of them, or no place for one. Change it in your invoicing software.",
  emptied: "A field cannot be emptied here. It keeps its value:",
  check: "Correct and check",
  working: "Correcting and checking…",
  nothing: "Change at least one field first.",
  result: { valid: "The corrected invoice is valid", invalid: "The corrected invoice still has mistakes", incomplete: "The corrected invoice could not be checked fully" },
  blocked: "So you cannot save it here. Correct the remaining mistakes above or in your invoicing software.",
  warnings: "The check still has warnings. Read them before you save.",
  was: "Before",
  is: "Now",
  missing: "missing",
  same: "We compared both versions: everything else in the invoice is the same.",
  pages: {
    kept: "The pages of your PDF look as before. Only the invoice data inside it changed.",
    absent: (names: string) => `The pages do not show the new value of: ${names}. Your customer’s program reads it from the data.`,
    unsure: (names: string) => `We cannot tell whether the pages still show the old value of: ${names}. Look at them. If they do, correct the invoice in your invoicing software.`,
    drawn: "Your PDF has new pages",
    withoutLines: "This PDF needs new pages, but the invoice data inside it has no items; only the old pages show them. Correct the invoice in your invoicing software and create the PDF again.",
    outdated: (names: string) => `The old pages still show the old value of: ${names}. So we drew new pages from the invoice data.`,
    locked: "The old pages could not be kept, for example because the PDF is signed or does not follow PDF/A. So we drew new pages from the invoice data.",
    lost: "Your logo, your layout, attached files and everything that was only on the old pages are missing. If you need them, correct the invoice in your invoicing software instead.",
    look: "Look at the saved PDF before you send it.",
  },
  accept: "I issued this invoice, or I act for the business that did. The changes are right.",
  save: "Save the corrected invoice",
  fileEnd: "corrected",
  mail: "Your email to the customer",
  mailSeller: "Your email to the seller",
  attach: "Attach the corrected invoice yourself. A website cannot do that.",
  portal: "If you send invoices through a portal, upload the file there instead.",
  software: "Make the same change in your invoicing software, so that your books match and the next invoice is right.",
  keep: "Keep both files, the original unchanged.",
  refusals: {
    "ubl-pdf": "The invoice inside this PDF is in a format (UBL) that does not belong in a ZUGFeRD PDF. Create it again in your invoicing software.",
    encoding: "This file is stored in a way (UTF-16) that this tool cannot change. Correct the invoice in your invoicing software.",
    doctype: "This file has a part (DOCTYPE) that does not belong in an e-invoice. Create it again in your invoicing software.",
  },
  failures: { start: "The tool could not start. Reload the page and try again.", timeout: "This is taking too long. The file may be too large for this browser.", crash: "The tool stopped unexpectedly. The file may be too large for this browser." },
  failed: "The invoice was not changed. Please correct it in your invoicing software.",
}
const text: Localized<typeof en> = {
  en,
  de: {
    empty: "Öffne die Rechnung, die du geschrieben hast",
    emptyText: "XRechnung, ZUGFeRD oder Factur-X, als XML oder PDF. Du kannst die Datei auch hierher ziehen.",
    own: "Ändere nur Rechnungen, die du selbst ausgestellt hast oder für den Betrieb bearbeitest, der sie ausgestellt hat.",
    loading: "Felder werden gelesen…",
    title: "Was soll sich ändern?",
    wrong: "Hier hat die Prüfung einen Fehler gefunden:",
    line: "Zeile",
    others: "Etwas anderes ändern",
    fixed: "Ändern kannst du hier nur diese Felder. Nummer, Datum, Namen, Anschriften, Positionen, Beträge und Umsatzsteuer bleiben, wie sie sind.",
    unfixable: (n) => (n === 1 ? "Dieser Fehler lässt sich hier nicht beheben:" : "Diese Fehler lassen sich hier nicht beheben:"),
    unfixableText: "Korrigiere das in deinem Rechnungsprogramm.",
    unfixableBlocked: "Deshalb kannst du diese Rechnung hier nicht speichern. Korrigiere sie in deinem Rechnungsprogramm.",
    unmapped: (n) => (n === 1 ? "Dieser Fehler ließ sich keinem Feld zuordnen:" : "Diese Fehler ließen sich keinem Feld zuordnen:"),
    unmappedText: "Vielleicht verschwindet er, wenn du unten ein Feld korrigierst – sonst korrigiere die Rechnung in deinem Rechnungsprogramm.",
    unreadable: "Diese Datei lässt sich hier nicht bearbeiten. Erstelle sie in deinem Rechnungsprogramm neu.",
    guide: "Was dann üblich ist",
    kind: "Art der Adresse",
    noKind: "Bitte wählen",
    needKind: "Wähle auch die Art der Adresse.",
    badIban: "Diese IBAN ist nicht gültig: Prüf die Länge und die Ziffern.",
    usual: "Üblichen Wert einsetzen",
    locked: "Diese Rechnung hat mehrere davon oder keinen Platz dafür. Ändere das in deinem Rechnungsprogramm.",
    emptied: "Leeren lässt sich ein Feld hier nicht. Es behält seinen Wert:",
    check: "Korrigieren und prüfen",
    working: "Wird korrigiert und geprüft…",
    nothing: "Ändere zuerst mindestens ein Feld.",
    result: { valid: "Die korrigierte Rechnung ist gültig", invalid: "Die korrigierte Rechnung hat noch Fehler", incomplete: "Die korrigierte Rechnung ließ sich nicht vollständig prüfen" },
    blocked: "Deshalb kannst du sie hier nicht speichern. Behebe die übrigen Fehler oben oder in deinem Rechnungsprogramm.",
    warnings: "Die Prüfung hat noch Warnungen. Lies sie, bevor du speicherst.",
    was: "Vorher",
    is: "Jetzt",
    missing: "fehlt",
    same: "Wir haben beide Fassungen verglichen: Alles andere in der Rechnung ist gleich.",
    pages: {
      kept: "Die Seiten deines PDFs sehen aus wie vorher. Nur die Rechnungsdaten darin haben sich geändert.",
      absent: (names) => `Auf den Seiten steht der neue Wert nicht bei: ${names}. Das Programm deines Kunden liest ihn aus den Daten.`,
      unsure: (names) => `Wir können nicht erkennen, ob auf den Seiten noch der alte Wert steht bei: ${names}. Sieh nach. Falls ja, korrigiere die Rechnung in deinem Rechnungsprogramm.`,
      drawn: "Dein PDF hat neue Seiten",
      withoutLines: "Dieses PDF braucht neue Seiten, aber in den Rechnungsdaten stehen keine Positionen; die zeigen nur die alten Seiten. Korrigiere die Rechnung in deinem Rechnungsprogramm und erstelle das PDF neu.",
      outdated: (names) => `Auf den alten Seiten steht noch der alte Wert bei: ${names}. Deshalb haben wir aus den Rechnungsdaten neue Seiten erstellt.`,
      locked: "Die alten Seiten konnten nicht bleiben, zum Beispiel weil das PDF signiert ist oder PDF/A nicht einhält. Deshalb haben wir aus den Rechnungsdaten neue Seiten erstellt.",
      lost: "Dein Logo, dein Layout, angehängte Dateien und alles, was nur auf den alten Seiten stand, fehlen. Brauchst du das, korrigiere die Rechnung stattdessen in deinem Rechnungsprogramm.",
      look: "Sieh dir das gespeicherte PDF an, bevor du es verschickst.",
    },
    accept: "Ich habe diese Rechnung ausgestellt oder handle für den Betrieb, der sie ausgestellt hat. Die Änderungen stimmen.",
    save: "Korrigierte Rechnung speichern",
    fileEnd: "korrigiert",
    mail: "Deine E-Mail an den Kunden",
    mailSeller: "Deine E-Mail an den Verkäufer",
    attach: "Häng die korrigierte Rechnung selbst an. Eine Website kann das nicht.",
    portal: "Verschickst du Rechnungen über ein Portal, lade die Datei stattdessen dort hoch.",
    software: "Ändere dasselbe in deinem Rechnungsprogramm. Dann passt deine Buchhaltung, und die nächste Rechnung stimmt.",
    keep: "Bewahre beide Dateien auf, das Original unverändert.",
    refusals: {
      "ubl-pdf": "Die Rechnung in diesem PDF hat ein Format (UBL), das nicht in ein ZUGFeRD-PDF gehört. Erstelle sie in deinem Rechnungsprogramm neu.",
      encoding: "Diese Datei ist so gespeichert (UTF-16), dass dieses Werkzeug sie nicht ändern kann. Korrigiere die Rechnung in deinem Rechnungsprogramm.",
      doctype: "Diese Datei hat einen Teil (DOCTYPE), der nicht in eine E-Rechnung gehört. Erstelle sie in deinem Rechnungsprogramm neu.",
    },
    failures: { start: "Das Werkzeug konnte nicht starten. Lade die Seite neu und versuch es noch einmal.", timeout: "Das dauert zu lange. Vielleicht ist die Datei zu groß für diesen Browser.", crash: "Das Werkzeug wurde unerwartet beendet. Vielleicht ist die Datei zu groß für diesen Browser." },
    failed: "Die Rechnung wurde nicht geändert. Korrigiere sie bitte in deinem Rechnungsprogramm.",
  },
}

const TIME_LIMIT_MS = 30_000
const work = (request: FixRequest, signal: AbortSignal) => runWorker<FixResponse>(() => new Worker(new URL("./fix.worker.ts", import.meta.url), { type: "module" }), request, signal, TIME_LIMIT_MS)

const Notice = ({ children }: { children: ReactNode }) => <p className="mt-8 max-w-2xl rounded-lg border p-4">{children}</p>

interface Use {
  /** Nobody has the invoice yet, so there is nothing to tell the customer. */
  readonly isUnsent: boolean
  /** Opens the guide, for mistakes that need more than this. */
  readonly onGuide: () => void
  readonly locale: Locale
}

export function FixInvoice({ given, ...use }: { given?: Given | undefined } & Use) {
  const { locale } = use
  const t = text[locale]
  return (
    <>
      <p className="mb-4 max-w-2xl font-medium max-sm:mx-2">{t.own}</p>
      <OpenInvoice given={given} title={t.empty} hint={t.emptyText} accept=".xml,.pdf,application/xml,text/xml,application/pdf" collapseFindings locale={locale}>
        {(checked, key) => (checked.read ? <Form key={key} checked={{ ...checked, read: checked.read }} {...use} /> : <Notice>{t.unreadable}</Notice>)}
      </OpenInvoice>
    </>
  )
}

type Readable = Omit<Checked, "read"> & { readonly read: ReadResult }
type Result = { readonly fixed: Fixed; readonly report: Report }

function Form({ checked, isUnsent, onGuide, locale }: { checked: Readable } & Use) {
  const t = text[locale]
  const { bytes, read, report, rules } = checked
  const titles = useTitles(locale, {})
  const check = useCheck(locale)
  const [fields, setFields] = useState<Fields | string>()
  /** Only what was typed. */
  const [typed, setTyped] = useState<Values>({})
  const [state, setState] = useState<"working" | { readonly message: string } | Result>()
  const run = useRef<AbortController>(undefined)
  const result = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const own = new AbortController()
    void work({ bytes, locale }, own.signal).then((settled) => {
      if (!settled) return
      if ("failure" in settled) setFields(t.failures[settled.failure])
      else setFields(settled.answer.ok && "fields" in settled.answer ? withoutInvisible(settled.answer.fields) : t.failed)
    })
    return () => {
      own.abort()
      run.current?.abort()
    }
  }, [bytes, locale, t])
  const isDone = typeof state === "object" && "fixed" in state
  useEffect(() => {
    if (isDone) result.current?.focus()
  }, [isDone])

  if (fields === undefined) return <p className="mt-8" role="status">{t.loading}</p>
  if (typeof fields === "string") return <Notice>{fields}</Notice>
  if ("refusal" in fields) return <Notice>{t.refusals[fields.refusal]}</Notice>

  const { values, locked } = fields
  const broken = report.findings.filter((f) => f.severity === "error").map((finding) => ({ finding, fields: fieldsOf(finding, read.document.syntax) }))
  const mistakesIn = (id: FieldId) => distinct(broken.filter(({ fields }) => fields.includes(id)).map(({ finding }) => finding))
  const unfixable = distinct(broken.filter(({ fields }) => fields.every((id) => locked.includes(id))).map(({ finding }) => finding))
  /** A known business rule that none of the editable fields can satisfy guarantees saving is blocked. */
  const isBlocked = unfixable.some(isBlockingError)
  const first = fieldIds.filter((id) => mistakesIn(id).length > 0 && !locked.includes(id))
  const rest = fieldIds.filter((id) => !first.includes(id))
  const changed = Object.fromEntries(
    Object.entries(typed).flatMap(([key, { value, scheme }]) => {
      const id = key as FieldId
      const now = tidy(id, value)
      return now && (now !== values[id]?.value || scheme !== values[id]?.scheme) ? [[id, { value: now, ...(scheme ? { scheme } : {}) }]] : []
    }),
  ) as Values
  const ids = Object.keys(changed) as FieldId[]
  const lacksKind = ids.some((id) => "scheme" in (typed[id] ?? {}) && !changed[id]!.scheme)
  const hasTypo = changed["BT-84"] !== undefined && !isIban(changed["BT-84"].value)
  const canStart = ids.length > 0 && !lacksKind && !hasTypo && state !== "working"

  const type = (id: FieldId, next: { value: string; scheme?: string }) => {
    run.current?.abort()
    setState(undefined) // it was about other values
    setTyped({ ...typed, [id]: next })
  }
  const start = async () => {
    run.current?.abort()
    const { signal } = (run.current = new AbortController())
    setState("working")
    const settled = await work({ bytes, values: changed, locale }, signal)
    if (!settled || signal.aborted) return
    if ("failure" in settled) return setState({ message: t.failures[settled.failure] })
    if (!settled.answer.ok && settled.answer.isWithoutLines) return setState({ message: t.pages.withoutLines })
    if (!settled.answer.ok && settled.answer.refusal) return setState({ message: refusalText(settled.answer.refusal, locale) })
    if (!settled.answer.ok || !("fixed" in settled.answer)) return setState({ message: `${t.failed}${settled.answer.ok ? "" : ` (${settled.answer.message})`}` })
    const { fixed } = settled.answer
    const report = await check(fixed.file, signal, rules)
    if (report === undefined) return
    setState(typeof report === "string" ? { message: report } : { fixed, report })
  }
  const about = (f: Finding) => {
    const url = ruleUrl(f, locale)
    return (
      <>
        {titleOf(f, titles, locale) ?? withoutInvisible(textOf(f))} {url && <>(<a href={url} target="_blank" className={link}>{f.ruleId}</a>)</>}
        {f.ruleId === "XSD" && f.line && `, ${t.line} ${f.line}`}
      </>
    )
  }
  const input = (id: FieldId) => {
    const { name, hint, usual } = fieldText[id]
    const now = typed[id] ?? values[id] ?? { value: "" }
    const hasKind = id === "BT-34" || id === "BT-49"
    const kind = now.scheme ?? ""
    const isLocked = locked.includes(id)
    const original = values[id]?.value
    const isBadIban = id === "BT-84" && hasTypo
    const isMissingKind = hasKind && changed[id] !== undefined && !changed[id]!.scheme
    return (
      <div key={id}>
        {mistakesIn(id).map((f, i) => (
          <p key={i} className="mb-1 text-sm">
            {t.wrong} {about(f)}
          </p>
        ))}
        <label className="block text-sm font-medium">
          {name[locale]} <span className="font-normal text-fd-muted-foreground">{id}</span>
          <input
            className={`${field} disabled:opacity-60`}
            value={now.value}
            disabled={isLocked}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={isBadIban || undefined}
            aria-describedby={`${id}-hint`}
            onChange={(e) => type(id, { value: e.target.value, ...(hasKind ? { scheme: kind } : {}) })}
          />
        </label>
        {isBadIban && <p className="mt-1 text-sm font-medium">{t.badIban}</p>}
        {hasKind && (
          <label className="mt-2 block text-sm font-medium">
            {t.kind}
            <select className={`${field} max-w-64 disabled:opacity-60`} disabled={isLocked} aria-invalid={isMissingKind || undefined} value={kind} onChange={(e) => type(id, { value: now.value, scheme: e.target.value })}>
              {!kind && <option value="">{t.noKind}</option>}
              {schemes.map(([code, name]) => (
                <option key={code} value={code}>
                  {name[locale]} ({code})
                </option>
              ))}
              {values[id]?.scheme && !schemes.some(([code]) => code === values[id]!.scheme) && <option>{values[id]!.scheme}</option>}
            </select>
          </label>
        )}
        {isMissingKind && <p className="mt-1 text-sm font-medium">{t.needKind}</p>}
        <p id={`${id}-hint`} className="mt-1 text-sm text-fd-muted-foreground">
          {isLocked ? t.locked : original !== undefined && original !== "" && !tidy(id, now.value) ? `${t.emptied} ${original}` : hint && <WithTerms locale={locale}>{hint[locale]}</WithTerms>}{" "}
          {usual && now.value !== usual && !isLocked && (
            <button type="button" className={`${link} cursor-pointer`} onClick={() => type(id, { value: usual })}>
              {t.usual}
            </button>
          )}
        </p>
      </div>
    )
  }

  return (
    <section aria-labelledby="fix" className="mt-12 max-sm:mx-2">
      <h2 id="fix" className="text-2xl font-semibold tracking-[-0.02em]">
        {t.title}
      </h2>
      <p className="mt-3 max-w-2xl text-fd-muted-foreground">{t.fixed}</p>
      {unfixable.length > 0 && (
        <div className="mt-6 max-w-2xl rounded-lg border p-4">
          <p className="font-medium">{isBlocked ? t.unfixable(unfixable.length) : t.unmapped(unfixable.length)}</p>
          <ul className="my-2 list-disc ps-5">
            {unfixable.slice(0, 20).map((f, i) => (
              <li key={i}>{about(f)}</li>
            ))}
            {unfixable.length > 20 && <li>…</li>}
          </ul>
          <p>
            {isBlocked ? t.unfixableBlocked : t.unmappedText}
            {!isUnsent && (
              <>
                {" "}
                <button type="button" className={`${link} cursor-pointer`} onClick={onGuide}>
                  {t.guide}
                </button>
              </>
            )}
          </p>
        </div>
      )}
      {!isBlocked && (
        <form
          className="mt-6 max-w-2xl"
          onSubmit={(e) => {
            e.preventDefault()
            if (canStart) void start()
          }}
        >
          {first.length > 0 ? (
            <>
              <div className="grid gap-6">{first.map(input)}</div>
              <details className="mt-6">
                <summary className="cursor-pointer font-medium">{t.others}</summary>
                <div className="mt-4 grid gap-6">{rest.map(input)}</div>
              </details>
            </>
          ) : (
            <div className="grid gap-6">{rest.map(input)}</div>
          )}
          <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="submit" className={`${isDone ? button.secondary : button.primary} disabled:cursor-default disabled:opacity-50`} disabled={!canStart}>
              {t.check}
            </button>
            <span role="status" className="text-sm text-fd-muted-foreground">
              {state === "working" ? t.working : ids.length === 0 ? t.nothing : lacksKind ? t.needKind : hasTypo ? t.badIban : ""}
            </span>
          </div>
        </form>
      )}
      {typeof state === "object" && "message" in state && <Notice>{state.message}</Notice>}
      {typeof state === "object" && "fixed" in state && <Corrected {...state} checked={checked} isUnsent={isUnsent} heading={result} locale={locale} />}
    </section>
  )
}

function Corrected({ fixed, report, checked, isUnsent, heading, locale }: Result & { checked: Readable; isUnsent: boolean; heading: React.Ref<HTMLHeadingElement>; locale: Locale }) {
  const t = text[locale]
  const titles = useTitles(locale, {})
  const [accepted, setAccepted] = useState(false)
  const [saved, setSaved] = useState(false)
  const verdict = verdictOf(report)
  const { pages } = fixed
  const changes = withoutInvisible(fixed.changes)
  const type = pages ? "pdf" : "xml"
  const name = `${safeFileName(checked.name, `application/${type}`).slice(0, -4)}-${t.fileEnd}.${type}`
  const names = (ids: ReadonlyArray<FieldId>) =>
    ids
      .map((id) => {
        const change = changes.find((c) => c.id === id)
        const schemeOnly = change && change.before?.value === change.after.value && change.before?.scheme !== change.after.scheme
        return schemeOnly ? `${fieldText[id].name[locale]} (${t.kind})` : fieldText[id].name[locale]
      })
      .join(", ")
  return (
    <>
      <h3 ref={heading} tabIndex={-1} className="mt-12 text-xl font-semibold tracking-[-0.01em] outline-none">
        {t.result[verdict]}
      </h3>
      {verdict !== "valid" && (
        <div className="checker mt-3">
          <p>{t.blocked}</p>
          <Verdict kind={verdict} title={checkerText[locale].verdicts[verdict]} text="" />
          <FindingList report={report} locale={locale} titles={titles} />
        </div>
      )}
      {verdict === "valid" && report.counts.warning > 0 && (
        <div className="checker mt-3">
          <p>{t.warnings}</p>
          <FindingList report={report} locale={locale} titles={titles} />
        </div>
      )}
      <dl className="mt-4 grid max-w-2xl gap-4">
        {changes.map(({ id, before, after }) => (
          <div key={id} className="rounded-lg border p-4">
            <dt className="font-medium">{fieldText[id].name[locale]}</dt>
            {([[t.was, before], [t.is, after]] as const).map(([when, value]) => (
              <dd key={when} className="mt-1 flex gap-3">
                <span className="w-16 shrink-0 text-fd-muted-foreground">{when}</span>
                {value?.value ? (
                  <bdi className="min-w-0 break-words">
                    {value.value}
                    {value.scheme && ` (${schemeName(value.scheme, locale)})`}
                  </bdi>
                ) : (
                  <span className="text-fd-muted-foreground">{t.missing}</span>
                )}
              </dd>
            ))}
          </div>
        ))}
      </dl>
      <p className="mt-4">{t.same}</p>
      {verdict === "valid" && (
        <>
          {pages?.kept && (
            <p className="mt-2 max-w-2xl">
              {t.pages.kept} {pages.absent.length > 0 && t.pages.absent(names(pages.absent))}
            </p>
          )}
          {pages && pages.unsure.length > 0 && <Notice>{t.pages.unsure(names(pages.unsure))}</Notice>}
          {pages && !pages.kept && (
            <div className="mt-6 max-w-2xl rounded-lg border p-4">
              <p className="font-medium">{t.pages.drawn}</p>
              <p className="mt-1">
                {pages.outdated.length > 0 ? t.pages.outdated(names(pages.outdated)) : t.pages.locked} {t.pages.lost} {t.pages.look}
              </p>
            </div>
          )}
          <label className="mt-6 flex max-w-2xl items-start gap-3">
            <input type="checkbox" className="mt-1.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            {t.accept}
          </label>
          <button type="button" className={`mt-4 ${saved ? button.secondary : button.primary} disabled:cursor-default disabled:opacity-50`} disabled={!accepted} onClick={() => (save(name, fixed.file), setSaved(true))}>
            {t.save}
          </button>
          {pages?.kept && !isUnsent && <p className="mt-3 max-w-2xl text-sm text-fd-muted-foreground">{t.pages.look}</p>}
          {isUnsent ? (
            <p className="mt-4 max-w-2xl">
              {pages?.kept && t.pages.look} {t.software}
            </p>
          ) : (
            <MailDraft title={isSelfBilled(checked.read) ? t.mailSeller : t.mail} compose={(language) => resendMail(checked.read, { ...fixed, changes }, language)} notes={[t.attach, t.portal, t.software, t.keep]} primary={saved} locale={locale} />
          )}
        </>
      )}
    </>
  )
}
