// An email that somebody reads, changes and sends with their own program.
import { useState, type ReactNode } from "react"
import { useTitles, type Titles } from "@/components/checker/report"
import { button } from "@/components/home/styles"
import { count } from "@/lib/events"
import type { Locale, Localized } from "@/lib/i18n"
import { noGuarantee } from "@/lib/no-guarantee"
import { mailLink, type Mail } from "./mail"

const en = {
  read: "Read it and change what you like. We do not send anything.",
  language: "Language of the email",
  to: "To",
  noAddress: "The invoice has no email address",
  subject: "Subject",
  body: "Text",
  open: "Open in email program",
  copy: "Copy the text",
  copied: "Copied",
  copyFailed: "The browser did not allow copying. Select the text and copy it yourself.",
  tooLong: "The text is too long to hand over to the email program. Copy it and paste it there.",
}
const text: Localized<typeof en> = {
  en,
  de: {
    read: "Lies sie durch und ändere, was du möchtest. Wir verschicken nichts.",
    language: "Sprache der E-Mail",
    to: "An",
    noAddress: "In der Rechnung steht keine E-Mail-Adresse",
    subject: "Betreff",
    body: "Text",
    open: "Im E-Mail-Programm öffnen",
    copy: "Text kopieren",
    copied: "Kopiert",
    copyFailed: "Der Browser hat das Kopieren nicht erlaubt. Markiere den Text und kopiere ihn selbst.",
    tooLong: "Der Text ist zu lang, um ihn an das E-Mail-Programm zu übergeben. Kopiere ihn und füg ihn dort ein.",
  },
}

export const field = "mt-1 block w-full rounded-lg border bg-fd-background px-3 py-2 text-[15px] font-normal outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"

/** `compose` writes the email in a language; `actions` go next to the buttons, `notes` below them. */
export function MailDraft({ path, title, intro, compose, actions, notes, primary = true, locale }: { path: "resend" | "request"; title: string; intro?: ReactNode; compose: (language: Locale, titles: Titles) => Mail; actions?: (language: Locale, titles: Titles) => ReactNode; notes: ReadonlyArray<string>; primary?: boolean; locale: Locale }) {
  const t = text[locale]
  const [language, setLanguage] = useState(locale)
  const titles = useTitles(language, {})
  /** What was changed by hand. Each language has a text of its own; the recipient stays the same. */
  const [changed, setChanged] = useState<Partial<Record<Locale, Partial<Mail>>>>({})
  const [to, setTo] = useState<string>()
  const [copied, setCopied] = useState<"yes" | "failed">()
  const mail: Mail = { ...compose(language, titles), ...changed[language], ...(to === undefined ? {} : { to }) }
  const { href, hasBody } = mailLink(mail)
  const change = (part: Partial<Mail>) => (setChanged({ ...changed, [language]: { ...changed[language], ...part } }), setCopied(undefined))

  return (
    <section aria-labelledby="mail" className="mt-12">
      <h2 id="mail" className="text-2xl font-semibold tracking-[-0.02em]">
        {title}
      </h2>
      {intro}
      <p className="mt-3 max-w-2xl text-fd-muted-foreground">{t.read}</p>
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
        <a href={href} className={primary ? button.primary : button.secondary} onClick={() => count("Correction email", { path, action: "open" })}>
          {t.open}
        </a>
        <button
          type="button"
          className={button.secondary}
          onClick={() =>
            void navigator.clipboard.writeText(mail.body).then(
              () => (setCopied("yes"), count("Correction email", { path, action: "copy" })),
              () => setCopied("failed"),
            )
          }
        >
          {copied === "yes" ? t.copied : t.copy}
        </button>
        {actions?.(language, titles)}
      </div>
      <p role="status" className="mt-3 text-sm empty:hidden">
        {copied === "failed" ? t.copyFailed : ""}
      </p>
      <ul className="mt-4 max-w-2xl list-disc space-y-1 ps-5 text-sm text-fd-muted-foreground">
        {!hasBody && <li className="text-fd-foreground">{t.tooLong}</li>}
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      <p className="mt-6 max-w-2xl text-xs text-fd-muted-foreground">{noGuarantee[locale]}</p>
    </section>
  )
}
