// The legal notice (Impressum) and the privacy policy. Drafts: have a professional check them.
//
// The privacy policy says what the site really does. Change it together with the code when the site stores
// something else in the browser, sends other requests, moves to another host or uses another service:
// - hosting: vercel.json. At most one day for the logs and twelve months for the statistics: those are the periods of Vercel's Pro
//   plan, and Hobby has shorter ones. They are longer with Observability Plus and Web
//   Analytics Plus: https://vercel.com/docs/logs/runtime, https://vercel.com/docs/analytics/limits-and-pricing
// - statistics: lib/events.ts for what is counted; site/statistics.tsx and lib/page-address.ts, which leave out the parameters of addresses; the
//   Referrer-Policy in next.config.mjs
// - search: app/api/search
// - storage: "theme" (next-themes in Fumadocs) and "package-manager" (lib/package-managers.ts)
// - checking, reading, converting and creating PDFs: components/checker, components/batch, components/viewer, components/correct; lib/hand-over.ts passes files between
//   the pages in memory
// - "Open in …": ViewOptionsPopover in site/docs.tsx
// - links from a result to the page of a rule: components/checker/report.tsx, apps/desktop/src/renderer/check-tab.tsx
// - servers the desktop app contacts: apps/desktop/scripts/check-requests.mjs lets a release fail if there is another one
// - version 0.1.0 of the desktop app: no longer in the code. Keep its paragraph as long as people may still use it.
// - update check of the desktop app: apps/desktop/src/main/updates.ts. The random number comes from
//   getOrCreateStagingUserId() in electron-updater; it is created, but not sent.
// - access for AI programs in the desktop app: apps/desktop/src/main/mcp-tools.ts, mcp-http.ts
// - API: apps/api, which stores and logs nothing itself (observability in wrangler.jsonc is off, and scripts/test.ts checks its answers).
//   Cloudflare shows the operator single requests with their IP addresses for up to 31 days on the Free and Pro plans:
//   https://developers.cloudflare.com/waf/analytics/security-analytics/#data-retention-and-query-window
// - e-mail: Cloudflare Email Routing forwards the address in lib/operator.ts
// - data the desktop app keeps: useStored() in apps/desktop/src/renderer, mcp.json and design.json in apps/desktop/src/main/index.ts
import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import type { ReactNode } from "react"
import { localize, type Locale, type Localized } from "@/lib/i18n"
import { pageMetadata } from "@/lib/page-metadata"
import { baseOptions } from "@/lib/layout.shared"
import { operator } from "@/lib/operator"
import { appName } from "@/lib/shared"
import { Footer } from "./footer"

type LegalPath = "/legal-notice" | "/privacy"

const meta: Record<LegalPath, Localized<{ title: string; description: string }>> = {
  "/legal-notice": {
    en: { title: "Legal notice", description: `Who runs the ${appName} website, and how to get in touch.` },
    de: { title: "Impressum", description: `Wer die Website ${appName} betreibt und wie du Kontakt aufnimmst.` },
  },
  "/privacy": {
    en: { title: "Privacy policy", description: `Which data the ${appName} website, desktop app and API process. The website and the app check invoices on your device and do not upload them.` },
    de: { title: "Datenschutzerklärung", description: `Welche Daten die Website, die Desktop-App und die API von ${appName} verarbeiten. Website und App prüfen Rechnungen auf deinem Gerät und laden sie nicht hoch.` },
  },
}

export const legalMetadata = (locale: Locale, path: LegalPath): Metadata => ({ ...meta[path][locale], ...pageMetadata(locale, path) })

function LegalPage({ locale, path, children }: { locale: Locale; path: LegalPath; children: ReactNode }) {
  return (
    <HomeLayout {...baseOptions(locale)} className="[--fd-layout-width:72rem]">
      <article className="prose mx-auto w-full max-w-3xl flex-1 px-4 pt-14 pb-20 wrap-anywhere md:pt-20">
        <h1>{meta[path][locale].title}</h1>
        {children}
      </article>
      <Footer locale={locale} />
    </HomeLayout>
  )
}

function Address({ locale }: { locale: Locale }) {
  const { name, address } = operator
  return (
    <p>
      {name}
      {address && (
        <>
          <br />
          {address.street}
          <br />
          {address.city}
          <br />
          {address.country[locale]}
        </>
      )}
    </p>
  )
}

