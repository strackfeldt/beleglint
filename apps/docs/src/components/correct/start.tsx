"use client"

// The start of the correction tools: a guide with a few questions, and the tools themselves for those who know what
// they need.
import { useEffect, useRef, useState } from "react"
import { button, link } from "@/components/home/styles"
import { directPaths, nextStep, paths, questions, type Answers, type PathId, type QuestionId } from "@/lib/correction"
import { count } from "@/lib/events"
import { takeOver } from "@/lib/hand-over"
import type { Locale, Localized } from "@/lib/i18n"
import { FixInvoice } from "./fix-invoice"
import type { Given } from "./open-invoice"
import { RequestCorrection } from "./request"
import { WithTerms } from "./terms"

const en = {
  title: "What do you want to do?",
  help: "Help me choose",
  helpText: "Four short questions at most, then you see what is usual in such a case.",
  or: "or choose directly",
  mine: "I wrote the invoice",
  mineHint: "For Leitweg-ID, order or contract number, contact, electronic address and IBAN — not for amounts, dates or postal addresses.",
  theirs: "I received the invoice",
  tools: { send: "Fix before sending", resend: "Fix and send again", request: "Request a correction" } satisfies Record<(typeof directPaths)[number], string>,
  askFix: "The customer wants a new file — fix it here",
  ready: (name: string) => `${name} is ready and opens in the tool you choose.`,
  also: "Also common:",
  back: "Back",
  restart: "Start over",
  change: "Change",
  steps: "How it usually goes",
  sources: "Sources",
  unsettled: "Not settled:",
  general: "This is general information about German VAT law, not advice on your invoice. You decide what fits. If you are not sure, ask a tax adviser.",
}
const text: Localized<typeof en> = {
  en,
  de: {
    title: "Was möchtest du tun?",
    help: "Hilf mir bei der Auswahl",
    helpText: "Höchstens vier kurze Fragen, dann siehst du, was in so einem Fall üblich ist.",
    or: "oder direkt auswählen",
    mine: "Ich habe die Rechnung geschrieben",
    mineHint: "Für Leitweg-ID, Bestell- oder Vertragsnummer, Ansprechpartner, elektronische Adresse und IBAN – nicht für Beträge, Rechnungsdatum oder Anschriften.",
    theirs: "Ich habe die Rechnung bekommen",
    tools: { send: "Vor dem Versand korrigieren", resend: "Korrigieren und erneut senden", request: "Korrektur anfordern" },
    askFix: "Der Kunde möchte eine neue Datei – hier korrigieren",
    ready: (name) => `${name} liegt bereit und öffnet sich im Werkzeug, das du wählst.`,
    also: "Auch üblich:",
    back: "Zurück",
    restart: "Von vorn",
    change: "Ändern",
    steps: "So läuft es meist ab",
    sources: "Quellen",
    unsettled: "Nicht abschließend geklärt:",
    general: "Das sind allgemeine Informationen zum deutschen Umsatzsteuerrecht, keine Beratung zu deiner Rechnung. Was passt, entscheidest du. Bist du nicht sicher, frag eine Steuerberatung.",
  },
}
const heading = "text-2xl font-semibold tracking-[-0.02em] outline-none"

type View = { readonly kind: "start" } | { readonly kind: "guide"; readonly answers: Answers } | { readonly kind: "path"; readonly path: PathId; readonly back?: View }

