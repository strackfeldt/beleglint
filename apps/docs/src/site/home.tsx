import Link from "next/link"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import type { ReactNode } from "react"
import type { Samples } from "../../scripts/generate-samples"
import { AppTour, type Stop } from "@/components/home/app-tour"
import { CheckButton } from "@/components/home/check-button"
import { Downloads } from "@/components/home/downloads"
import { OpenInViewer } from "@/components/home/open-in-viewer"
import { button, link } from "@/components/home/styles"
import { XmlToPaper } from "@/components/home/xml-to-paper"
import { Install } from "@/components/install"
import samples from "@/generated/samples.json"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { businessRules, shortTitle } from "@/lib/rules"
import { SampleChecker } from "./checker"
import { Footer } from "./footer"

const validate = `import { readFile } from "node:fs/promises"
import { validate } from "beleglint"

const report = await validate(await readFile("invoice.xml"))

report.valid     // false
report.findings  // [{ ruleId: "BR-CO-16", … }]`

const create = `import { createInvoice } from "beleglint/create"

const { xml, totals } = await createInvoice(
  { number: "2026-0042", lines: [/* … */], /* … */ },
  { syntax: "cii" }, // or "ubl"
)`

const createPdf = `import { createInvoicePdf, embedInvoice } from "beleglint/pdf"

// Put the XML (CII) into your own PDF …
const { pdf } = await embedInvoice(yourPdf, xml)

// … or have the pages drawn
const { pdf: drawn } = await createInvoicePdf(xml, { language: "de" })`

const { cli } = samples as unknown as Samples
/** The first finding is enough to show what the command prints. */
const terminal = `$ npx beleglint broken.xml\n${cli.split("\n\n").slice(0, 2).join("\n\n")}`

/** Rules that often fail, with a worked example on their page. */
const commonRules = ["BR-DE-15", "BR-CO-15", "BR-CO-16", "BR-CO-10", "BR-S-08", "BR-CL-23", "BR-DE-2", "BR-CO-14"]

const en = {
  title: "Check, read and create e-invoices",
  intro: "For XRechnung, ZUGFeRD and Factur-X. In your browser, on your computer or in your own software. Free and open source.",
  check: "Check your invoice",
  getApp: "Get the desktop app",
  mistakes: "Find the mistakes",
  mistakesText: "beleglint checks an invoice against the official rules, and shows what is wrong and where.",
  privacy: "XML or PDF, one file, many or a whole folder. Everything is checked in this browser tab and never uploaded, even if your browser calls opening a folder “uploading”.",
  viewer: "Read an e-invoice",
  viewerText: "An XRechnung is XML, made for software. The viewer turns it into a page you can read and print: who bills what, and how to pay it. It opens ZUGFeRD PDFs, too, and uploads nothing.",
  open: "Open an invoice",
  viewerLink: "To the viewer",
  viewerPicture: "The sample invoice as XML, and as the viewer shows it: invoice 2026-0042 from Musterbüro GmbH, 1,297.00 euros due by 31 December 2026",
  desktop: "Create an e-invoice",
  desktopText: "Fill in a form in the desktop app and save an XRechnung, or a ZUGFeRD PDF with your logo. The app also checks invoices, and works offline and with your AI assistant.",
  desktopLink: "More about the app",
  tour: "Parts of the desktop app",
  stops: [
    { id: "create", title: "Create an XRechnung", text: "Fill in a form. It only saves once the invoice passes the rules, as XML or as a ZUGFeRD PDF.", alt: "The Create tab with a form laid out like an invoice" },
    { id: "check", title: "Check without a browser", text: "The same check as here. The rules come with the app, so it works offline.", alt: "The Check tab with a list of invoices and the findings of the selected one" },
    { id: "assistants", title: "Work with an assistant", text: "A local MCP server lets Claude and others check invoices and prepare drafts.", alt: "The Assistants tab with the local MCP server switched on" },
  ] satisfies ReadonlyArray<Stop>,
  code: "In your software",
  codeText: "A TypeScript library for Node, browsers and Cloudflare Workers. No Java, no server to run. For PHP, Python and other languages, there is a server that you run yourself. It checks, reads and creates invoices over HTTP, also as ZUGFeRD PDFs.",
  codeLinks: [["Quick start", "/docs"], ["Node.js", "/docs/node"], ["Create invoices", "/docs/create"], ["Create ZUGFeRD PDFs", "/docs/pdf"], ["Command line", "/docs/cli"], ["Cloudflare Workers", "/docs/cloudflare-workers"], ["Server for other languages", "/docs/server"]] as ReadonlyArray<readonly [label: string, url: string]>,
  validate: "Check an invoice",
  create: "Create an XRechnung, with totals calculated",
  createPdf: "Make it a ZUGFeRD PDF",
  terminal: "Check files from the command line",
  trust: "Tested against the official validator",
  trustText: "beleglint does not rewrite the rules. It runs the published rule files for EN 16931, XRechnung and ZUGFeRD. Every change to the validation is compared with the official KoSIT validator on more than 5,000 invoices, and a single difference stops it. KoSIT does not cover the ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED. For them, the rules that ZUGFeRD’s publishers deliver ready to run are the benchmark. Nor does it cover Peppol: there, OpenPeppol’s own tests are.",
  conformance: "How the comparison works",
  conformanceAnchor: "compared-on-every-change",
  checkedTitle: "Checked",
  checked: [
    ["XRechnung 3.0", "UBL and CII, including the extension"],
    ["EN 16931", "Invoices and credit notes"],
    ["ZUGFeRD and Factur-X", "PDF and XML, in every profile from MINIMUM to EXTENDED"],
    ["Peppol BIS Billing 3", "UBL, on the command line, in code and with the server: one command downloads the rules of OpenPeppol. Not on this website or in the desktop app.", "/docs/peppol"],
  ] as ReadonlyArray<readonly [name: string, detail: string, url?: string]>,
  notCheckedTitle: "Not checked",
  notChecked: [
    ["PDF/A-3", "Whether a PDF you check follows the standard"],
    ["The visible PDF", "Whether its amounts match the XML"],
    ["Other Peppol documents", "Peppol invoices in CII, self-billing and PINT"],
  ] as ReadonlyArray<readonly [name: string, detail: string, url?: string]>,
  rules: "Every rule has a page",
  rulesText: (n: number) => `What the rule means, where it looks in the XML, and for common mistakes how to fix them. ${n} business rules in all.`,
  allRules: "All rules",
  closing: "Start with your next invoice",
  docs: "Read the docs",
}