const noticeText = {
  en: { law: "Information under § 5 of the German Digital Services Act (DDG)", responsible: "Responsible for this website", representedBy: "Represented by", contact: "Contact", email: "E-mail", phone: "Phone", contactForm: "Contact form", register: "Register entry", vatId: "VAT ID or business ID" },
  de: { law: "Angaben gemäß § 5 DDG", responsible: "Verantwortlich für diese Website", representedBy: "Vertreten durch", contact: "Kontakt", email: "E-Mail", phone: "Telefon", contactForm: "Kontaktformular", register: "Registereintrag", vatId: "Umsatzsteuer-ID oder Wirtschafts-ID" },
}

export function LegalNotice({ locale }: { locale: Locale }) {
  const t = noticeText[locale]
  const { representedBy, email, phone, contactForm, register, vatId } = operator
  return (
    <LegalPage locale={locale} path="/legal-notice">
      <p>{operator.address ? t.law : t.responsible}</p>
      <Address locale={locale} />
      {representedBy && (
        <p>
          {t.representedBy}: {representedBy}
        </p>
      )}
      <h2>{t.contact}</h2>
      <p>
        {t.email}: <a href={`mailto:${email}`}>{email}</a>
        {phone && (
          <>
            <br />
            {t.phone}: {phone}
          </>
        )}
        {contactForm && (
          <>
            <br />
            {t.contactForm}: <a href={contactForm}>{contactForm}</a>
          </>
        )}
      </p>
      {register && (
        <>
          <h2>{t.register}</h2>
          <p>{register}</p>
        </>
      )}
      {vatId && (
        <>
          <h2>{t.vatId}</h2>
          <p>{vatId}</p>
        </>
      )}
    </LegalPage>
  )
}

const vercel = "Vercel Inc., 440 N Barranca Avenue #4133, Covina, CA 91723, USA"
const vercelPrivacy = "https://vercel.com/legal/privacy-policy"
const analyticsPrivacy = "https://vercel.com/docs/analytics/privacy-policy"
const cloudflare = "Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, USA"
const cloudflarePrivacy = "https://www.cloudflare.com/privacypolicy/"
const githubPrivacy = "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement"

export function Privacy({ locale }: { locale: Locale }) {
  return (
    <LegalPage locale={locale} path="/privacy">
      {locale === "de" ? <PrivacyDe /> : <PrivacyEn />}
    </LegalPage>
  )
}

const mail = <a href={`mailto:${operator.email}`}>{operator.email}</a>

