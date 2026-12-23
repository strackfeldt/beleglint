import Link from "next/link"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { Checker } from "@/components/checker/checker"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { repoUrl } from "@/lib/shared"

const validate = `import { validate } from "beleglint"

const report = await validate(xmlOrPdfBytes)

report.valid     // false
report.findings  // [{ ruleId: "BR-CO-16", … }]`

const create = `import { createInvoice } from "beleglint/create"

const { xml, totals } = await createInvoice(
  { number: "2026-0042", lines: [/* … */], /* … */ },
  { syntax: "ubl" },
)`

const en = {
  title: "Check your e-invoice against the official rules",
  intro: "For XRechnung, ZUGFeRD, Factur-X and other EN 16931 invoices. You see which rule failed and where.",
  library: "The checker runs on beleglint, a free TypeScript library. Use it to check and create invoices in your own software.",
  docs: "Read the docs",
  validate: "Check invoices in your code",
  validateText: "In Node, browsers and Cloudflare Workers, without Java.",
  quickStart: "Quick start",
  create: "Create XRechnung invoices",
  createText: "Totals are calculated, and the result is checked before you get it.",
  createLink: "Create an invoice",
  coverage: "What it checks, and what it does not",
  checkedTitle: "Checked",
  checked: ["XRechnung 3.0 in UBL and CII, including the extension", "EN 16931 invoices and credit notes", "ZUGFeRD and Factur-X PDFs with the EN 16931 or XRECHNUNG profile"],
  notCheckedTitle: "Not checked",
  notChecked: ["ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED", "Whether a PDF is valid PDF/A-3", "Whether the PDF shows the same amounts as its XML"],
  rules: "Look up a rule",
  trust: "Why trust the result",
  trustText:
    "beleglint does not rewrite the rules. It runs the published EN 16931 and XRechnung rule files, and every change is compared with the official KoSIT validator on more than 1,000 invoices before release.",
  conformance: "How the comparison works",
  independent: "beleglint is an independent project, not the official KoSIT validator and not affiliated with KoSIT, CEN or FeRD.",
  source: "Source on GitHub",
  licence: "MIT licence",
}

const text: Localized<typeof en> = {
  en,
  de: {
    // The word joiner keeps "E-Rechnung" on one line.
    title: "Prüfe deine E-\u2060Rechnung mit den offiziellen Regeln",
    intro: "Für XRechnung, ZUGFeRD, Factur-X und andere Rechnungen nach EN 16931. Du siehst, welche Regel verletzt ist und wo.",
    library: "Hinter der Prüfung steckt beleglint, eine kostenlose TypeScript-Bibliothek. Damit prüfst und erstellst du Rechnungen in deiner eigenen Software.",
    docs: "Zur Dokumentation",
    validate: "Rechnungen im Code prüfen",
    validateText: "In Node, im Browser und in Cloudflare Workers, ohne Java.",
    quickStart: "Schnellstart",
    create: "XRechnungen erstellen",
    createText: "Die Summen werden berechnet, und das Ergebnis wird geprüft, bevor du es bekommst.",
    createLink: "Rechnung erstellen",
    coverage: "Was geprüft wird und was nicht",
    checkedTitle: "Geprüft",
    checked: ["XRechnung 3.0 in UBL und CII, auch mit Extension", "Rechnungen und Gutschriften nach EN 16931", "ZUGFeRD- und Factur-X-PDFs mit dem Profil EN 16931 oder XRECHNUNG"],
    notCheckedTitle: "Nicht geprüft",
    notChecked: ["Die ZUGFeRD-Profile MINIMUM, BASIC WL, BASIC und EXTENDED", "Ob ein PDF gültiges PDF/A-3 ist", "Ob das PDF dieselben Beträge zeigt wie sein XML"],
    rules: "Regel nachschlagen",
    trust: "Warum du dem Ergebnis vertrauen kannst",
    trustText:
      "beleglint schreibt die Regeln nicht neu. Es führt die veröffentlichten Regeldateien zu EN 16931 und XRechnung aus, und jede Änderung wird vor der Veröffentlichung an mehr als 1.000 Rechnungen mit dem offiziellen KoSIT-Validator verglichen.",
    conformance: "So funktioniert der Vergleich",
    independent: "beleglint ist ein unabhängiges Projekt, nicht der offizielle KoSIT-Validator und nicht mit KoSIT, CEN oder FeRD verbunden.",
    source: "Quellcode auf GitHub",
    licence: "MIT-Lizenz",
  },
}

const link = "font-semibold text-fd-primary underline underline-offset-4"

export function Home({ locale }: { locale: Locale }) {
  const t = text[locale]
  return (
    <>
      <div className="bg-fd-secondary">
        <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-10 md:pt-16">
          <h1 className="max-w-3xl text-4xl font-semibold leading-[1.08] tracking-tight text-balance md:text-5xl">{t.title}</h1>
          <p className="mt-4 mb-8 max-w-2xl text-lg text-fd-muted-foreground">{t.intro}</p>
          <Checker locale={locale} />
          <div className="mt-8 flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
            <p className="max-w-xl text-lg">{t.library}</p>
            <Link href={localize(locale, "/docs")} className="rounded-md bg-fd-foreground px-6 py-3 text-lg font-semibold text-fd-background transition-opacity hover:opacity-85">
              {t.docs}
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 pt-16 pb-20">
        <div className="grid gap-x-12 gap-y-12 md:grid-cols-2">
          <section aria-labelledby="validate" className="min-w-0">
            <h2 id="validate" className="text-2xl font-semibold">
              {t.validate}
            </h2>
            <p className="mt-2">{t.validateText}</p>
            <ServerCodeBlock lang="ts" code={validate} />
            <Link href={localize(locale, "/docs")} className={link}>
              {t.quickStart}
            </Link>
          </section>
          <section aria-labelledby="create" className="min-w-0">
            <h2 id="create" className="text-2xl font-semibold">
              {t.create}
            </h2>
            <p className="mt-2">{t.createText}</p>
            <ServerCodeBlock lang="ts" code={create} />
            <Link href={localize(locale, "/docs/create")} className={link}>
              {t.createLink}
            </Link>
          </section>
        </div>

        <section aria-labelledby="coverage" className="mt-20">
          <h2 id="coverage" className="text-2xl font-semibold">
            {t.coverage}
          </h2>
          <div className="mt-5 grid gap-x-12 gap-y-8 md:grid-cols-2">
            {([[t.checkedTitle, t.checked], [t.notCheckedTitle, t.notChecked]] as const).map(([title, items]) => (
              <div key={title}>
                <h3 className="border-b border-fd-foreground pb-2 font-semibold">{title}</h3>
                <ul>
                  {items.map((item) => (
                    <li key={item} className="border-b py-2.5">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-5">
            <Link href={localize(locale, "/rules")} className={link}>
              {t.rules}
            </Link>
          </p>
        </section>

        <section aria-labelledby="trust" className="mt-20 max-w-2xl">
          <h2 id="trust" className="text-2xl font-semibold">
            {t.trust}
          </h2>
          <p className="mt-4">
            {t.trustText}{" "}
            <Link href={localize(locale, "/docs/conformance")} className={link}>
              {t.conformance}
            </Link>
          </p>
          <p className="mt-4 text-sm text-fd-muted-foreground">
            {t.independent}{" "}
            <a href={repoUrl} className="underline underline-offset-4">
              {t.source}
            </a>
            , {t.licence}.
          </p>
        </section>
      </div>
    </>
  )
}
