// The legal notice (Impressum) and the privacy policy. Drafts: have a professional check them.
//
// The privacy policy says what the site really does. Change it together with the code when the site stores
// something else in the browser, sends other requests, moves to another host or uses another service:
// - hosting and analytics: vercel.json, site/root.tsx
// - search: app/api/search
// - storage: "theme" (next-themes in Fumadocs) and "package-manager" (lib/package-managers.ts)
// - checking: components/checker, components/batch
// - update check of the desktop app: apps/desktop/src/main/updates.ts
import type { Metadata } from "next"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import type { ReactNode } from "react"
import { alternates, localize, type Locale, type Localized } from "@/lib/i18n"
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
    en: { title: "Privacy policy", description: `Which data the ${appName} website and desktop app process. Your invoices are not among them.` },
    de: { title: "Datenschutzerklärung", description: `Welche Daten die Website und die Desktop-App von ${appName} verarbeiten. Deine Rechnungen gehören nicht dazu.` },
  },
}

export const legalMetadata = (locale: Locale, path: LegalPath): Metadata => ({ ...meta[path][locale], alternates: alternates(locale, path) })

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
  return (
    <p>
      {operator.name}
      <br />
      {operator.street}
      <br />
      {operator.city}
      <br />
      {operator.country[locale]}
    </p>
  )
}

const noticeText = {
  en: { law: "Information under § 5 of the German Digital Services Act (DDG)", representedBy: "Represented by", contact: "Contact", email: "E-mail", phone: "Phone", register: "Register entry", vatId: "VAT ID or business ID" },
  de: { law: "Angaben gemäß § 5 DDG", representedBy: "Vertreten durch", contact: "Kontakt", email: "E-Mail", phone: "Telefon", register: "Registereintrag", vatId: "Umsatzsteuer-ID oder Wirtschafts-ID" },
}