function PrivacyEn() {
  return (
    <>
      <p>
        <strong>Your invoices stay on your computer.</strong> This website checks them in your browser and does not upload them. It has no accounts and sets no cookies. What is processed when you visit it is described here.
      </p>
      <p>
        <strong>The API is different:</strong> it is for programs, and an invoice that a program sends to it is checked on a server. The website and the desktop app do not use it. See “The API”.
      </p>

      <h2>Who is responsible</h2>
      <Address locale="en" />
      <p>
        E-mail: {mail}. More details are in the <a href={localize("en", "/legal-notice")}>legal notice</a>.
      </p>

      <h2>Checking and reading invoices</h2>
      <p>
        When you check invoices, or open one in the viewer and convert it or create a PDF from it there, your browser does all of this in this tab. Neither the files nor their names, contents or results are sent to us or anyone else. They are not stored, and they are gone when you close or reload the page. What you save
        there, for example a CSV file, an attachment, a converted invoice or a PDF, comes from your browser and is saved only on your device.
      </p>
      <p>
        An invoice can contain links to other websites. The viewer does not load anything from them. Only if you open such a link does your browser connect to that website, which then receives your IP address, among other things. We have no influence on what it does with your data.
      </p>
      <p>
        For the check, which also runs when you open or convert an invoice in the viewer or create a PDF from it, your browser loads the rule files it needs from this website. These requests contain nothing from your invoice, but they show which set of rules is used, for example the one for XRechnung 3.0. If you follow the link from
        a result to the page of a rule, your browser requests that page like any other. Its address contains the ID of the rule, for example BR-DE-15.
      </p>

      <h2>Visiting the website</h2>
      <p>
        The website is hosted by {vercel}. When you open a page, your browser sends technical data to Vercel’s servers: your IP address, the time, the address of the page with its parameters, the browser and operating system, and often the website or page you came from. Without the IP address, the
        page could not be delivered. Vercel also processes this data to keep the service secure and to find faults.
      </p>
      <p>
        If you use the search, what you type is sent to our server at Vercel to find matching pages. It is part of the address of this request and can therefore appear in Vercel’s technical logs.
      </p>
      <p>
        We can look at the logs for one day at most. Vercel does not say when it deletes them after that. For the data that Vercel processes for its own purposes, it states no fixed period, only that it keeps data no longer than necessary.
      </p>
      <p>
        The legal basis is Art. 6(1)(f) GDPR. Our legitimate interest is a website that works and is secure. More in{" "}
        <a href={vercelPrivacy} rel="noreferrer">
          Vercel’s privacy notice
        </a>
        .
      </p>

      <h2>Visitor statistics</h2>
      <p>
        We use Vercel Web Analytics to see which pages are read and which tools are used. The statistics are pseudonymous: we see how often something happens, not who did it, but Vercel can recognize for up to 24 hours that several visits or actions belong together. Vercel Web Analytics records the time, the address of the page and the page you came from, the approximate location (country, region, city), the browser, the operating system and the type of device. It does not use cookies. To count visits, Vercel
        calculates a hash, a kind of checksum, from the request. According to Vercel, the statistics are not linked to a person or an IP address.
      </p>
      <p>
        An address can have parameters, the part after a question mark. Your browser removes them, from the address of the page and of the page you came from, before it sends anything to the statistics, because we do not need them.
      </p>
      <p>
        We also count some actions: checking, viewing, converting or correcting an invoice, preparing an email about a correction, and downloading the desktop app. With each, we record simple details such as one file or several, whether the check could be carried out, the format you converted to, the kind of correction or the operating system of the download.
      </p>
      <p>
        According to Vercel, a visitor’s session is discarded after 24 hours, so visits on different days are not linked. The recorded page views and actions are kept longer: we can look back twelve months at most, and Vercel says that
        it may store them for longer.
      </p>
      <p>
        The statistics contain no files, file names, contents or results from the invoices you check. There is one exception: you can only save a corrected invoice, or send it again by email, once it has passed the check, so counting this shows that the corrected version is valid. If you open the page of a rule from a result, it is recorded like any other page. The legal basis is Art. 6(1)(f) GDPR. Our legitimate interest is to find out which pages and tools are useful. You can object to this, see “Your rights”. More in{" "}
        <a href={analyticsPrivacy} rel="noreferrer">
          Vercel’s description of the statistics
        </a>
        .
      </p>

      <h2>Links to other services</h2>
      <p>
        The menu “Open” on the pages of the documentation has links to GitHub and to the AI services ChatGPT, Claude, Cursor and Scira AI. Nothing is sent to them until you choose one. Your browser then opens that service, and a link to an AI service also passes on a prepared question
        with the address of the page. From then on, the privacy policy of that service applies.
      </p>

      <h2>Transfer to the USA</h2>
      <p>
        Vercel is based in the USA and may process the data there. Vercel is certified under the EU-U.S. Data Privacy Framework, for which the European Commission has found the level of data protection to be adequate (Art. 45 GDPR). The same applies to Cloudflare, which runs the API and forwards our e-mail.
      </p>

      <h2>What is kept in your browser</h2>
      <p>This website sets no cookies. It remembers two settings in your browser’s storage, and they are not sent to us:</p>
      <ul>
        <li>
          <code>theme</code>: whether you chose the light or dark design. It stays until you delete the website data in your browser.
        </li>
        <li>
          <code>package-manager</code>: which package manager you chose for commands in the documentation. It is saved when you choose one, both for the current tab and until you delete the website data.
        </li>
      </ul>
      <p>They are needed for the settings you asked for (§ 25(2) no. 2 of the German TDDDG), so no consent is required.</p>

      <h2>The desktop app</h2>
      <p>
        The desktop app checks invoices on your computer and does not upload them. The app itself sends us no data. Its links, for example from a result to the page of a rule, open this website in your browser. What then applies is described under “Visiting the website” and “Visitor statistics”.
      </p>
      <p>
        <strong>Looking for updates:</strong> when it starts and then every six hours, the app asks GitHub (<code>api.github.com</code>) whether there is a new version. GitHub receives your IP address, the time and technical details such as the version of the software making the
        request, but nothing about your invoices.
      </p>
      <p>
        <strong>Downloading updates:</strong> if there is a new version, the app fetches its description and then the update itself from GitHub. On macOS, it does so only if the app can replace itself, and otherwise shows you a link to the download. The update software we use, electron-updater, also creates a random number in the file <code>.updaterId</code> in the app’s data folder. It does not contain anything about you and, in versions after 0.1.0, stays on your computer.
      </p>
      <p>
        The legal basis is Art. 6(1)(f) GDPR. Our legitimate interest is that the app stays up to date and secure. The recipient is GitHub, Inc., 88 Colin P. Kelly Jr. St., San Francisco, CA 94107, USA, which is certified under the EU-U.S. Data Privacy Framework. GitHub decides how long
        it keeps this data; we have no influence on it. More in{" "}
        <a href={githubPrivacy} rel="noreferrer">
          GitHub’s privacy statement
        </a>
        . When you download the app from this website or follow another link to GitHub, your browser also connects to GitHub.
      </p>
      <p>
        <strong>If you still use version 0.1.0</strong> on Windows or Linux, the app does two more things that later versions do not do. With the request for the description of an update, it sends GitHub the random number from <code>.updaterId</code>. The number stays the same, so GitHub could recognise requests
        from the same installation. And when it starts without a spelling dictionary for the language of your system, it downloads one from Google (<code>redirector.gvt1.com</code>). Google receives your IP address, the time, the language and technical details. Neither of them receives anything about your invoices.
      </p>
      <p>
        <strong>AI programs:</strong> you can let AI programs on your computer use the app (MCP server). This is off until you turn it on, works only from your own computer and needs a key that the app shows you. A connected program can have files checked and invoices and PDFs created. It
        receives the results, which can contain details from the invoice, and also the complete invoice if it creates one without saving it to a file. The program may pass this on, for example to the provider of its AI model. That is up to the program and its provider, not to us.
      </p>
      <p>
        <strong>On your computer</strong>, the app keeps your settings, the key for AI programs and the invoice you are writing, including your company and bank details if you entered them. It also keeps the design of your PDFs, for example your logo and footer text. This stays in the app’s data folder until you delete it, and the files you save stay where you put them. Deleting the
        website data in your browser does not change that.
      </p>

      <h2>The API</h2>
      <p>
        Programs can send invoices to <code>api.beleglint.com</code> to have them checked. Unlike on the website, the file then leaves your computer.
      </p>
      <p>
        <strong>The invoice:</strong> it is checked in the memory of a server, and the result is sent back. We do not store the file or the result, do not write them to a log and do not use them for anything else. An invoice can contain personal data, for example names, addresses and bank details, also of other people. Only send it if
        you are allowed to. We do not offer a data processing agreement (Art. 28 GDPR) for the API. If you need one, or if invoices must not leave your systems, use the website, the desktop app or a <a href={localize("en", "/docs/server")}>server of your own</a>, which all check without us.
      </p>
      <p>
        <strong>The request:</strong> the API runs on the servers of {cloudflare}, usually at a location near you, which can be outside the EU. Cloudflare receives your IP address, the time, the address with its parameters, the size of the request and technical details such as the name of the program. It uses the IP address to
        deliver the answer, to fend off attacks and to count the requests of the last minute for our limit. We can look at single requests with this data, but without the invoice, for 31 days at most. For data that Cloudflare processes for its own purposes, it states no fixed period, only that it keeps data as long as
        the purpose or the law requires.
      </p>
      <p>
        The legal basis is Art. 6(1)(f) GDPR. The legitimate interests are to do the check that was asked for, and an API that works and is protected from misuse. More in{" "}
        <a href={cloudflarePrivacy} rel="noreferrer">
          Cloudflare’s privacy policy
        </a>
        .
      </p>

      <h2>When you contact us</h2>
      <p>If you contact us, we use your contact details and your message to answer you, and delete both when they are no longer needed. E-mails to our address are forwarded to our mailbox by {cloudflare}, which is certified under the EU-U.S. Data Privacy Framework. The legal basis is Art. 6(1)(f) GDPR, or Art. 6(1)(b) GDPR if it is about a contract.</p>

      <h2>Your rights</h2>
      <p>If we process data about you, you have these rights under the GDPR:</p>
      <ul>
        <li>to know which data that is and to get a copy (Art. 15)</li>
        <li>to have wrong data corrected (Art. 16)</li>
        <li>to have data deleted if one of the reasons in Art. 17 applies, for example because it is no longer needed</li>
        <li>to have the processing restricted in the cases of Art. 18, for example while it is being clarified whether the data is correct</li>
        <li>to receive data that you gave us in a portable format (Art. 20), if it is processed automatically and on the basis of your consent or a contract</li>
      </ul>
      <p>For the technical data and the statistics, we usually cannot tell which entries are yours. You may then have to give us more information so that we can find them (Art. 11).</p>
      <p>
        <strong>
          You can object at any time, on grounds relating to your particular situation, to processing that is based on Art. 6(1)(f) GDPR (Art. 21).
        </strong>{" "}
        An e-mail to {mail} is enough.
      </p>
      <p>You can also complain to a data protection supervisory authority, for example where you live (Art. 77).</p>
      <p>You are not obliged to give us data. Without the technical data, however, the website cannot be displayed. There is no automated decision-making.</p>
    </>
  )
}

