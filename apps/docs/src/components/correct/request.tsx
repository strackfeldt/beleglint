"use client"

// For the recipient of an invoice with mistakes: checks the file and writes the email that asks the sender for a
// correction. It never changes the invoice, because only its issuer may do that.
import { verdictOf } from "@/components/checker/report"
import { button } from "@/components/home/styles"
import { safeFileName, save } from "@/components/viewer/untrusted"
import type { Locale, Localized } from "@/lib/i18n"
import { correctionMail, reportText } from "./mail"
import { MailDraft } from "./mail-draft"
import { OpenInvoice, type Given } from "./open-invoice"

const en = {
  empty: "Open the invoice you received",
  emptyText: "XRechnung, ZUGFeRD or Factur-X, as XML or PDF. You can also drop the file here.",
  fine: "The check found no errors",
  fineText: "Prices, quantities and tax rates can still be wrong; no check finds that. Then describe the mistake in the email.",
  mail: "Your email to the sender",
  report: "Download the report",
  attach: "Attach the report and the invoice yourself. A website cannot do that.",
  attachInvoiceOnly: "Attach the invoice yourself. A website cannot do that.",
  keep: "Keep the invoice and the report, even after the correction has arrived.",
  keepInvoiceOnly: "Keep the invoice, even after the correction has arrived.",
  reportName: "check-report",
}
const text: Localized<typeof en> = {
  en,
  de: {
    empty: "Öffne die Rechnung, die du bekommen hast",
    emptyText: "XRechnung, ZUGFeRD oder Factur-X, als XML oder PDF. Du kannst die Datei auch hierher ziehen.",
    fine: "Die Prüfung hat keine Fehler gefunden",
    fineText: "Preise, Mengen und Steuersätze können trotzdem falsch sein; das findet keine Prüfung. Beschreib den Fehler dann in der E-Mail.",
    mail: "Deine E-Mail an den Absender",
    report: "Prüfbericht herunterladen",
    attach: "Häng den Prüfbericht und die Rechnung selbst an. Eine Website kann das nicht.",
    attachInvoiceOnly: "Häng die Rechnung selbst an. Eine Website kann das nicht.",
    keep: "Bewahre die Rechnung und den Prüfbericht auf, auch wenn die Korrektur da ist.",
    keepInvoiceOnly: "Bewahre die Rechnung auf, auch wenn die Korrektur da ist.",
    reportName: "pruefbericht",
  },
}

export function RequestCorrection({ given, locale }: { given?: Given | undefined; locale: Locale }) {
  const t = text[locale]
  const today = new Date().toLocaleDateString("sv-SE") // YYYY-MM-DD, in local time
  return (
    <OpenInvoice given={given} title={t.empty} hint={t.emptyText} accept=".xml,.pdf,application/xml,text/xml,application/pdf" locale={locale}>
      {({ name, read, report }, key) => {
        const hasReport = report.findings.length > 0
        return (
          <MailDraft
            key={key}
            path="request"
            title={t.mail}
            intro={
              verdictOf(report) === "valid" && (
                <p className="mt-3 max-w-2xl">
                  <strong>{t.fine}.</strong> {t.fineText}
                </p>
              )
            }
            compose={(language, titles) => correctionMail(read, report, titles, language)}
            actions={(language, titles) =>
              hasReport && (
                <button type="button" className={button.secondary} onClick={() => save(`${t.reportName}-${safeFileName(name, "application/xml").replace(/\.xml$/, "")}.txt`, new TextEncoder().encode(reportText(name, read, report, titles, language, today)))}>
                  {t.report}
                </button>
              )
            }
            notes={[hasReport ? t.attach : t.attachInvoiceOnly, hasReport ? t.keep : t.keepInvoiceOnly]}
            locale={locale}
          />
        )
      }}
    </OpenInvoice>
  )
}
