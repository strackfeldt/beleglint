import Link from "next/link"
import { Fragment, useEffect, useRef, useState } from "react"
import { link } from "@/components/home/styles"
import { localize, type Locale, type Localized } from "@/lib/i18n"

interface Term {
  readonly words: Localized<RegExp>
  readonly meaning: Localized
  readonly url?: string
}
const terms: ReadonlyArray<Term> = [
  {
    words: { en: /Leitweg-ID/, de: /Leitweg-ID/ },
    meaning: { en: "A number that German authorities use to route invoices to the right office. Your client gives it to you.", de: "Eine Nummer, mit der Behörden Rechnungen an die richtige Stelle leiten. Du bekommst sie vom Auftraggeber." },
    url: "/rules/BR-DE-15",
  },
  {
    words: { en: /type 384/, de: /Typ 384/ },
    meaning: { en: "The code for a corrected invoice in the file. A normal invoice has 380, a commercial credit note 381.", de: "Der Code für eine Rechnungskorrektur in der Datei. Eine normale Rechnung hat 380, eine kaufmännische Gutschrift 381." },
    url: "/rules/BR-DE-17",
  },
  {
    words: { en: /VAT ID/, de: /USt-IdNr\./ },
    meaning: { en: "The number that identifies a business for VAT. In Germany it is DE and 9 digits. The tax number from the tax office is something else.", de: "Die Umsatzsteuer-Identifikationsnummer. In Deutschland beginnt sie mit DE, danach kommen 9 Ziffern. Die Steuernummer vom Finanzamt ist etwas anderes." },
    url: "/rules/BR-CO-09",
  },
  {
    words: { en: /Skonto/, de: /Skonto/ },
    meaning: { en: "A discount for paying quickly, for example 2 % within 10 days.", de: "Ein Abzug für schnelles Bezahlen, zum Beispiel 2 % innerhalb von 10 Tagen." },
    url: "/rules/BR-DE-18",
  },
  {
    words: { en: /input VAT/, de: /Vorsteuer/ },
    meaning: { en: "The VAT that you paid yourself and get back from the tax office. You need a correct invoice for that.", de: "Die Umsatzsteuer, die du selbst bezahlt hast und dir vom Finanzamt zurückholst. Dafür brauchst du eine richtige Rechnung." },
  },
  {
    words: { en: /[Dd]ata that VAT law requires/, de: /Pflichtangabe/ },
    meaning: { en: "What the German VAT Act wants on every invoice, for example names, addresses, tax number, date, what was delivered, amounts and VAT rate.", de: "Was nach dem Umsatzsteuergesetz auf jeder Rechnung stehen muss, zum Beispiel Name, Anschrift, Steuernummer, Datum, Leistung, Beträge und Steuersatz." },
    url: "https://www.gesetze-im-internet.de/ustg_1980/__14.html",
  },
]

/** A word with a card that explains it: on hover, and with a click or the keyboard, which also works on phones. Narrow screens show it at the bottom, where it always fits. */
function Explained({ word, term, locale }: { word: string; term: Term; locale: Locale }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if ("key" in e ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", close)
    return () => {
      document.removeEventListener("pointerdown", close)
      document.removeEventListener("keydown", close)
    }
  }, [open])
  return (
    <span ref={box} className="group relative inline">
      <button type="button" aria-expanded={open} className="inline cursor-help text-start underline decoration-dotted underline-offset-4" onClick={() => setOpen(!open)}>
        {word}
      </button>
      <span className={`${open ? "block" : "hidden lg:[@media(hover:hover)]:group-hover:block"} absolute start-0 top-full z-10 w-72 rounded-lg max-lg:fixed max-lg:inset-x-4 max-lg:top-auto max-lg:bottom-4 max-lg:w-auto border bg-fd-popover p-3 text-sm font-normal text-fd-popover-foreground shadow-lg`}>
        {term.meaning[locale]}{" "}
        {term.url && (
          <Link href={term.url.startsWith("/") ? localize(locale, term.url) : term.url} target="_blank" className={link}>
            {{ en: "Read more", de: "Mehr dazu" }[locale]}
          </Link>
        )}
      </span>
    </span>
  )
}

/** A text in which the first use of each term can be looked up. */
export function WithTerms({ children, locale }: { children: string; locale: Locale }) {
  const found = terms
    .flatMap((term) => {
      const match = term.words[locale].exec(children)
      return match ? [{ term, word: match[0], at: match.index }] : []
    })
    .sort((a, b) => a.at - b.at)
  return found.length === 0 ? (
    children
  ) : (
    <>
      {children.slice(0, found[0]!.at)}
      {found.map(({ term, word, at }, i) => (
        <Fragment key={at}>
          <Explained word={word} term={term} locale={locale} />
          {children.slice(at + word.length, found[i + 1]?.at)}
        </Fragment>
      ))}
    </>
  )
}