const text: Localized<typeof en> = {
  en,
  de: {
    // The word joiner keeps "E-Rechnung" on one line.
    title: "E-\u2060Rechnungen prüfen, lesen und erstellen",
    intro: "Für XRechnung, ZUGFeRD und Factur-X. Im Browser, auf deinem Computer oder in deiner eigenen Software. Kostenlos und quelloffen.",
    check: "Rechnung prüfen",
    getApp: "Desktop-App holen",
    mistakes: "Finde die Fehler",
    mistakesText: "beleglint prüft eine Rechnung mit den offiziellen Regeln und zeigt dir, was falsch ist und wo.",
    privacy: "XML oder PDF, eine Datei, viele oder ein ganzer Ordner. Alles wird in diesem Browser-Tab geprüft und nie hochgeladen, auch wenn dein Browser beim Öffnen eines Ordners von „Hochladen“ spricht.",
    viewer: "E-\u2060Rechnung lesen",
    viewerText: "Eine XRechnung ist XML und für Software gemacht. Der Viewer macht daraus eine Seite, die du lesen und drucken kannst: wer was berechnet und wie du bezahlst. Er öffnet auch ZUGFeRD-PDFs und lädt nichts hoch.",
    open: "Rechnung öffnen",
    viewerLink: "Zum Viewer",
    viewerPicture: "Die Beispielrechnung als XML und so, wie der Viewer sie zeigt: Rechnung 2026-0042 von Musterbüro GmbH, 1.297,00 Euro fällig bis 31. Dezember 2026",
    desktop: "E-\u2060Rechnung erstellen",
    desktopText: "Füll in der Desktop-App ein Formular aus und speichere eine XRechnung oder ein ZUGFeRD-PDF mit deinem Logo. Die App prüft auch Rechnungen, funktioniert offline und arbeitet mit deinem KI-Assistenten zusammen.",
    desktopLink: "Mehr über die App",
    tour: "Bereiche der Desktop-App",
    stops: [
      { id: "create", title: "XRechnung erstellen", text: "Füll ein Formular aus. Gespeichert wird erst, wenn die Rechnung die Regeln erfüllt, als XML oder als ZUGFeRD-PDF.", alt: "Der Tab „Erstellen“ mit einem Formular, das wie eine Rechnung aufgebaut ist" },
      { id: "check", title: "Ohne Browser prüfen", text: "Dieselbe Prüfung wie hier. Die Regeln sind in der App enthalten, sie funktioniert also offline.", alt: "Der Tab „Prüfen“ mit einer Liste von Rechnungen und den Fehlern der ausgewählten" },
      { id: "assistants", title: "Mit Assistenten arbeiten", text: "Über einen lokalen MCP-Server prüfen Claude und andere Rechnungen und bereiten Entwürfe vor.", alt: "Der Tab „Assistenten“ mit eingeschaltetem lokalem MCP-Server" },
    ],
    code: "In deiner Software",
    codeText: "Eine TypeScript-Bibliothek für Node, Browser und Cloudflare Workers. Ohne Java und ohne eigenen Server. Für PHP, Python und andere Sprachen gibt es einen Server, den du selbst betreibst. Er prüft, liest und erstellt Rechnungen über HTTP, auch als ZUGFeRD-PDF.",
    codeLinks: [["Schnellstart", "/docs"], ["Node.js", "/docs/node"], ["Rechnungen erstellen", "/docs/create"], ["ZUGFeRD-PDFs erstellen", "/docs/pdf"], ["Kommandozeile", "/docs/cli"], ["Cloudflare Workers", "/docs/cloudflare-workers"], ["Server für andere Sprachen", "/docs/server"]],
    validate: "Eine Rechnung prüfen",
    create: "Eine XRechnung erstellen, Summen inklusive",
    createPdf: "Daraus ein ZUGFeRD-PDF machen",
    terminal: "Dateien auf der Kommandozeile prüfen",
    trust: "Mit dem offiziellen Validator abgeglichen",
    trustText:
      "beleglint schreibt die Regeln nicht neu. Es führt die veröffentlichten Regeldateien zu EN 16931, XRechnung und ZUGFeRD aus. Jede Änderung an der Prüfung wird an mehr als 5.000 Rechnungen mit dem offiziellen KoSIT-Validator verglichen, und schon eine einzige Abweichung hält sie auf. Die ZUGFeRD-Profile MINIMUM, BASIC WL, BASIC und EXTENDED deckt KoSIT nicht ab. Dort sind die fertig ausführbaren Regeln der ZUGFeRD-Herausgeber der Maßstab. Auch Peppol deckt KoSIT nicht ab, dort sind es die Tests von OpenPeppol.",
    conformance: "So funktioniert der Vergleich",
    conformanceAnchor: "bei-jeder-änderung-verglichen",
    checkedTitle: "Geprüft",
    checked: [
      ["XRechnung 3.0", "UBL und CII, auch mit Extension"],
      ["EN 16931", "Rechnungen und Gutschriften"],
      ["ZUGFeRD und Factur-X", "PDF und XML, in allen Profilen von MINIMUM bis EXTENDED"],
      ["Peppol BIS Billing 3", "UBL, auf der Kommandozeile, im Code und mit dem Server: Ein Befehl lädt die Regeln von OpenPeppol. Nicht auf dieser Website und nicht in der Desktop-App.", "/docs/peppol"],
    ],
    notCheckedTitle: "Nicht geprüft",
    notChecked: [
      ["PDF/A-3", "Ob ein PDF, das du prüfst, den Standard einhält"],
      ["Das sichtbare PDF", "Ob es dieselben Beträge zeigt wie das XML"],
      ["Andere Peppol-Dokumente", "Peppol-Rechnungen in CII, Self-Billing und PINT"],
    ],
    rules: "Jede Regel hat eine Seite",
    rulesText: (n) => `Was die Regel bedeutet, wo sie im XML nachsieht und wie du häufige Fehler behebst. Insgesamt ${n} Geschäftsregeln.`,
    allRules: "Alle Regeln",
    closing: "Fang mit der nächsten Rechnung an",
    docs: "Zur Dokumentation",
  },
}

