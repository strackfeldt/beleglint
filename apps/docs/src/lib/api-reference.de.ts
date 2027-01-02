/** The German for the texts in openapi.json, which is in English. check-api-reference.ts fails if one is missing. */
export const germanApiTexts: Readonly<Record<string, string>> = {
  "Check an invoice": "Rechnung prüfen",
  "An invalid invoice is a normal answer with status 200 and `valid: false`. There are no rules for Peppol BIS Billing 3: the answer is then `no-matching-rules`.":
    "Eine ungültige Rechnung ist eine normale Antwort mit Status 200 und `valid: false`. Für Peppol BIS Billing 3 gibt es keine Regeln: Die Antwort ist dann `no-matching-rules`.",
  "Use this rule set, `id` or `id@version`, instead of choosing by invoice.": "Diesen Regelsatz verwenden, als `id` oder `id@version`, statt ihn nach der Rechnung zu wählen.",
  "Use the rules in force on this day. Default: the issue date of the invoice.": "Die Regeln verwenden, die an diesem Tag gelten. Sonst zählt das Rechnungsdatum.",
  "The file itself: XML, or a ZUGFeRD / Factur-X PDF. The server recognises which by its content, not by its type.":
    "Die Datei selbst: XML oder ein ZUGFeRD-/Factur-X-PDF. Der Server erkennt das am Inhalt, nicht am angegebenen Typ.",
  "The invoice was checked. See `valid`.": "Die Rechnung wurde geprüft. Das Ergebnis steht in `valid`.",
  "`rate-limited`: try again after `Retry-After` seconds": "`rate-limited`: nach so vielen Sekunden erneut versuchen, wie in `Retry-After` stehen",
  Seconds: "Sekunden",
  "The limit: `q` requests in `w` seconds for each client.": "Die Grenze: `q` Anfragen in `w` Sekunden für jeden Client.",
  "No requests are left (`a=0`) for the next `w` seconds.": "In den nächsten `w` Sekunden sind keine Anfragen mehr übrig (`a=0`).",
  "Checking the file took too much time or memory. This answer comes from Cloudflare and is not JSON.":
    "Die Prüfung brauchte zu viel Zeit oder Arbeitsspeicher. Diese Antwort kommt von Cloudflare und ist kein JSON.",
  "A valid invoice": "Eine gültige Rechnung",
  "An invoice with a wrong amount due": "Eine Rechnung mit falschem Zahlbetrag",
  "The result of checking an invoice against the official rules.": "Das Ergebnis der Prüfung einer Rechnung mit den offiziellen Regeln.",
  "Accept the invoice. It was checked completely and there is no finding with severity `error`.":
    "Die Rechnung kann angenommen werden. Sie wurde vollständig geprüft, und es gibt keinen Befund mit dem Schweregrad `error`.",
  "False if a step was skipped or a rule could not be evaluated. The invoice is then not fully checked, and `valid` is false.":
    "`false`, wenn ein Schritt übersprungen wurde oder eine Regel nicht ausgewertet werden konnte. Die Rechnung ist dann nicht vollständig geprüft, und `valid` ist `false`.",
  "Why these rules were used.": "Warum diese Regeln verwendet wurden.",
  "Only if no version of these rules was in force on that date. Then the latest one that had started by then was used, or else the earliest.":
    "Nur, wenn an diesem Tag keine Version dieser Regeln galt. Verwendet wurde dann die neueste, die bis dahin in Kraft getreten war, sonst die älteste.",
  "The date that counts: that of the request, else the issue date, else today.": "Das Datum, das zählt: das aus der Anfrage, sonst das Rechnungsdatum, sonst heute.",
  "The first day of the rules that were used.": "Der erste Tag, an dem die verwendeten Regeln galten.",
  "The first day on which they no longer apply, if there is one.": "Der erste Tag, an dem sie nicht mehr gelten, falls es einen gibt.",
  "Only there, as `true`, if none of the business rules is for anything in the document.": "Nur vorhanden, mit `true`, wenn keine der Geschäftsregeln etwas in dem Dokument betrifft.",
  "Name of the XML file in a PDF.": "Name der XML-Datei in einem PDF.",
  "Specification identifier (BT-24).": "Kennung der Spezifikation (BT-24).",
  "Issue date (BT-2).": "Rechnungsdatum (BT-2).",
  "ZUGFeRD / Factur-X profile, if recognised.": "ZUGFeRD-/Factur-X-Profil, falls erkannt.",
  "For example `BR-CO-16`, or `XSD` for an error of the XML Schema.": "Zum Beispiel `BR-CO-16`, oder `XSD` bei einem Fehler des XML-Schemas.",
  "Only `error` makes an invoice invalid.": "Nur `error` macht eine Rechnung ungültig.",
  "Severity in the rule file, before the rule set changes it.": "Schweregrad in der Regeldatei, bevor der Regelsatz ihn ändert.",
  "The official text; German for some XRechnung rules.": "Der offizielle Text, meist auf Englisch, bei einigen XRechnung-Regeln auf Deutsch.",
  "XPath of the element, for business rules.": "XPath des Elements, bei Geschäftsregeln.",
  "Line number, for XML Schema errors.": "Zeilennummer, bei Fehlern des XML-Schemas.",
  "The step that found it.": "Der Schritt, der den Befund ergeben hat.",
  "Number of all findings by severity.": "Anzahl aller Befunde nach Schweregrad.",
  "How many findings are missing in `findings`, only for a report with more than 100,000 or very long ones. Errors are kept before warnings, and `counts` has all.":
    "Wie viele Befunde in `findings` fehlen, nur bei einem Bericht mit mehr als 100.000 oder sehr langen Befunden. Fehler bleiben eher erhalten als Warnungen, und `counts` zählt alle.",
  "Why the step was skipped.": "Warum der Schritt übersprungen wurde.",
  "Rules that could not be evaluated.": "Regeln, die nicht ausgewertet werden konnten.",
  "How many problems are missing in `problems`, if there are more than 10,000.": "Wie viele Einträge in `problems` fehlen, wenn es mehr als 10.000 sind.",
  "Use this in programs. Treat a code you do not know like its status: new ones may be added.":
    "Für Programme. Behandle einen Code, den du nicht kennst, wie seinen Status: Es können neue dazukommen.",
  "For people. May quote the request, and may change.": "Für Menschen. Kann aus der Anfrage zitieren und sich ändern.",
  "With `no-matching-rules`, if known.": "Bei `no-matching-rules`, falls bekannt.",
}
