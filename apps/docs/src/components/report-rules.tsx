"use client"
import Link from "next/link"
import { useId, useState } from "react"
import { findRules, type FoundRules, type RuleIndex } from "@/lib/find-rules"
import { localize, type Locale } from "@/lib/i18n"

const text = {
  en: {
    label: "Paste your report",
    hint: "beleglint finds the rules in it and links to what they mean. It works with the reports of other validators, too, and the report stays in your browser.",
    placeholder: "[BR-DE-15] Das Element „Buyer reference“ (BT-10) muss übermittelt werden. …",
    found: (n: number) => (n === 1 ? "1 rule in your report:" : `${n} rules in your report:`),
    none: "There is no rule ID in this text. Paste the whole report, with IDs such as BR-CO-16.",
    unknown: "We have no page for these:",
    failed: "The list of rules could not be loaded. Check your connection and paste the report again.",
  },
  de: {
    label: "Füg deinen Prüfbericht ein",
    hint: "beleglint findet die Regeln darin und verlinkt ihre Erklärungen. Das klappt auch mit Berichten anderer Validatoren, und der Bericht bleibt in deinem Browser.",
    placeholder: "[BR-DE-15] Das Element „Buyer reference“ (BT-10) muss übermittelt werden. …",
    found: (n: number) => (n === 1 ? "1 Regel in deinem Bericht:" : `${n} Regeln in deinem Bericht:`),
    none: "In diesem Text steht keine Regel-ID. Füg den ganzen Bericht ein, mit IDs wie BR-CO-16.",
    unknown: "Dazu haben wir keine Seite:",
    failed: "Die Liste der Regeln konnte nicht geladen werden. Prüf deine Verbindung und füg den Bericht noch einmal ein.",
  },
}

const indexes = new Map<Locale, Promise<RuleIndex>>()
/** Loads the titles once, and again after a failure. */
const load = (locale: Locale) => {
  const loading = indexes.get(locale) ?? fetch(`/rule-index/${locale}`).then((r) => (r.ok ? (r.json() as Promise<RuleIndex>) : Promise.reject(new Error(String(r.status)))))
  indexes.set(locale, loading)
  loading.catch(() => indexes.delete(locale))
  return loading
}

interface State {
  report: string
  /** Missing while the rules are loading. */
  result?: FoundRules | "failed"
}
/** Only in memory, for the way back from the page of a rule. */
let last: State = { report: "" }

/** A field for a whole report, and the pages of the rules in it. */
export function ReportRules({ locale }: { locale: Locale }) {
  const t = text[locale]
  const id = useId()
  const [{ report, result }, setState] = useState(last)
  const show = (state: State) => {
    last = state
    setState(state)
  }
  const change = (report: string) => {
    show({ report })
    if (!report.trim()) return
    const answer = (result: State["result"]) => {
      // Not for an older text.
      if (last.report === report) show({ report, result })
    }
    load(locale).then((index) => answer(findRules(report, index)), () => answer("failed"))
  }
  const found = result === "failed" ? undefined : result
  return (
    <div className="not-prose my-6 rounded-xl border bg-fd-card p-4">
      <label htmlFor={id} className="font-medium">
        {t.label}
      </label>
      <p id={`${id}-hint`} className="mt-1 text-sm text-fd-muted-foreground">
        {t.hint}
      </p>
      <textarea
        id={id}
        aria-describedby={`${id}-hint`}
        rows={4}
        spellCheck={false}
        value={report}
        onChange={(e) => change(e.target.value)}
        placeholder={t.placeholder}
        className="mt-3 block w-full resize-y rounded-lg border bg-fd-background px-3 py-2 font-mono text-base outline-none focus-visible:ring-2 focus-visible:ring-fd-ring sm:text-[13px]"
      />
      <div role="status" className="text-sm">
        {result && (
          <div className="mt-4">
            {!found ? <p>{t.failed}</p> : found.rules.length ? <p className="font-medium">{t.found(found.rules.length)}</p> : !found.unknown.length && <p>{t.none}</p>}
            {!!found?.rules.length && (
              <ul className="mt-1">
                {found.rules.map((r) => (
                  <li key={r.id} className="grid gap-x-6 border-b py-2.5 last:border-b-0 sm:grid-cols-[13rem_1fr]">
                    <Link href={localize(locale, r.id === "XSD" ? "/rules#xml-schema" : `/rules/${r.id}`)} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4 wrap-anywhere">
                      {r.id}
                    </Link>
                    <span className="text-fd-muted-foreground">{r.title}</span>
                  </li>
                ))}
              </ul>
            )}
            {!!found?.unknown.length && (
              <p className="mt-2 text-fd-muted-foreground wrap-anywhere">
                {t.unknown} {found.unknown.join(", ")}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