const heading = "text-3xl font-semibold tracking-[-0.025em] text-balance md:text-[40px] md:leading-[1.1]"
const lead = "text-lg text-pretty text-fd-muted-foreground"

function Section({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-14 border-t">
      <div className="mx-auto w-full max-w-6xl px-4 py-20 md:py-28">{children}</div>
    </section>
  )
}

export function Home({ locale }: { locale: Locale }) {
  const t = text[locale]
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-14 pb-20 md:pt-20 md:pb-28">
        <h1 className="max-w-4xl text-[44px] leading-[1.02] font-semibold tracking-[-0.04em] text-balance md:text-[64px]">{t.title}</h1>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
          <p className={`max-w-xl ${lead}`}>{t.intro}</p>
          <div className="flex flex-wrap gap-2">
            <CheckButton>{t.check}</CheckButton>
            <Link href={localize(locale, "/desktop")} className={button.secondary}>
              {t.getApp}
            </Link>
          </div>
        </div>
        <section aria-labelledby="mistakes-title" className="mt-12 md:mt-16">
          <h2 id="mistakes-title" className="text-2xl font-semibold tracking-[-0.02em]">
            {t.mistakes}
          </h2>
          <p className="mt-1.5 text-fd-muted-foreground">{t.mistakesText}</p>
          <div className="mt-5 max-sm:-mx-2">
            <SampleChecker locale={locale} />
          </div>
          <p className="mx-auto mt-4 max-w-3xl text-center text-sm text-balance text-fd-muted-foreground">{t.privacy}</p>
        </section>
      </div>

      <Section id="viewer">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="viewer-title" className={heading}>
            {t.viewer}
          </h2>
          <div>
            <p className={`mb-6 ${lead}`}>{t.viewerText}</p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <OpenInViewer locale={locale} label={t.open} />
              <Link href={localize(locale, "/viewer")} className={link}>
                {t.viewerLink}
              </Link>
            </div>
          </div>
        </div>
        <div className="mt-14">
          <XmlToPaper locale={locale} label={t.viewerPicture} />
        </div>
      </Section>

      <Section id="desktop">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="desktop-title" className={heading}>
            {t.desktop}
          </h2>
          <div>
            <p className={`mb-6 ${lead}`}>{t.desktopText}</p>
            <Downloads locale={locale} />
            <p className="mt-4">
              <Link href={localize(locale, "/desktop")} className={link}>
                {t.desktopLink}
              </Link>
            </p>
          </div>
        </div>
        <div className="mt-14">
          <AppTour locale={locale} label={t.tour} stops={t.stops} />
        </div>
      </Section>

      <Section id="code">
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[2fr_3fr]">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <h2 id="code-title" className={heading}>
              {t.code}
            </h2>
            <p className={`mt-4 ${lead}`}>{t.codeText}</p>
            <Install name="beleglint" />
            <ul className="mt-6 flex flex-col gap-2">
              {t.codeLinks.map(([label, url]) => (
                <li key={url}>
                  <Link href={localize(locale, url)} className={link}>
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex min-w-0 flex-col gap-8">
            {(
              [
                [t.validate, "ts", validate],
                [t.create, "ts", create],
                [t.createPdf, "ts", createPdf],
                [t.terminal, "text", terminal],
              ] as const
            ).map(([title, lang, code]) => (
              <div key={title} className={lang === "text" ? "wrap-code" : undefined}>
                <h3 className="font-medium">{title}</h3>
                <ServerCodeBlock lang={lang} code={code} />
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section id="trust">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="trust-title" className={heading}>
            {t.trust}
          </h2>
          <div>
            <p className={lead}>{t.trustText}</p>
            <p className="mt-4">
              <Link href={`${localize(locale, "/docs/conformance")}#${t.conformanceAnchor}`} className={link}>
                {t.conformance}
              </Link>
            </p>
          </div>
        </div>
        <div className="mt-14 grid gap-x-12 gap-y-10 md:grid-cols-2">
          {(
            [
              [t.checkedTitle, t.checked, true],
              [t.notCheckedTitle, t.notChecked, false],
            ] as const
          ).map(([title, items, yes]) => (
            <div key={title}>
              <h3 className="pb-3 font-medium">{title}</h3>
              <ul>
                {items.map(([name, detail, url]) => (
                  <li key={name} className="flex gap-3 border-t py-3 text-[15px]">
                    <svg aria-hidden="true" viewBox="0 0 16 16" className={`mt-1 size-4 shrink-0 ${yes ? "text-fd-primary" : "text-fd-muted-foreground"}`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <path d={yes ? "m3 8.5 3.2 3.2L13 4.8" : "M4 8h8"} />
                    </svg>
                    <div>
                      <p>
                        {url ? (
                          <Link href={localize(locale, url)} className={link}>
                            {name}
                          </Link>
                        ) : (
                          name
                        )}
                      </p>
                      <p className="text-sm text-fd-muted-foreground">{detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Section>

      <Section id="rules">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id="rules-title" className={heading}>
            {t.rules}
          </h2>
          <div>
            <p className={lead}>{t.rulesText(businessRules.length)}</p>
            <p className="mt-4">
              <Link href={localize(locale, "/rules")} className={link}>
                {t.allRules}
              </Link>
            </p>
          </div>
        </div>
        <ul className="mt-14 grid gap-x-12 md:grid-cols-2">
          {commonRules.map((id) => (
            <li key={id} className="border-t">
              <Link href={localize(locale, `/rules/${id}`)} prefetch={false} className="grid gap-x-4 py-3 text-[15px] sm:grid-cols-[6rem_1fr] transition-colors hover:bg-fd-muted">
                <span className="text-fd-muted-foreground">{id}</span>
                <span className="first-letter:uppercase">{shortTitle(id, locale)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <section aria-labelledby="closing-title" className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-12 gap-y-8 px-4 py-20 md:py-28">
          <h2 id="closing-title" className={`max-w-xl ${heading}`}>
            {t.closing}
          </h2>
          <div className="flex flex-wrap gap-2">
            <CheckButton>{t.check}</CheckButton>
            <Link href={localize(locale, "/docs")} className={button.secondary}>
              {t.docs}
            </Link>
          </div>
        </div>
      </section>
      <Footer locale={locale} />
    </>
  )
}