export function CorrectionStart({ locale }: { locale: Locale }) {
  const t = text[locale]
  const [view, setView] = useState<View>({ kind: "start" })
  const title = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  const go = (next: View) => {
    moved.current = true
    setView(next)
    const step = next.kind === "guide" ? nextStep(next.answers) : next
    const tool = "path" in step && directPaths.find((id) => id === step.path)
    if (tool) count("Correction start", { path: tool, via: next.kind === "guide" ? "guide" : "direct" })
  }
  /** From the checker. Only its user knows who wrote the invoice, and so which tool is right. */
  const [given, setGiven] = useState<Given>()
  useEffect(() => {
    const found = takeOver("correction")
    const file = found?.files[0]
    if (file instanceof File) setGiven({ file, rules: found?.rules })
  }, [])
  // The button that was pressed is gone: go on at the new heading.
  useEffect(() => {
    if (moved.current) title.current?.focus({ preventScroll: true })
  }, [view])

  if (view.kind === "start")
    return (
      <section>
        <h2 ref={title} tabIndex={-1} className={heading}>
          {t.title}
        </h2>
        {given && (
          <p className="mt-3 max-w-2xl break-words">
            <bdi>{t.ready(given.file.name)}</bdi>
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" className={button.primary} onClick={() => go({ kind: "guide", answers: {} })}>
            {t.help}
          </button>
          <span className="text-fd-muted-foreground">{t.helpText}</span>
        </div>
        <p className="my-8 flex items-center gap-4 text-sm text-fd-muted-foreground before:flex-1 before:border-t after:flex-1 after:border-t">{t.or}</p>
        {([[t.mine, directPaths.filter((id) => id !== "request"), t.mineHint], [t.theirs, ["request"], undefined]] as const).map(([who, tools, hint]) => (
          <div key={who} role="group" aria-label={who} className="mt-6">
            <p className="font-medium">{who}</p>
            {hint && <p className="mt-1 max-w-2xl text-sm text-fd-muted-foreground">{hint}</p>}
            <div className="mt-3 flex flex-wrap gap-3">
              {tools.map((id) => (
                <button key={id} type="button" className={button.secondary} onClick={() => go({ kind: "path", path: id })}>
                  {t.tools[id]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
    )

  const answers = view.kind === "guide" ? view.answers : {}
  const answered = Object.entries(answers) as ReadonlyArray<[QuestionId, string]>
  const before = (n: number): View => ({ kind: "guide", answers: Object.fromEntries(answered.slice(0, n)) })
  const step = view.kind === "guide" ? nextStep(answers) : { path: view.path }
  const question = "question" in step ? questions[step.question] : undefined
  const backTarget: View = view.kind === "path" && view.back ? view.back : answered.length ? before(answered.length - 1) : { kind: "start" }
  return (
    <section>
      <p className="flex gap-5 text-sm">
        <button type="button" className={`${link} cursor-pointer`} onClick={() => go(backTarget)}>
          {t.back}
        </button>
        {(answered.length > 0 || (view.kind === "path" && view.back)) && (
          <button type="button" className={`${link} cursor-pointer`} onClick={() => go({ kind: "start" })}>
            {t.restart}
          </button>
        )}
      </p>
      {answered.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-fd-muted-foreground">
          {answered.map(([id, value], n) => {
            const label = questions[id].options.find((o) => o.value === value)!.label[locale]
            return (
              <li key={id}>
                {label}{" "}
                <button type="button" aria-label={`${t.change}: ${label}`} className={`${link} cursor-pointer`} onClick={() => go(before(n))}>
                  {t.change}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {"question" in step && question && (
        <>
          <h2 ref={title} tabIndex={-1} className={`mt-6 ${heading}`}>
            {question.title[locale]}
          </h2>
          {question.hint && (
            <p className="mt-3 max-w-2xl text-fd-muted-foreground">
              <WithTerms locale={locale}>{question.hint[locale]}</WithTerms>
            </p>
          )}
          <ul className="mt-5 grid gap-4">
            {question.options.map((o) => (
              <li key={o.value} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <button type="button" className={`${button.secondary} max-sm:h-auto max-sm:min-h-10 max-sm:py-2 max-sm:text-start max-sm:whitespace-normal`} onClick={() => go({ kind: "guide", answers: { ...answers, [step.question]: o.value } })}>
                  {o.label[locale]}
                </button>
                {o.hint && (
                  <span className="max-w-xl text-sm text-fd-muted-foreground">
                    <WithTerms locale={locale}>{o.hint[locale]}</WithTerms>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {"path" in step && <Answer key={step.path} path={step.path} given={given} onPath={(path) => go(path ? { kind: "path", path, back: view } : { kind: "guide", answers: { role: "issuer" } })} locale={locale} title={title} />}
    </section>
  )
}

/** `onPath` goes to another answer, or to the questions for issuers. */
function Answer({ path, given, onPath, locale, title }: { path: PathId; given: Given | undefined; onPath: (path?: PathId) => void; locale: Locale; title: React.Ref<HTMLHeadingElement> }) {
  const t = text[locale]
  const [showAskFix, setShowAskFix] = useState(false)
  const { title: name, why, steps, sources, unsettled } = paths[path]
  const isDirectFix = path === "resend" || path === "send"
  return (
    <>
      <h2 ref={title} tabIndex={-1} className={`mt-6 ${heading}`}>
        {name[locale]}
      </h2>
      <p className="mt-3 max-w-2xl">
        <WithTerms locale={locale}>{why[locale]}</WithTerms>
      </p>
      {isDirectFix && unsettled && (
        <p className="mt-3 max-w-2xl text-sm text-fd-muted-foreground">
          <strong className="font-medium text-fd-foreground">{t.unsettled}</strong> {unsettled[locale]}
        </p>
      )}
      {path !== "request" && <p className="mt-2 max-w-2xl text-sm text-fd-muted-foreground">{t.general}</p>}
      {isDirectFix && (
        <>
          <div className="mt-8 max-sm:-mx-2">
            <FixInvoice given={given} isUnsent={path === "send"} onGuide={() => onPath()} locale={locale} />
          </div>
          <details className="mt-8 max-w-2xl">
            <summary className="cursor-pointer text-sm font-medium">{t.steps}</summary>
            <ol className="mt-2 list-decimal space-y-2 ps-5 text-sm text-fd-muted-foreground">
              {steps[locale].map((s) => (
                <li key={s}>
                  <WithTerms locale={locale}>{s}</WithTerms>
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
      {path === "request" ? (
        <div className="mt-6 max-sm:-mx-2">
          <RequestCorrection given={given} locale={locale} />
        </div>
      ) : !isDirectFix ? (
        <>
          <h3 className="mt-8 font-medium">{t.steps}</h3>
          <ol className="mt-2 max-w-2xl list-decimal space-y-2 ps-5">
            {steps[locale].map((s) => (
              <li key={s}>
                <WithTerms locale={locale}>{s}</WithTerms>
              </li>
            ))}
          </ol>
          {unsettled && (
            <p className="mt-5 max-w-2xl">
              <strong className="font-medium">{t.unsettled}</strong> {unsettled[locale]}
            </p>
          )}
          {path === "ask-first" &&
            (showAskFix ? (
              <div className="mt-8 max-sm:-mx-2">
                <FixInvoice given={given} isUnsent={false} onGuide={() => onPath()} locale={locale} />
              </div>
            ) : (
              <div className="mt-6">
                <button type="button" className={button.secondary} onClick={() => (setShowAskFix(true), count("Correction start", { path: "resend", via: "guide" }))}>
                  {t.askFix}
                </button>
              </div>
            ))}
          {path === "correct" && (
            <p className="mt-5">
              {t.also}{" "}
              <button type="button" className={`${link} cursor-pointer`} onClick={() => onPath("cancel")}>
                {paths.cancel.title[locale]}
              </button>
            </p>
          )}
        </>
      ) : null}
      {sources.length > 0 && (
        <p className="mt-6 flex flex-wrap gap-x-4 text-sm text-fd-muted-foreground">
          {t.sources}:
          {sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className={link}>
              {s.name[locale]}
            </a>
          ))}
        </p>
      )}
    </>
  )
}
