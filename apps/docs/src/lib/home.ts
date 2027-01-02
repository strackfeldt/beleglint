// What the home page says, as a page (site/home.tsx) and as Markdown.
import type { Samples } from "../../scripts/generate-samples"
import type { Stop } from "@/components/home/app-tour"
import samples from "@/generated/samples.json"
import { localize, type Locale, type Localized } from "./i18n"
import { businessRules, shortTitle } from "./rules"
import { appName, repoUrl } from "./shared"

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

export const snippets = { validate, create, createPdf, terminal }

/** Rules that often fail, with a worked example on their page. */
export const commonRules = ["BR-DE-15", "BR-CO-15", "BR-CO-16", "BR-CO-10", "BR-S-08", "BR-CL-23", "BR-DE-2", "BR-CO-14"]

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
  codeLinks: [["Quick start", "/docs"], ["Node.js", "/docs/node"], ["Create invoices", "/docs/create"], ["Create ZUGFeRD PDFs", "/docs/pdf"], ["Command line", "/docs/cli"], ["Cloudflare Workers", "/docs/cloudflare-workers"], ["API", "/docs/api"], ["MCP server", "/docs/mcp"], ["Server for other languages", "/docs/server"]] as ReadonlyArray<readonly [label: string, url: string]>,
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

export const homeText: Localized<typeof en> = {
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
    codeLinks: [["Schnellstart", "/docs"], ["Node.js", "/docs/node"], ["Rechnungen erstellen", "/docs/create"], ["ZUGFeRD-PDFs erstellen", "/docs/pdf"], ["Kommandozeile", "/docs/cli"], ["Cloudflare Workers", "/docs/cloudflare-workers"], ["API", "/docs/api"], ["MCP-Server", "/docs/mcp"], ["Server für andere Sprachen", "/docs/server"]],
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

const markdownText: Localized<{ viewer: string; checker: string; overview: string; openapi: string }> = {
  en: { checker: "Invoice checker", viewer: "Invoice viewer", overview: "All pages for agents", openapi: "OpenAPI description of the API" },
  de: { checker: "Rechnungen prüfen", viewer: "Rechnungen lesen", overview: "Alle Seiten für Agenten (englisch)", openapi: "OpenAPI-Beschreibung der API" },
}

export const homeMarkdown = (locale: Locale): string => {
  const t = homeText[locale]
  const m = markdownText[locale]
  /** Guides and rules have Markdown versions of their own, under the same address with .md. */
  const to = (label: string, path: string) => `[${label}](${localize(locale, path)}${/^\/(docs|rules)\b/.test(path) ? ".md" : ""})`
  const list = (items: ReadonlyArray<string>) => items.map((item) => `- ${item}`).join("\n")
  const code = (title: string, lang: string, text: string) => `### ${title}\n\n\`\`\`${lang}\n${text}\n\`\`\``
  const details = (items: (typeof t)["checked"]) => list(items.map(([name, detail, path]) => `**${path ? to(name, path) : name}:** ${detail}`))
  return [
    `# ${appName}: ${t.title}`,
    `> ${t.intro}`,
    list([`[${m.overview}](/llms.txt)`, `[${m.openapi}](/openapi.json)`, `[GitHub](${repoUrl})`]),
    `## ${t.mistakes}`,
    t.mistakesText,
    t.privacy,
    to(m.checker, "/checker"),
    `## ${t.viewer}`,
    t.viewerText,
    to(m.viewer, "/viewer"),
    `## ${t.desktop}`,
    t.desktopText,
    list(t.stops.map(({ title, text }) => `**${title}:** ${text}`)),
    to(t.desktopLink, "/desktop"),
    `## ${t.code}`,
    t.codeText,
    "```sh\nnpm install beleglint\n```",
    list(t.codeLinks.map(([label, path]) => to(label, path))),
    code(t.validate, "ts", validate),
    code(t.create, "ts", create),
    code(t.createPdf, "ts", createPdf),
    code(t.terminal, "text", terminal),
    `## ${t.trust}`,
    t.trustText,
    to(t.conformance, "/docs/conformance"),
    `### ${t.checkedTitle}`,
    details(t.checked),
    `### ${t.notCheckedTitle}`,
    details(t.notChecked),
    `## ${t.rules}`,
    t.rulesText(businessRules.length),
    list([...commonRules.map((id) => `${to(id, `/rules/${id}`)}: ${shortTitle(id, locale)}`), to(t.allRules, "/rules")]),
  ]
    .join("\n\n")
    .replaceAll("\u2060", "")
    .concat("\n")
}