export function LegalNotice({ locale }: { locale: Locale }) {
  const t = noticeText[locale]
  const { representedBy, email, phone, register, vatId } = operator
  return (
    <LegalPage locale={locale} path="/legal-notice">
      <p>{t.law}</p>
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

      <h2>Who is responsible</h2>
      <Address locale="en" />
      <p>
        E-mail: {mail}. More details are in the <a href={localize("en", "/legal-notice")}>legal notice</a>.
      </p>

      <h2>Checking invoices</h2>
      <p>
        When you check one or many invoices, your browser reads the files and checks them in this tab. Neither the files nor their names, contents or results are sent to us or anyone else. They are not stored, and they are gone when you close or reload the page. A CSV file is
        created in your browser and saved only on your device.
      </p>
      <p>
        For the check, your browser loads the rule files it needs from this website. These requests contain nothing from your invoice, but they show which set of rules is used, for example the one for XRechnung 3.0.
      </p>

      <h2>Visiting the website</h2>
      <p>
        The website is hosted by {vercel}. When you open a page, your browser sends technical data to Vercel’s servers: your IP address, the time, the address of the page, the browser and operating system, and usually the page you came from. Without the IP address, the
        page could not be delivered. Vercel also processes this data to keep the service secure and to find faults.
      </p>
      <p>
        If you use the search, what you type is sent to our server at Vercel to find matching pages. It can appear in Vercel’s technical logs. According to Vercel, they are kept for 30 days at most.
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
        We use Vercel Web Analytics to see which pages are read. It records the time, the page and the page you came from, the approximate location (country, region, city), the browser, the operating system and the type of device. It does not use cookies. To count visits, Vercel
        calculates a hash, a kind of checksum, from the request. According to Vercel, it is discarded after 24 hours, and the statistics are not linked to a person or an IP address.
      </p>
      <p>
        The statistics contain nothing about the invoices you check. The legal basis is Art. 6(1)(f) GDPR. Our legitimate interest is to find out which pages are useful. You can object to this, see “Your rights”. More in{" "}
        <a href={analyticsPrivacy} rel="noreferrer">
          Vercel’s description of the statistics
        </a>
        .
      </p>

      <h2>Transfer to the USA</h2>
      <p>
        Vercel is based in the USA and may process the data there. Vercel is certified under the EU-U.S. Data Privacy Framework, for which the European Commission has found the level of data protection to be adequate (Art. 45 GDPR).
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
        The desktop app checks invoices on your computer and does not upload them. When it starts and then every six hours, it asks GitHub (<code>api.github.com</code>) whether there is a new version. On Windows and Linux it also downloads new versions from GitHub. GitHub
        receives your IP address, the time and technical details such as the version of the software making the request, but nothing about your invoices. We receive nothing.
      </p>
      <p>
        The legal basis is Art. 6(1)(f) GDPR. Our legitimate interest is that the app stays up to date and secure. GitHub, Inc., 88 Colin P. Kelly Jr. St., San Francisco, CA 94107, USA, is certified under the EU-U.S. Data Privacy Framework. More in{" "}
        <a href={githubPrivacy} rel="noreferrer">
          GitHub’s privacy statement
        </a>
        . The same applies when you download the app from this website or follow another link to GitHub: your browser then connects to GitHub.
      </p>

      <h2>When you write to us</h2>
      <p>If you send us an e-mail, we use your address and your message to answer it, and delete both when they are no longer needed. The legal basis is Art. 6(1)(f) GDPR, or Art. 6(1)(b) GDPR if it is about a contract.</p>

      <h2>Your rights</h2>
      <p>You have the right to access your data (Art. 15 GDPR), to have it corrected (Art. 16) or deleted (Art. 17), to restrict its processing (Art. 18) and to receive it in a portable format (Art. 20).</p>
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

      <h2>Wer verantwortlich ist</h2>
      <Address locale="de" />
      <p>
        E-Mail: {mail}. Weitere Angaben stehen im <a href={localize("de", "/legal-notice")}>Impressum</a>.
      </p>

      <h2>Rechnungen prüfen</h2>
      <p>
        Wenn du eine oder viele Rechnungen prüfst, liest dein Browser die Dateien und prüft sie in diesem Tab. Weder die Dateien noch ihre Namen, Inhalte oder Ergebnisse werden an uns oder andere gesendet. Sie werden nicht gespeichert und sind weg, sobald du die Seite
        schließt oder neu lädst. Eine CSV-Datei entsteht in deinem Browser und wird nur auf deinem Gerät gespeichert.
      </p>
      <p>
        Für die Prüfung lädt dein Browser die nötigen Regeldateien von dieser Website. Diese Anfragen enthalten nichts aus deiner Rechnung, zeigen aber, welcher Regelsatz verwendet wird, zum Beispiel der für XRechnung 3.0.
      </p>

      <h2>Besuch der Website</h2>
      <p>
        Die Website liegt bei {vercel}. Wenn du eine Seite öffnest, sendet dein Browser technische Daten an die Server von Vercel: deine IP-Adresse, den Zeitpunkt, die Adresse der Seite, Browser und Betriebssystem und meist die Seite, von der du kommst. Ohne die
        IP-Adresse könnte die Seite nicht ausgeliefert werden. Vercel verarbeitet diese Daten auch, um den Dienst zu schützen und Störungen zu finden.
      </p>
      <p>
        Wenn du die Suche benutzt, wird deine Eingabe an unseren Server bei Vercel gesendet, um passende Seiten zu finden. Sie kann in den technischen Protokollen von Vercel stehen. Nach Angaben von Vercel werden sie höchstens 30 Tage aufbewahrt.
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
        Mit Vercel Web Analytics sehen wir, welche Seiten gelesen werden. Erfasst werden der Zeitpunkt, die Seite und die Seite, von der du kommst, der ungefähre Standort (Land, Region, Stadt), Browser, Betriebssystem und Art des Geräts. Cookies werden dafür nicht verwendet. Um
        Besuche zu zählen, berechnet Vercel aus der Anfrage einen Hash, eine Art Prüfsumme. Nach Angaben von Vercel wird er nach 24 Stunden verworfen, und die Statistik ist mit keiner Person und keiner IP-Adresse verknüpft.
      </p>
      <p>
        Über die geprüften Rechnungen steht nichts in der Statistik. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist zu erfahren, welche Seiten nützlich sind. Du kannst dem widersprechen, siehe „Deine Rechte“. Mehr dazu in der{" "}
        <a href={analyticsPrivacy} rel="noreferrer">
          Beschreibung der Statistik von Vercel
        </a>{" "}
        (auf Englisch).
      </p>

      <h2>Übermittlung in die USA</h2>
      <p>
        Vercel hat seinen Sitz in den USA und kann die Daten dort verarbeiten. Vercel ist nach dem EU-U.S. Data Privacy Framework zertifiziert, für das die Europäische Kommission ein angemessenes Datenschutzniveau festgestellt hat (Art. 45 DSGVO).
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
        Die Desktop-App prüft Rechnungen auf deinem Computer und lädt sie nicht hoch. Beim Start und danach alle sechs Stunden fragt sie bei GitHub (<code>api.github.com</code>) nach, ob es eine neue Version gibt. Unter Windows und Linux lädt sie neue Versionen auch von GitHub
        herunter. GitHub erhält dabei deine IP-Adresse, den Zeitpunkt und technische Angaben wie die Version der anfragenden Software, aber nichts über deine Rechnungen. Wir erhalten nichts.
      </p>
      <p>
        Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, dass die App aktuell und sicher bleibt. GitHub, Inc., 88 Colin P. Kelly Jr. St., San Francisco, CA 94107, USA, ist nach dem EU-U.S. Data Privacy Framework zertifiziert. Mehr dazu in der{" "}
        <a href={githubPrivacy} rel="noreferrer">
          Datenschutzerklärung von GitHub
        </a>{" "}
        (auf Englisch). Dasselbe gilt, wenn du die App über diese Website herunterlädst oder einem anderen Link zu GitHub folgst: Dann verbindet sich dein Browser mit GitHub.
      </p>

      <h2>Wenn du uns schreibst</h2>
      <p>
        Wenn du uns eine E-Mail schickst, verwenden wir deine Adresse und deine Nachricht, um zu antworten, und löschen beides, wenn wir es nicht mehr brauchen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO oder, wenn es um einen Vertrag geht, Art. 6 Abs. 1 lit. b DSGVO.
      </p>

      <h2>Deine Rechte</h2>
      <p>
        Du hast das Recht auf Auskunft über deine Daten (Art. 15 DSGVO), auf Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18) und Übertragung in einem gängigen Format (Art. 20).
      </p>
      <p>
        <strong>Einer Verarbeitung auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO kannst du jederzeit aus Gründen widersprechen, die sich aus deiner besonderen Situation ergeben (Art. 21).</strong> Eine E-Mail an {mail} genügt.
      </p>
      <p>Außerdem kannst du dich bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel an deinem Wohnort (Art. 77).</p>
      <p>Du bist nicht verpflichtet, uns Daten zu geben. Ohne die technischen Daten kann die Website aber nicht angezeigt werden. Eine automatisierte Entscheidungsfindung gibt es nicht.</p>
    </>
  )
}