function PrivacyDe() {
  return (
    <>
      <p>
        <strong>Deine Rechnungen bleiben auf deinem Computer.</strong> Diese Website prüft sie in deinem Browser und lädt sie nicht hoch. Es gibt keine Benutzerkonten und keine Cookies. Was bei deinem Besuch verarbeitet wird, steht hier.
      </p>
      <p>
        <strong>Anders ist es bei der API:</strong> Sie ist für Programme gedacht, und eine Rechnung, die ein Programm an sie sendet, wird auf einem Server geprüft. Die Website und die Desktop-App benutzen sie nicht. Siehe „Die API“.
      </p>

      <h2>Wer verantwortlich ist</h2>
      <Address locale="de" />
      <p>
        E-Mail: {mail}. Weitere Angaben stehen im <a href={localize("de", "/legal-notice")}>Impressum</a>.
      </p>

      <h2>Rechnungen prüfen und lesen</h2>
      <p>
        Wenn du Rechnungen prüfst oder eine zum Lesen öffnest und dort umwandelst oder ein PDF daraus erstellst, macht dein Browser das alles in diesem Tab. Weder die Dateien noch ihre Namen, Inhalte oder Ergebnisse werden an uns oder andere gesendet. Sie werden nicht gespeichert und sind weg, sobald du die Seite schließt
        oder neu lädst. Was du dort sicherst, zum Beispiel eine CSV-Datei, einen Anhang, eine umgewandelte Rechnung oder ein PDF, kommt aus deinem Browser und wird nur auf deinem Gerät gespeichert.
      </p>
      <p>
        Eine Rechnung kann Links zu anderen Websites enthalten. Beim Anzeigen wird von dort nichts geladen. Erst wenn du einen solchen Link öffnest, verbindet sich dein Browser mit dieser Website, die dann unter anderem deine IP-Adresse erhält. Darauf, was sie mit deinen Daten macht, haben wir keinen Einfluss.
      </p>
      <p>
        Für die Prüfung, die auch beim Anzeigen und Umwandeln einer Rechnung und beim Erstellen eines PDFs läuft, lädt dein Browser die nötigen Regeldateien von dieser Website. Diese Anfragen enthalten nichts aus deiner Rechnung, zeigen aber, welcher Regelsatz verwendet wird, zum Beispiel der für XRechnung 3.0. Wenn du in einem Ergebnis dem Link zur
        Seite einer Regel folgst, ruft dein Browser diese Seite wie jede andere auf. Ihre Adresse enthält die Kennung der Regel, zum Beispiel BR-DE-15.
      </p>

      <h2>Besuch der Website</h2>
      <p>
        Die Website liegt bei {vercel}. Wenn du eine Seite öffnest, sendet dein Browser technische Daten an die Server von Vercel: deine IP-Adresse, den Zeitpunkt, die Adresse der Seite mit ihren Parametern, Browser und Betriebssystem und oft die Website oder Seite, von der du kommst. Ohne die
        IP-Adresse könnte die Seite nicht ausgeliefert werden. Vercel verarbeitet diese Daten auch, um den Dienst zu schützen und Störungen zu finden.
      </p>
      <p>
        Wenn du die Suche benutzt, wird deine Eingabe an unseren Server bei Vercel gesendet, um passende Seiten zu finden. Sie ist Teil der Adresse dieser Anfrage und kann deshalb in den technischen Protokollen von Vercel stehen.
      </p>
      <p>
        Wir können die Protokolle höchstens einen Tag lang einsehen. Wann Vercel sie danach löscht, gibt Vercel nicht an. Für Daten, die Vercel für eigene Zwecke verarbeitet, nennt Vercel keine feste Frist, sondern nur, dass sie nicht länger als nötig aufbewahrt werden.
      </p>
      <p>
        Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist eine Website, die funktioniert und sicher ist. Mehr dazu in den{" "}
        <a href={vercelPrivacy} rel="noreferrer">
          Datenschutzhinweisen von Vercel
        </a>{" "}
        (auf Englisch).
      </p>

      <h2>Besuchsstatistik</h2>
      <p>
        Mit Vercel Web Analytics sehen wir, welche Seiten gelesen und welche Werkzeuge benutzt werden. Die Statistik ist pseudonym: Wir sehen, wie oft etwas passiert, aber nicht, wer es war. Vercel kann jedoch bis zu 24 Stunden lang erkennen, dass mehrere Besuche oder Aktionen zusammengehören. Erfasst werden der Zeitpunkt, die Adresse der Seite und die Seite, von der du kommst, der ungefähre Standort (Land, Region, Stadt), Browser, Betriebssystem und Art des Geräts. Cookies werden dafür nicht verwendet. Um
        Besuche zu zählen, berechnet Vercel aus der Anfrage einen Hash, eine Art Prüfsumme. Nach Angaben von Vercel ist die Statistik mit keiner Person und keiner IP-Adresse verknüpft.
      </p>
      <p>
        Eine Adresse kann Parameter haben, das ist der Teil nach einem Fragezeichen. Dein Browser entfernt sie bei beiden Adressen, bevor er etwas an die Statistik sendet, denn wir brauchen sie nicht.
      </p>
      <p>
        Außerdem zählen wir einige Aktionen: wenn du eine Rechnung prüfst, ansiehst, umwandelst oder korrigierst, eine E-Mail zu einer Korrektur vorbereitest oder die Desktop-App herunterlädst. Dazu erfassen wir einfache Angaben, zum Beispiel ob es eine Datei war oder mehrere, ob die Prüfung durchgeführt werden konnte, das Zielformat, die Art der Korrektur oder das Betriebssystem des Downloads.
      </p>
      <p>
        Nach Angaben von Vercel wird die Sitzung eines Besuchers nach 24 Stunden verworfen, Besuche an verschiedenen Tagen werden also nicht verknüpft. Die erfassten Seitenaufrufe und Aktionen bleiben länger gespeichert: Wir können höchstens zwölf Monate zurückblicken, und Vercel behält sich
        eine längere Speicherung vor.
      </p>
      <p>
        Dateien, Dateinamen, Inhalte oder Ergebnisse der geprüften Rechnungen stehen nicht in der Statistik. Es gibt eine Ausnahme: Eine korrigierte Rechnung kannst du erst speichern oder per E-Mail erneut senden, wenn sie die Prüfung bestanden hat. Zählen wir das, zeigt es also, dass die korrigierte Fassung gültig ist. Öffnest du aus einem Ergebnis die Seite einer Regel, wird sie wie jede andere Seite erfasst. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist zu erfahren, welche Seiten und Werkzeuge nützlich sind. Du kannst dem widersprechen, siehe „Deine Rechte“. Mehr dazu in der{" "}
        <a href={analyticsPrivacy} rel="noreferrer">
          Beschreibung der Statistik von Vercel
        </a>{" "}
        (auf Englisch).
      </p>

      <h2>Links zu anderen Diensten</h2>
      <p>
        Das Menü „Öffnen“ auf den Seiten der Dokumentation enthält Links zu GitHub und zu den KI-Diensten ChatGPT, Claude, Cursor und Scira AI. Erst wenn du einen davon wählst, wird etwas dorthin gesendet: Dein Browser öffnet dann den Dienst, und ein Link zu einem KI-Dienst übergibt auch eine
        vorbereitete Frage mit der Adresse der Seite. Ab dann gilt die Datenschutzerklärung dieses Dienstes.
      </p>

      <h2>Übermittlung in die USA</h2>
      <p>
        Vercel hat seinen Sitz in den USA und kann die Daten dort verarbeiten. Vercel ist nach dem EU-U.S. Data Privacy Framework zertifiziert, für das die Europäische Kommission ein angemessenes Datenschutzniveau festgestellt hat (Art. 45 DSGVO). Dasselbe gilt für Cloudflare, wo die API läuft und unsere E-Mails weitergeleitet werden.
      </p>

      <h2>Was in deinem Browser gespeichert wird</h2>
      <p>Diese Website setzt keine Cookies. Sie merkt sich zwei Einstellungen im Speicher deines Browsers, die nicht an uns gesendet werden:</p>
      <ul>
        <li>
          <code>theme</code>: ob du die helle oder dunkle Darstellung gewählt hast. Der Eintrag bleibt, bis du die Websitedaten in deinem Browser löschst.
        </li>
        <li>
          <code>package-manager</code>: welchen Paketmanager du für Befehle in der Dokumentation gewählt hast. Gespeichert wird das erst, wenn du einen wählst, und zwar für den aktuellen Tab und dauerhaft, bis du die Websitedaten löschst.
        </li>
      </ul>
      <p>Das ist für die Einstellungen nötig, die du selbst gewählt hast (§ 25 Abs. 2 Nr. 2 TDDDG). Eine Einwilligung braucht es dafür nicht.</p>

      <h2>Die Desktop-App</h2>
      <p>
        Die Desktop-App prüft Rechnungen auf deinem Computer und lädt sie nicht hoch. Die App selbst sendet uns keine Daten. Ihre Links, zum Beispiel von einem Ergebnis zur Seite einer Regel, öffnen diese Website in deinem Browser. Dann gilt, was unter „Besuch der Website“ und „Besuchsstatistik“ steht.
      </p>
      <p>
        <strong>Suche nach Updates:</strong> Beim Start und danach alle sechs Stunden fragt die App bei GitHub (<code>api.github.com</code>) nach, ob es eine neue Version gibt. GitHub erhält dabei deine IP-Adresse, den Zeitpunkt und technische Angaben wie die Version der anfragenden Software,
        aber nichts über deine Rechnungen.
      </p>
      <p>
        <strong>Laden von Updates:</strong> Gibt es eine neue Version, holt die App zuerst deren Beschreibung und dann das Update selbst von GitHub. Unter macOS macht sie das nur, wenn sie sich selbst ersetzen kann, sonst zeigt sie dir einen Link zum Download. Die verwendete Update-Software electron-updater legt außerdem eine Zufallszahl in der Datei <code>.updaterId</code> im Datenordner der App ab. Sie enthält nichts über dich und bleibt in Versionen nach 0.1.0 auf deinem Computer.
      </p>
      <p>
        Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, dass die App aktuell und sicher bleibt. Empfänger ist GitHub, Inc., 88 Colin P. Kelly Jr. St., San Francisco, CA 94107, USA, zertifiziert nach dem EU-U.S. Data Privacy Framework. Wie lange GitHub
        diese Daten aufbewahrt, entscheidet GitHub; wir haben darauf keinen Einfluss. Mehr dazu in der{" "}
        <a href={githubPrivacy} rel="noreferrer">
          Datenschutzerklärung von GitHub
        </a>{" "}
        (auf Englisch). Auch wenn du die App über diese Website herunterlädst oder einem anderen Link zu GitHub folgst, verbindet sich dein Browser mit GitHub.
      </p>
      <p>
        <strong>Wenn du noch Version 0.1.0</strong> unter Windows oder Linux benutzt, macht die App zwei Dinge mehr als spätere Versionen. Mit der Anfrage nach der Beschreibung eines Updates sendet sie GitHub die Zufallszahl aus <code>.updaterId</code>. Die Zahl bleibt gleich, sodass GitHub Anfragen derselben
        Installation wiedererkennen könnte. Und fehlt beim Start ein Wörterbuch für die Sprache deines Systems, lädt sie es von Google (<code>redirector.gvt1.com</code>). Google erhält dabei deine IP-Adresse, den Zeitpunkt, die Sprache und technische Angaben. Über deine Rechnungen erfahren beide nichts.
      </p>
      <p>
        <strong>KI-Programme:</strong> Du kannst KI-Programmen auf deinem Computer erlauben, die App zu benutzen (MCP-Server). Das ist ausgeschaltet, bis du es einschaltest, funktioniert nur vom eigenen Computer aus und braucht einen Schlüssel, den dir die App zeigt. Ein verbundenes Programm
        kann Dateien prüfen und Rechnungen und PDFs erstellen lassen. Es erhält die Ergebnisse, die Angaben aus der Rechnung enthalten können, und auch die vollständige Rechnung, wenn es eine erstellt, ohne sie in einer Datei zu speichern. Das Programm kann all das weitergeben, zum Beispiel an den Anbieter
        seines KI-Modells. Darüber entscheiden das Programm und sein Anbieter, nicht wir.
      </p>
      <p>
        <strong>Auf deinem Computer</strong> speichert die App deine Einstellungen, den Schlüssel für KI-Programme und die Rechnung, die du gerade schreibst, samt deinen Firmen- und Bankdaten, wenn du sie eingetragen hast. Auch die Gestaltung deiner PDFs merkt sie sich, zum Beispiel dein Logo und den Fußtext. Das bleibt im Datenordner der App, bis du es löschst, und gespeicherte
        Dateien bleiben dort, wo du sie abgelegt hast. Wenn du die Websitedaten in deinem Browser löschst, ändert das daran nichts.
      </p>

      <h2>Die API</h2>
      <p>
        Programme können Rechnungen zum Prüfen an <code>api.beleglint.com</code> senden. Anders als auf der Website verlässt die Datei dabei deinen Computer.
      </p>
      <p>
        <strong>Die Rechnung:</strong> Sie wird im Arbeitsspeicher eines Servers geprüft, und das Ergebnis wird zurückgesendet. Wir speichern weder die Datei noch das Ergebnis, schreiben sie in kein Protokoll und verwenden sie für nichts anderes. Eine Rechnung kann personenbezogene Daten enthalten, zum Beispiel Namen, Adressen und Bankverbindungen, auch von
        anderen. Sende sie nur, wenn du das darfst. Einen Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO) bieten wir für die API nicht an. Wenn du einen brauchst oder Rechnungen deine Systeme nicht verlassen dürfen, nimm die Website, die Desktop-App oder einen <a href={localize("de", "/docs/server")}>eigenen Server</a>. Sie alle prüfen ohne uns.
      </p>
      <p>
        <strong>Die Anfrage:</strong> Die API läuft auf Servern von {cloudflare}, meist an einem Standort in deiner Nähe, der auch außerhalb der EU liegen kann. Cloudflare erhält deine IP-Adresse, den Zeitpunkt, die aufgerufene Adresse mit ihren Parametern, die Größe der Anfrage und technische Angaben wie den Namen des Programms. Die IP-Adresse wird gebraucht, um die
        Antwort zuzustellen, Angriffe abzuwehren und für unsere Obergrenze die Anfragen der letzten Minute zu zählen. Wir können einzelne Anfragen mit diesen Angaben, aber ohne die Rechnung, höchstens 31 Tage lang einsehen. Für Daten, die Cloudflare für eigene Zwecke verarbeitet, nennt Cloudflare keine feste Frist, sondern nur, dass sie so
        lange aufbewahrt werden, wie es der Zweck oder das Gesetz verlangt.
      </p>
      <p>
        Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Die berechtigten Interessen sind, die gewünschte Prüfung auszuführen, und eine API, die funktioniert und vor Missbrauch geschützt ist. Mehr dazu in der{" "}
        <a href={cloudflarePrivacy} rel="noreferrer">
          Datenschutzerklärung von Cloudflare
        </a>{" "}
        (auf Englisch).
      </p>

      <h2>Wenn du Kontakt aufnimmst</h2>
      <p>
        Wenn du Kontakt mit uns aufnimmst, verwenden wir deine Kontaktdaten und deine Nachricht, um zu antworten, und löschen beides, wenn wir es nicht mehr brauchen. E-Mails an unsere Adresse leitet {cloudflare}, an unser Postfach weiter. Cloudflare ist nach dem EU-U.S. Data Privacy Framework zertifiziert. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO oder, wenn es um einen Vertrag geht, Art. 6 Abs. 1 lit. b DSGVO.
      </p>

      <h2>Deine Rechte</h2>
      <p>Wenn wir Daten über dich verarbeiten, hast du nach der DSGVO diese Rechte:</p>
      <ul>
        <li>Auskunft darüber, welche Daten das sind, und eine Kopie davon (Art. 15)</li>
        <li>Berichtigung falscher Daten (Art. 16)</li>
        <li>Löschung, wenn einer der Gründe aus Art. 17 vorliegt, zum Beispiel weil die Daten nicht mehr gebraucht werden</li>
        <li>Einschränkung der Verarbeitung in den Fällen des Art. 18, zum Beispiel solange geklärt wird, ob die Daten stimmen</li>
        <li>Übertragung von Daten, die du uns gegeben hast, in einem gängigen Format (Art. 20), wenn sie automatisiert und aufgrund deiner Einwilligung oder eines Vertrags verarbeitet werden</li>
      </ul>
      <p>Bei den technischen Daten und der Statistik können wir meist nicht erkennen, welche Einträge zu dir gehören. Dann brauchen wir vielleicht weitere Angaben von dir, um sie zu finden (Art. 11).</p>
      <p>
        <strong>Einer Verarbeitung auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO kannst du jederzeit aus Gründen widersprechen, die sich aus deiner besonderen Situation ergeben (Art. 21).</strong> Eine E-Mail an {mail} genügt.
      </p>
      <p>Außerdem kannst du dich bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel an deinem Wohnort (Art. 77).</p>
      <p>Du bist nicht verpflichtet, uns Daten zu geben. Ohne die technischen Daten kann die Website aber nicht angezeigt werden. Eine automatisierte Entscheidungsfindung gibt es nicht.</p>
    </>
  )
}
