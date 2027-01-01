// What the rules of Peppol BIS Billing mean that no other standard here has. Everything is in our own words:
// OpenPeppol's terms do not allow its texts and tests to be passed on, so the pages link to them instead.
// Write them like those in rule-help.ts. What a rule does is in the file that `npx beleglint --peppol <dir> --download` gets.
import type { Localized } from "./i18n.ts"
import { ruleHelp as others, type RuleHelp } from "./rule-help.ts"
import { ruleTitles as en } from "./rule-titles.ts"
import { ruleTitles as de } from "./rule-titles.de.ts"

export interface PeppolHelp extends RuleHelp {
  title: Localized
  /** What it is about, as in invoice-fields.ts. */
  fields?: ReadonlyArray<string>
  /** The rule of XRechnung that says the same. It is about the same fields. */
  like?: string
}

type Text = readonly [title: string, why: string, fix: string]
const rule = (fields: ReadonlyArray<string>, [titleEn, whyEn, fixEn]: Text, [titleDe, whyDe, fixDe]: Text): PeppolHelp => ({
  title: { en: titleEn, de: titleDe },
  why: { en: whyEn, de: whyDe },
  fix: { en: fixEn, de: fixDe },
  fields,
})

// ---- Germany: the rules of XRechnung, for invoices within Germany ----

const withinGermany = (like: string, own?: Partial<RuleHelp>): PeppolHelp => {
  const { why, fix } = others[like]!
  const first = { en: why.en.replace(/^XRechnung requires/, "If seller and buyer are both in Germany, Peppol requires"), de: why.de.replace(/^XRechnung verlangt/, "Sitzen Verkäufer und Käufer beide in Deutschland, verlangt Peppol") }
  return {
    title: { en: en[like]!, de: de[like]! },
    why: own?.why ?? (first.en === why.en ? { en: `${why.en} This rule applies if seller and buyer are both in Germany.`, de: `${why.de} Diese Regel gilt, wenn Verkäufer und Käufer beide in Deutschland sitzen.` } : first),
    // These rules are for UBL only.
    fix: own?.fix ?? { en: fix.en.replace(/ In CII, .*$/, ""), de: fix.de.replace(/ Entferne in CII .*$/, "") },
    like,
  }
}
const same = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "14", "15", "16", "19", "20", "22", "23-a", "23-b", "24-a", "24-b", "25-a", "25-b", "26", "27", "28", "30", "31"]
const germany: Record<string, PeppolHelp> = {
  ...Object.fromEntries(same.map((n) => [`DE-R-${n.replace(/^\d+/, (d) => d.padStart(3, "0")).replace("-a", "-1").replace("-b", "-2")}`, withinGermany(`BR-DE-${n}`)])),
  // The address for emails cannot be the electronic address in Peppol.
  "DE-R-007": withinGermany("BR-DE-7", {
    fix: {
      en: "Enter the email address of the contact (BT-43). The electronic address (BT-34) is another field, for the seller's address in Peppol.",
      de: "Gib die E-Mail-Adresse des Ansprechpartners an (BT-43). Die elektronische Adresse (BT-34) ist ein anderes Feld, für die Peppol-Adresse des Verkäufers.",
    },
  }),
  "DE-R-010": withinGermany("BR-DE-10", { why: { en: "If seller and buyer are both in Germany and the invoice contains a delivery address, Peppol requires its city.", de: "Sitzen Verkäufer und Käufer beide in Deutschland und enthält die Rechnung eine Lieferanschrift, verlangt Peppol darin den Ort." } }),
  "DE-R-011": withinGermany("BR-DE-11", { why: { en: "If seller and buyer are both in Germany and the invoice contains a delivery address, Peppol requires its postcode.", de: "Sitzen Verkäufer und Käufer beide in Deutschland und enthält die Rechnung eine Lieferanschrift, verlangt Peppol darin die Postleitzahl." } }),
  "DE-R-017": withinGermany("BR-DE-17", {
    why: { en: "If seller and buyer are both in Germany, only a few types of invoice are expected. This one has a different code.", de: "Sitzen Verkäufer und Käufer beide in Deutschland, sind nur wenige Rechnungsarten vorgesehen. Diese Rechnung hat einen anderen Code." },
    fix: {
      en: "Use one of these codes in BT-3: 380 (invoice), 381 (credit note), 384 (corrected invoice), 326 (partial invoice), or 875, 876 and 877 for construction invoices. Peppol allows 389 (self-billed invoice) only from version 3.1.0 on.",
      de: "Verwende in BT-3 einen dieser Codes: 380 (Rechnung), 381 (Gutschrift), 384 (korrigierte Rechnung), 326 (Teilrechnung) oder 875, 876 und 877 für Bauleistungen. 389 (Rechnung, die der Käufer ausstellt) erlaubt Peppol erst ab Version 3.1.0.",
    },
  }),
  "DE-R-018": withinGermany("BR-DE-18", {
    why: {
      en: "If seller and buyer are both in Germany, a cash discount (Skonto) has a fixed format, so that software can read it. Every line in the payment terms that starts with # must follow it.",
      de: "Sitzen Verkäufer und Käufer beide in Deutschland, gibt es für Skonto ein festes Format, damit Software es lesen kann. Jede Zeile der Zahlungsbedingungen, die mit # beginnt, muss dieses Format einhalten.",
    },
  }),
  "DE-R-T02": rule(
    ["BT-124"],
    ["link to a supporting document is not a full web address", "If seller and buyer are both in Germany, the link to a supporting document must be a full address that starts with its type, such as https://.", "Enter the full address (BT-124) without spaces, for example https://example.org/report.pdf instead of www.example.org/report.pdf or a file name."],
    ["Link zu einer Unterlage ist keine vollständige Adresse", "Sitzen Verkäufer und Käufer beide in Deutschland, muss der Link zu einer rechnungsbegründenden Unterlage eine vollständige Adresse sein, die mit ihrer Art beginnt, zum Beispiel mit https://.", "Gib die vollständige Adresse ohne Leerzeichen an (BT-124), zum Beispiel https://example.org/bericht.pdf statt www.example.org/bericht.pdf oder eines Dateinamens."],
  ),
}

// ---- Numbers of companies and authorities ----

const NUMBERS = ["BT-34", "BT-29", "BT-30", "BT-49", "BT-46", "BT-47", "BT-60", "BT-61"]
/** A number whose schemeID says what it is. `format` continues "It has …" and "Sie hat …". */
const numbered = (scheme: string, name: Localized, format: Localized, example: string, hint: Localized = { en: "", de: "" }) =>
  rule(
    NUMBERS,
    [`invalid ${name.en}`, `The attribute schemeID="${scheme}" says that this is ${/^[AEIOU]/.test(name.en) ? "an" : "a"} ${name.en}. It has ${format.en}.`, `Check the number for typos, missing characters and spaces. It should look like this: ${example}. If it is a different kind of number, correct schemeID.${hint.en}`],
    [`ungültige ${name.de}`, `Das Attribut schemeID="${scheme}" sagt, dass hier eine ${name.de} steht. Sie hat ${format.de}.`, `Prüfe die Nummer auf Tippfehler, fehlende Zeichen und Leerzeichen. So sollte sie aussehen: ${example}. Ist es eine andere Art Nummer, korrigiere schemeID.${hint.de}`],
  )
const vatNumber = (countryEn: string, countryDe: string, start: string, format: Localized, example: string) =>
  rule(
    ["BT-31", "BT-48", "BT-63"],
    [`invalid ${countryEn} VAT ID`, `A VAT ID that starts with ${start} is from ${countryEn === "Dutch" ? "the Netherlands" : countryEn === "Belgian" ? "Belgium" : "Luxembourg"} and has a fixed format: ${format.en}.`, `Check the VAT ID for typos, missing characters, spaces and dots. It should look like this: ${example}.`],
    [`ungültige ${countryDe} USt-IdNr.`, `Eine USt-IdNr., die mit ${start} beginnt, stammt aus ${countryEn === "Dutch" ? "den Niederlanden" : countryEn === "Belgian" ? "Belgien" : "Luxemburg"} und hat ein festes Format: ${format.de}.`, `Prüfe die USt-IdNr. auf Tippfehler, fehlende Zeichen, Leerzeichen und Punkte. So sollte sie aussehen: ${example}.`],
  )

const numbers: Record<string, PeppolHelp> = {
  "PEPPOL-COMMON-R040": numbered("0088", { en: "GLN (Global Location Number)", de: "GLN (Global Location Number)" }, { en: "13 digits, and the last one is a check digit that reveals typos", de: "13 Ziffern, und die letzte ist eine Prüfziffer, durch die Tippfehler auffallen" }, "4000001123452"),
  "PEPPOL-COMMON-R041": numbered("0192", { en: "Norwegian organisation number", de: "norwegische Organisationsnummer" }, { en: "9 digits, and the last one is a check digit that reveals typos", de: "9 Ziffern, und die letzte ist eine Prüfziffer, durch die Tippfehler auffallen" }, "987654325"),
  "PEPPOL-COMMON-R042": numbered("0184", { en: "Danish company number (CVR)", de: "dänische Unternehmensnummer (CVR)" }, { en: "8 digits, with or without DK in front", de: "8 Ziffern, mit oder ohne DK davor" }, "DK12345678"),
  "PEPPOL-COMMON-R043": numbered("0208", { en: "Belgian enterprise number", de: "belgische Unternehmensnummer" }, { en: "10 digits and starts with 0 or 1. The last two are check digits that reveal typos", de: "10 Ziffern und beginnt mit 0 oder 1. Die letzten beiden sind Prüfziffern, durch die Tippfehler auffallen" }, "0123456749"),
  "PEPPOL-COMMON-R044": rule(
    NUMBERS,
    ["invalid Italian IPA code", 'The attribute schemeID="0201" says that this is the IPA code of an Italian authority (Codice Univoco Unità Organizzativa). It has exactly 6 letters and digits.', "Check the code for typos, missing characters and spaces. It should look like this: UF1A2B. The authority can tell you its code. If it is a different kind of number, correct schemeID."],
    ["ungültiger italienischer IPA-Code", 'Das Attribut schemeID="0201" sagt, dass hier der IPA-Code einer italienischen Behörde steht (Codice Univoco Unità Organizzativa). Er hat genau 6 Buchstaben und Ziffern.', "Prüfe den Code auf Tippfehler, fehlende Zeichen und Leerzeichen. So sollte er aussehen: UF1A2B. Die Behörde kann dir ihren Code nennen. Ist es eine andere Art Nummer, korrigiere schemeID."],
  ),
  "PEPPOL-COMMON-R045": numbered("0210", { en: "Italian tax code (Codice Fiscale)", de: "italienische Steuernummer (Codice Fiscale)" }, { en: "16 letters and digits for a person, or 11 digits for a company", de: "bei Personen 16 Buchstaben und Ziffern, bei Unternehmen 11 Ziffern" }, "RSSMRA85T10A562S"),
  "PEPPOL-COMMON-R046": rule(
    ["BT-34", "BT-49"],
    ["invalid Italian tax code (Codice Fiscale) with the old code 9907", 'The attribute schemeID="9907" says that this is an Italian tax code (Codice Fiscale). It has 16 letters and digits for a person, or 11 digits for a company.', "Set schemeID to 0210, because Peppol does not allow 9907 for electronic addresses. Also check the number for typos and missing characters. It should look like this: RSSMRA85T10A562S."],
    ["ungültige italienische Steuernummer (Codice Fiscale) mit dem alten Code 9907", 'Das Attribut schemeID="9907" sagt, dass hier eine italienische Steuernummer (Codice Fiscale) steht. Sie hat bei Personen 16 Buchstaben und Ziffern, bei Unternehmen 11 Ziffern.', "Setz schemeID auf 0210, denn 9907 ist bei Peppol für elektronische Adressen nicht erlaubt. Prüfe die Nummer auch auf Tippfehler und fehlende Zeichen. So sollte sie aussehen: RSSMRA85T10A562S."],
  ),
  "PEPPOL-COMMON-R047": numbered("0211", { en: "Italian VAT number (Partita IVA)", de: "italienische USt-IdNr. (Partita IVA)" }, { en: "11 digits after IT, and the last one is a check digit that reveals typos", de: "nach IT 11 Ziffern, und die letzte ist eine Prüfziffer, durch die Tippfehler auffallen" }, "IT12345678903"),
  "PEPPOL-COMMON-R049": numbered("0007", { en: "Swedish organisation number", de: "schwedische Organisationsnummer" }, { en: "10 digits without a hyphen, and the last one is a check digit that reveals typos", de: "10 Ziffern ohne Bindestrich, und die letzte ist eine Prüfziffer, durch die Tippfehler auffallen" }, "5560123456"),
  "PEPPOL-COMMON-R050": numbered("0151", { en: "Australian business number (ABN)", de: "australische Unternehmensnummer (ABN)" }, { en: "11 digits without spaces, and the first two are check digits that reveal typos", de: "11 Ziffern ohne Leerzeichen, und die ersten beiden sind Prüfziffern, durch die Tippfehler auffallen" }, "18123456789"),
  "PEPPOL-COMMON-R052": numbered("0096", { en: "Danish production unit number (P number)", de: "dänische Betriebsstättennummer (P-Nummer)" }, { en: "10 digits", de: "10 Ziffern" }, "1234567890"),
  "PEPPOL-COMMON-R053": numbered("0198", { en: "Danish VAT registration number (SE number)", de: "dänische Umsatzsteuernummer (SE-Nummer)" }, { en: "8 digits after DK", de: "nach DK 8 Ziffern" }, "DK12345678"),
  "PEPPOL-COMMON-R054": numbered("0106", { en: "Dutch Chamber of Commerce number (KVK)", de: "niederländische Handelskammernummer (KVK)" }, { en: "8 digits", de: "8 Ziffern" }, "12345678"),
  "PEPPOL-COMMON-R055": numbered("0190", { en: "Dutch government organisation number (OIN)", de: "niederländische Behördennummer (OIN)" }, { en: "20 digits", de: "20 Ziffern" }, "00000001234567890000"),
  "PEPPOL-COMMON-R056-1": numbered("9944", { en: "Dutch VAT ID", de: "niederländische USt-IdNr." }, { en: "9 digits after NL, then the letter B and 2 more digits", de: "nach NL 9 Ziffern, dann den Buchstaben B und 2 weitere Ziffern" }, "NL123456789B01", { en: " Only an electronic address (BT-34, BT-49) can have the code 9944.", de: " Den Code 9944 kann nur eine elektronische Adresse (BT-34, BT-49) haben." }),
  "PEPPOL-COMMON-R056-2": vatNumber("Dutch", "niederländische", "NL", { en: "NL, 9 digits, the letter B and 2 more digits", de: "NL, 9 Ziffern, der Buchstabe B und 2 weitere Ziffern" }, "NL123456789B01"),
  "PEPPOL-COMMON-R057": numbered("0217", { en: "Dutch establishment number", de: "niederländische Niederlassungsnummer" }, { en: "12 digits", de: "12 Ziffern" }, "000012345678", { en: " An electronic address (BT-34, BT-49) cannot have the code 0217.", de: " Eine elektronische Adresse (BT-34, BT-49) kann den Code 0217 nicht haben." }),
  "PEPPOL-COMMON-R058": vatNumber("Luxembourg", "luxemburgische", "LU", { en: "LU and 8 digits, the last two of which are check digits that reveal typos", de: "LU und 8 Ziffern, von denen die letzten beiden als Prüfziffern Tippfehler zeigen" }, "LU12345613"),
  "PEPPOL-COMMON-R059": numbered("0240", { en: "Luxembourg national number (Matricule)", de: "luxemburgische Identifikationsnummer (Matricule)" }, { en: "11 digits for a company: the year, the legal form (20 to 99) and a number whose last digit is a check digit", de: "bei Unternehmen 11 Ziffern: das Jahr, die Rechtsform (20 bis 99) und eine Nummer, deren letzte Ziffer eine Prüfziffer ist" }, "20122201237"),
  "PEPPOL-COMMON-R062": vatNumber("Belgian", "belgische", "BE", { en: "BE and 10 digits, the first of which is 0 or 1. The last two are check digits that reveal typos", de: "BE und 10 Ziffern, von denen die erste 0 oder 1 ist. Die letzten beiden sind Prüfziffern, durch die Tippfehler auffallen" }, "BE0123456749"),
}

// ---- For every invoice ----

const SPECIFICATION = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
/** Reason codes that belong to one VAT category. `reason` continues "The code … stands for" and "Der Code … steht für". */
const exemption = (code: string, category: string, reason: Localized) =>
  rule(
    ["BT-118", "BT-121"],
    [`VATEX code ${code} without VAT category ${category}`, `The code ${code} stands for ${reason.en}. Only VAT category ${category} fits that, but the entry in the VAT breakdown has another one.`, `First check which VAT treatment applies. If the category (BT-118) is right, choose a code (BT-121) that fits it, or remove the code if the category must not have one, such as S. If the code is right, set the category to ${category}, also on the lines, allowances and charges, and then check the VAT rate, the VAT IDs and the totals.`],
    [`VATEX-Code ${code} ohne Steuerkategorie ${category}`, `Der Code ${code} steht für ${reason.de}. Dazu passt nur die Steuerkategorie ${category}, der Eintrag in der Umsatzsteueraufschlüsselung hat aber eine andere.`, `Prüfe zuerst, wie der Umsatz steuerlich zu behandeln ist. Stimmt die Kategorie (BT-118), wähle einen Code (BT-121), der dazu passt, oder entferne ihn, wenn die Kategorie keinen haben darf, zum Beispiel S. Stimmt der Code, setz die Kategorie auf ${category}, auch bei den Positionen, Nachlässen und Zuschlägen, und prüfe danach Steuersatz, USt-IdNrn. und Summen.`],
  )

const general: Record<string, PeppolHelp> = {
  "PEPPOL-EN16931-R002": rule(
    ["BT-22"],
    ["more than one note", "Peppol allows only one note on the invoice as a whole. Only if seller and buyer are both in Germany may there be several.", "Combine the notes in one (BT-22). What concerns a single line can go into the note of that line (BT-127)."],
    ["mehr als eine Bemerkung", "Peppol erlaubt nur eine Bemerkung zur ganzen Rechnung. Mehrere sind nur möglich, wenn Verkäufer und Käufer beide in Deutschland sitzen.", "Fasse die Bemerkungen zu einer zusammen (BT-22). Was nur eine Position betrifft, kann in die Bemerkung dieser Position (BT-127)."],
  ),
  "PEPPOL-EN16931-R003": rule(
    ["BT-10", "BT-13"],
    ["buyer reference and order number missing", "The buyer must be able to see what the invoice belongs to. It therefore needs a buyer reference or an order number.", "Enter the order number (BT-13) or the reference that the buyer gave you (BT-10), for example a department or a Leitweg-ID. If you have neither, ask the buyer."],
    ["Käuferreferenz und Bestellnummer fehlen", "Der Käufer muss erkennen können, wozu die Rechnung gehört. Sie braucht deshalb eine Käuferreferenz oder eine Bestellnummer.", "Gib die Bestellnummer an (BT-13) oder die Referenz, die du vom Käufer bekommen hast (BT-10), zum Beispiel eine Abteilung oder eine Leitweg-ID. Hast du beides nicht, frag den Käufer."],
  ),
  "PEPPOL-EN16931-R004": rule(
    ["BT-24"],
    ["wrong specification identifier for Peppol", "The invoice is checked as a Peppol invoice, but its specification identifier (BT-24) does not start with the one of Peppol BIS Billing 3, or it contains two colons in a row.", `Enter ${SPECIFICATION}. If the invoice is not meant for Peppol, have it checked with the rules of its own standard.`],
    ["falsche Spezifikationskennung für Peppol", "Die Rechnung wird als Peppol-Rechnung geprüft, aber ihre Spezifikationskennung (BT-24) beginnt nicht mit der von Peppol BIS Billing 3 oder enthält zwei Doppelpunkte hintereinander.", `Gib ${SPECIFICATION} an. Ist die Rechnung nicht für Peppol gedacht, lass sie mit den Regeln ihres eigenen Standards prüfen.`],
  ),
  "PEPPOL-EN16931-R007": rule(
    ["BT-23"],
    ["unknown business process", "The business process (BT-23) tells the recipient's software how to handle the invoice. Only the values that Peppol has approved are allowed.", "Enter urn:fdc:peppol.eu:2017:poacc:billing:01:1.0. That is the usual value for a normal invoice or credit note."],
    ["unbekannter Geschäftsprozess", "Am Geschäftsprozess (BT-23) erkennt die Software des Empfängers, wie sie die Rechnung verarbeiten soll. Erlaubt sind nur die Werte, die Peppol freigegeben hat.", "Gib urn:fdc:peppol.eu:2017:poacc:billing:01:1.0 an. Das ist der übliche Wert für eine normale Rechnung oder Gutschrift."],
  ),
  "PEPPOL-EN16931-R051": rule(
    ["BT-5", "currency"],
    ["amount is not in the invoice currency", "All amounts must be in the currency of the invoice (BT-5). Only the second VAT total (BT-111) may be in another one.", "Set the attribute currencyID to the invoice currency, for example EUR. Only the second VAT total (BT-111) keeps the currency for VAT accounting (BT-6). If the amounts themselves are in another currency, convert them or change the invoice currency."],
    ["Betrag ist nicht in Rechnungswährung", "Alle Beträge müssen in der Währung der Rechnung (BT-5) angegeben sein. Nur der zweite Gesamtbetrag der Umsatzsteuer (BT-111) darf eine andere haben.", "Setz das Attribut currencyID auf die Rechnungswährung, zum Beispiel EUR. Nur der zweite Gesamtbetrag der Umsatzsteuer (BT-111) behält die Abrechnungswährung (BT-6). Sind die Beträge selbst in einer anderen Währung, rechne sie um oder ändere die Rechnungswährung."],
  ),
  "PEPPOL-EN16931-R080": rule(
    ["credit-note-project"],
    ["more than one project number in the credit note", "A UBL credit note has no element of its own for the project number (BT-11). It is a document reference with the type code 50 instead, and there may be only one.", "Keep the right project number and remove the other references with the type code 50. If they are supporting documents, remove the type code."],
    ["mehr als eine Projektnummer in der Gutschrift", "Eine UBL-Gutschrift hat für die Projektnummer (BT-11) kein eigenes Element. Sie steht dort in einem Dokumentverweis mit dem Typcode 50, und davon darf es nur einen geben.", "Behalte die richtige Projektnummer und entferne die anderen Verweise mit dem Typcode 50. Sind es rechnungsbegründende Unterlagen, entferne bei ihnen den Typcode."],
  ),
  "PEPPOL-EN16931-R100": rule(
    ["BT-128"],
    ["more than one invoiced object on a line", "An invoice line can be about only one invoiced object, for example one meter.", "Keep one reference (BT-128) and remove the others, or split the line so that each object has its own."],
    ["mehr als ein abgerechnetes Objekt bei einer Position", "Eine Rechnungsposition darf sich nur auf ein abgerechnetes Objekt beziehen, zum Beispiel auf einen Zähler.", "Behalte einen Verweis (BT-128) und entferne die anderen, oder teile die Position auf, sodass jedes Objekt seine eigene hat."],
  ),
  "PEPPOL-EN16931-F001": rule(
    ["BT-2", "BT-7", "BT-9", "BT-26", "BT-72", "BT-73", "BT-74", "BT-134", "BT-135"],
    ["date not in the format YYYY-MM-DD", "Dates have a fixed format: four digits for the year, two for the month and two for the day, with hyphens in between. A time or time zone is not allowed, and the day must exist.", "Write 31 January 2027 as 2027-01-31. Dates such as 31.01.2027, 20270131 or 2027-01-31+01:00 are not accepted."],
    ["Datum nicht im Format JJJJ-MM-TT", "Ein Datum hat ein festes Format: vier Ziffern für das Jahr, zwei für den Monat und zwei für den Tag, dazwischen Bindestriche. Uhrzeit und Zeitzone sind nicht erlaubt, und den Tag muss es geben.", "Schreib den 31. Januar 2027 als 2027-01-31. Schreibweisen wie 31.01.2027, 20270131 oder 2027-01-31+01:00 sind nicht erlaubt."],
  ),
  "PEPPOL-EN16931-CL001": rule(
    ["BT-125"],
    ["file type of the attachment not allowed", "Only certain types of file may be attached to the invoice: PDF, PNG, JPEG, CSV, Excel (xlsx) and OpenDocument spreadsheets (ods).", "Attach the file in one of these formats and set mimeCode (BT-125) to match, for example application/pdf or text/csv."],
    ["Dateityp des Anhangs nicht erlaubt", "An die Rechnung dürfen nur bestimmte Arten von Dateien angehängt werden: PDF, PNG, JPEG, CSV, Excel (xlsx) und OpenDocument-Tabellen (ods).", "Häng die Datei in einem dieser Formate an und gib bei mimeCode (BT-125) den passenden Dateityp an, zum Beispiel application/pdf oder text/csv."],
  ),
  "PEPPOL-EN16931-CL002": rule(
    ["BT-98", "BT-140"],
    ["invalid reason code for an allowance", "The reason code for an allowance must come from a fixed list (UNTDID 5189). It is not the same list as for charges.", "Use a code from the list, for example 95 for a discount or 100 for a special rebate. If none fits, remove the code and write the reason as text (BT-97, on a line BT-139)."],
    ["ungültiger Code für den Grund eines Nachlasses", "Der Code für den Grund eines Nachlasses muss aus einer festen Liste stammen (UNTDID 5189). Für Zuschläge gilt eine andere Liste.", "Verwende einen Code aus der Liste, zum Beispiel 95 für einen Rabatt oder 100 für einen Sonderrabatt. Passt keiner, entferne den Code und schreib den Grund als Text (BT-97, bei einer Position BT-139)."],
  ),
  "PEPPOL-EN16931-CL003": rule(
    ["BT-105", "BT-145"],
    ["invalid reason code for a charge", "The reason code for a charge must come from a fixed list (UNTDID 7161). It is not the same list as for allowances.", "Use a code from the list, for example FC for freight or PC for packing. If none fits, remove the code and write the reason as text (BT-104, on a line BT-144)."],
    ["ungültiger Code für den Grund eines Zuschlags", "Der Code für den Grund eines Zuschlags muss aus einer festen Liste stammen (UNTDID 7161). Für Nachlässe gilt eine andere Liste.", "Verwende einen Code aus der Liste, zum Beispiel FC für Fracht oder PC für Verpackung. Passt keiner, entferne den Code und schreib den Grund als Text (BT-104, bei einer Position BT-144)."],
  ),
  "PEPPOL-EN16931-CL006": rule(
    ["BT-8"],
    ["invalid code for the tax point date", "The code says on which date the VAT becomes due. Only three values are allowed.", "Use 3 for the invoice date, 35 for the delivery date or 432 for the date of payment (BT-8). If you do not need this, remove the code."],
    ["ungültiger Code für das Datum der Steuerfälligkeit", "Der Code sagt, zu welchem Datum die Umsatzsteuer fällig wird. Erlaubt sind nur drei Werte.", "Verwende 3 für das Rechnungsdatum, 35 für das Lieferdatum oder 432 für das Datum der Zahlung (BT-8). Brauchst du die Angabe nicht, entferne den Code."],
  ),
  "PEPPOL-EN16931-CL007": rule(
    ["currency"],
    ["invalid currency code on an amount", "The currency of an amount must be a three-letter code from ISO 4217.", "Set the attribute currencyID to the right code in capital letters, for example EUR, SEK or CHF. Symbols such as € are not allowed."],
    ["ungültiger Währungscode bei einem Betrag", "Die Währung eines Betrags muss ein Code mit drei Buchstaben aus ISO 4217 sein.", "Setz das Attribut currencyID auf den richtigen Code in Großbuchstaben, zum Beispiel EUR, SEK oder CHF. Zeichen wie € sind nicht erlaubt."],
  ),
  "PEPPOL-EN16931-CL008": rule(
    ["BT-34", "BT-49"],
    ["invalid type of electronic address", "The attribute schemeID says what kind of electronic address it is. Peppol has a list of its own for that, which is shorter than the one of EN 16931. An email address (EM), for example, is not on it.", "Enter the address with which each party is registered in Peppol, and its type: the seller's in BT-34, the buyer's in BT-49. The type is 0204 for a Leitweg-ID, for example, 0088 for a GLN or 9930 for a German VAT ID."],
    ["ungültige Art der elektronischen Adresse", "Das Attribut schemeID sagt, um welche Art elektronische Adresse es sich handelt. Peppol hat dafür eine eigene Liste, die kürzer ist als die der EN 16931. Eine E-Mail-Adresse (EM) steht zum Beispiel nicht darin.", "Gib die Adresse an, mit der die Beteiligten bei Peppol angemeldet sind, und ihre Art: die des Verkäufers in BT-34, die des Käufers in BT-49. Die Art ist zum Beispiel 0204 bei einer Leitweg-ID, 0088 bei einer GLN oder 9930 bei einer deutschen USt-IdNr."],
  ),
  "PEPPOL-EN16931-P0100": rule(
    ["BT-3"],
    ["invoice type code not allowed", "Peppol allows only certain codes for the type of an invoice. Credit notes are documents of their own (CreditNote) with other codes. A self-billed invoice (389) is only allowed since version 3.1.0.", "Use 380 for a normal invoice (BT-3). For a credit note, create a document of the type CreditNote with the code 381."],
    ["Code für den Rechnungstyp nicht erlaubt", "Peppol erlaubt nur bestimmte Codes für den Rechnungstyp. Gutschriften sind eigene Dokumente (CreditNote) mit anderen Codes. Eine Rechnung, die der Käufer ausstellt (389), ist erst seit Version 3.1.0 erlaubt.", "Verwende 380 für eine normale Rechnung (BT-3). Für eine Gutschrift erstelle ein Dokument vom Typ CreditNote mit dem Code 381."],
  ),
  "PEPPOL-EN16931-P0101": rule(
    ["credit-note-type"],
    ["credit note type code not allowed", "Peppol allows only a few codes for the type of a credit note: 381, 396, 81, 83 and 532.", "Use 381 for a normal credit note (BT-3). If the document is an invoice, create it as an Invoice with the code 380."],
    ["Code für den Typ der Gutschrift nicht erlaubt", "Peppol erlaubt nur wenige Codes für den Typ einer Gutschrift: 381, 396, 81, 83 und 532.", "Verwende 381 für eine normale Gutschrift (BT-3). Ist das Dokument eine Rechnung, erstelle es als Invoice mit dem Code 380."],
  ),
  "PEPPOL-EN16931-P0112": rule(
    ["BT-3"],
    ["invoice type code only allowed within Germany or Slovakia", "Three types of invoice are only allowed within certain countries: partial invoices (326) and self-billed invoices (389, only from Peppol 3.1.0 on) if seller and buyer are both in Germany, corrected invoices (384) if both are in Germany or both in Slovakia.", "Use 380 for a normal or partial invoice (BT-3). To correct an invoice, ask the buyer which document it accepts, often a credit note (381) and a new invoice. For self-billing, Peppol has a specification of its own."],
    ["Code für den Rechnungstyp nur innerhalb Deutschlands oder der Slowakei erlaubt", "Drei Rechnungsarten sind nur innerhalb bestimmter Länder erlaubt: Teilrechnungen (326) und Rechnungen, die der Käufer ausstellt (389, erst ab Peppol 3.1.0), wenn Verkäufer und Käufer beide in Deutschland sitzen, und korrigierte Rechnungen (384), wenn beide in Deutschland oder beide in der Slowakei sitzen.", "Verwende 380 für eine normale Rechnung oder eine Teilrechnung (BT-3). Frag den Käufer, wie er eine Korrektur haben möchte, oft sind es eine Gutschrift (381) und eine neue Rechnung. Für Rechnungen, die der Käufer ausstellt, hat Peppol eine eigene Spezifikation."],
  ),
  "PEPPOL-EN16931-P0104": exemption("VATEX-EU-G", "G", { en: "an export outside the EU", de: "eine Ausfuhr aus der EU" }),
  "PEPPOL-EN16931-P0105": exemption("VATEX-EU-O", "O", { en: "a supply that is not subject to VAT", de: "einen nicht steuerbaren Umsatz" }),
  "PEPPOL-EN16931-P0106": exemption("VATEX-EU-IC", "K", { en: "an intra-community supply", de: "eine innergemeinschaftliche Lieferung" }),
  "PEPPOL-EN16931-P0107": exemption("VATEX-EU-AE", "AE", { en: "reverse charge, which means that the buyer owes the VAT", de: "Reverse Charge, der Käufer schuldet also die Umsatzsteuer" }),
  "PEPPOL-EN16931-P0108": exemption("VATEX-EU-D", "E", { en: "a purchase of second-hand vehicles from another EU country for which VAT has already been paid under the transitional arrangements", de: "den innergemeinschaftlichen Erwerb gebrauchter Fahrzeuge, für die nach der Übergangsregelung schon Umsatzsteuer gezahlt ist" }),
  "PEPPOL-EN16931-P0109": exemption("VATEX-EU-F", "E", { en: "the margin scheme for second-hand goods", de: "die Differenzbesteuerung gebrauchter Gegenstände" }),
  "PEPPOL-EN16931-P0110": exemption("VATEX-EU-I", "E", { en: "the margin scheme for works of art", de: "die Differenzbesteuerung von Kunstgegenständen" }),
  "PEPPOL-EN16931-P0111": exemption("VATEX-EU-J", "E", { en: "the margin scheme for collectors' items and antiques", de: "die Differenzbesteuerung von Sammlungsstücken und Antiquitäten" }),
}

// ---- Countries ----

interface Country {
  /** After "a seller in …" and "ein Verkäufer in …". */
  en: string
  de: string
}
const within = ({ en, de }: Country): Localized => ({ en: `If seller and buyer are both in ${en}`, de: `Sitzen Verkäufer und Käufer beide in ${de}` })
const from = ({ en, de }: Country): Localized => ({ en: `If the seller is in ${en}`, de: `Sitzt der Verkäufer in ${de}` })
/** A part of an address that must be there. */
const addressPart = (when: Localized, field: string, [nameEn, ofEn]: readonly [string, string], [nameDe, ofDe]: readonly [string, string], title: Localized, hint: Localized = { en: "", de: "" }) =>
  rule([field], [title.en, `${when.en}, the ${ofEn} address must contain the ${nameEn}.`, `Enter the ${nameEn} (${field}).${hint.en}`], [title.de, `${when.de}, muss in der Anschrift des ${ofDe} ${nameDe} stehen.`, `Gib ${nameDe} an (${field}).${hint.de}`])
const parts = {
  street: [{ en: "street", de: "die Straße" }, { en: " It belongs in the first address line (StreetName).", de: " Sie gehört in die erste Adresszeile (StreetName)." }],
  city: [{ en: "city", de: "den Ort" }, { en: "", de: "" }],
  postcode: [{ en: "postcode", de: "die Postleitzahl" }, { en: " It belongs in a field of its own, not in front of the city.", de: " Sie gehört in ein eigenes Feld, nicht vor den Ort." }],
} as const
const nominative = { street: "Straße", city: "Ort", postcode: "Postleitzahl" }
const addressPartMissing = (when: Localized, part: keyof typeof parts, party: "seller" | "buyer", field: string) => {
  const [name, hint] = parts[part]
  // "muss … die Straße stehen" takes the nominative, which differs for the city only.
  const text = addressPart(when, field, [name.en, `${party}'s`], [name.de, party === "seller" ? "Verkäufers" : "Käufers"], { en: `${party} ${name.en} missing`, de: `${nominative[part]} des ${party === "seller" ? "Verkäufers" : "Käufers"} fehlt` }, hint)
  return { ...text, why: { ...text.why, de: text.why.de.replace("den Ort stehen", "der Ort stehen") } }
}

const DENMARK = { en: "Denmark", de: "Dänemark" }
const denmark: Record<string, PeppolHelp> = {
  "DK-R-002": rule(
    ["BT-30"],
    ["seller company number (CVR) missing", "A seller in Denmark must state its company number, the CVR number.", 'Enter the 8 digits of the CVR number as the registration number (BT-30), with schemeID="0184".'],
    ["Unternehmensnummer des Verkäufers (CVR) fehlt", "Ein Verkäufer in Dänemark muss seine Unternehmensnummer angeben, die CVR-Nummer.", 'Gib die 8 Ziffern der CVR-Nummer als Registrierungsnummer an (BT-30), mit schemeID="0184".'],
  ),
  "DK-R-003": rule(
    ["BT-158"],
    ["UNSPSC version missing or outdated", `${within(DENMARK).en} and an item is classified with UNSPSC (listID="TST"), the invoice must say that it uses version 19.05.01 or 26.08.01 of that list.`, 'Add listVersionID="26.08.01" to the classification (BT-158), and check that the code exists in that version. You can also remove the classification.'],
    ["UNSPSC-Version fehlt oder ist veraltet", `${within(DENMARK).de} und ist ein Artikel nach UNSPSC klassifiziert (listID="TST"), muss dabei Version 19.05.01 oder 26.08.01 dieser Liste angegeben sein.`, 'Ergänze bei der Klassifizierung (BT-158) listVersionID="26.08.01" und prüfe, ob es den Code in dieser Version gibt. Du kannst die Klassifizierung auch entfernen.'],
  ),
  "DK-R-004": rule(
    ["BT-97", "BT-98", "BT-104", "BT-105", "BT-139", "BT-140", "BT-144", "BT-145"],
    ["Danish duty without a valid tax category", `${within(DENMARK).en}, the reason code ZZZ stands for a duty other than VAT, for example on packaging. The reason must then say which duty it is.`, "Enter the four-digit number of the duty as the reason (BT-104, on a line BT-144), or a text with # between its two parts. The # must not be the first or last character. If it is a normal charge or allowance, use another reason code."],
    ["dänische Abgabe ohne gültige Abgabenart", `${within(DENMARK).de}, steht der Code ZZZ für eine andere Abgabe als die Umsatzsteuer, zum Beispiel auf Verpackungen. Im Grund muss dann stehen, um welche es geht.`, "Gib als Grund (BT-104, bei einer Position BT-144) die vierstellige Nummer der Abgabe an oder einen Text mit # zwischen seinen beiden Teilen. Das # darf nicht am Anfang oder Ende stehen. Ist es ein normaler Zuschlag oder Nachlass, verwende einen anderen Code."],
  ),
  "DK-R-005": rule(
    ["BT-81"],
    ["payment method not allowed in Denmark", `${within(DENMARK).en}, only these payment methods are allowed: 1, 10, 31, 42, 48, 49, 50, 58, 59, 93 and 97.`, "Choose the code that fits (BT-81): 42 for a transfer to a Danish account, 58 for a SEPA transfer, 48 for a card, 49 for a direct debit, 50 for Giro or 93 for FIK."],
    ["Zahlungsart in Dänemark nicht erlaubt", `${within(DENMARK).de}, sind nur diese Zahlungsarten erlaubt: 1, 10, 31, 42, 48, 49, 50, 58, 59, 93 und 97.`, "Wähle den passenden Code (BT-81): 42 für eine Überweisung auf ein dänisches Konto, 58 für eine SEPA-Überweisung, 48 für eine Karte, 49 für eine Lastschrift, 50 für Giro oder 93 für FIK."],
  ),
  "DK-R-006": rule(
    ["BT-84", "BT-86"],
    ["account or registration number missing for a bank transfer", `${within(DENMARK).en} and the payment method is a bank transfer (31 or 42), the invoice needs both the account number and the registration number of the bank.`, "Enter the account number (BT-84) and, in FinancialInstitutionBranch, the four-digit registration number (BT-86)."],
    ["Konto- oder Registrierungsnummer für die Überweisung fehlt", `${within(DENMARK).de} und ist die Zahlungsart eine Überweisung (31 oder 42), braucht die Rechnung die Kontonummer und die Registrierungsnummer der Bank.`, "Gib die Kontonummer an (BT-84) und in FinancialInstitutionBranch die vierstellige Registrierungsnummer (BT-86)."],
  ),
  "DK-R-007": rule(
    ["BT-89", "BT-91"],
    ["mandate reference or account missing for a direct debit", `${within(DENMARK).en} and the payment method is a direct debit (49), the invoice needs the mandate reference and the account to be debited.`, "Enter the mandate reference (BT-89) and the buyer's account (BT-91). If the buyer pays in another way, change the payment method (BT-81)."],
    ["Mandatsreferenz oder Konto für die Lastschrift fehlt", `${within(DENMARK).de} und ist die Zahlungsart eine Lastschrift (49), braucht die Rechnung die Mandatsreferenz und das belastete Konto.`, "Gib die Mandatsreferenz (BT-89) und das Konto des Käufers (BT-91) an. Wird anders bezahlt, ändere die Zahlungsart (BT-81)."],
  ),
  "DK-R-008": rule(
    ["BT-83", "BT-84"],
    ["Giro payment reference or account invalid", `${within(DENMARK).en} and the payment method is Giro (50), the payment reference must start with the card type 01#, 04# or 15#, and the Giro account must have 7 or 8 digits.`, "Copy both from the payment slip: the card type with the payment reference (BT-83), for example 04#0000000012345674, and the Giro account (BT-84), for example 12345678."],
    ["Zahlungsreferenz oder Konto für Giro ungültig", `${within(DENMARK).de} und ist die Zahlungsart Giro (50), muss die Zahlungsreferenz mit der Kartenart 01#, 04# oder 15# beginnen und das Girokonto 7 oder 8 Ziffern haben.`, "Übernimm beides vom Zahlschein: die Kartenart mit der Zahlungsreferenz (BT-83), zum Beispiel 04#0000000012345674, und das Girokonto (BT-84), zum Beispiel 12345678."],
  ),
  "DK-R-009": rule(
    ["BT-83"],
    ["Giro payment reference has the wrong length", `${within(DENMARK).en} and a Giro payment has the card type 04# or 15#, exactly 16 digits must follow.`, "Enter the whole payment reference from the payment slip (BT-83), with leading zeros, for example 04#0000000012345674."],
    ["Zahlungsreferenz für Giro hat die falsche Länge", `${within(DENMARK).de} und hat eine Giro-Zahlung die Kartenart 04# oder 15#, müssen danach genau 16 Ziffern folgen.`, "Gib die ganze Zahlungsreferenz vom Zahlschein an (BT-83), mit führenden Nullen, zum Beispiel 04#0000000012345674."],
  ),
  "DK-R-010": rule(
    ["BT-83", "BT-84"],
    ["FIK payment reference or creditor number invalid", `${within(DENMARK).en} and the payment method is FIK (93), the payment reference must start with the card type 71#, 73# or 75#, and the creditor number must have exactly 8 characters.`, "Copy both from the payment slip: the card type with the payment reference (BT-83), for example 71#123456789012345, and the creditor number in the field for the account (BT-84), for example 12345678."],
    ["Zahlungsreferenz oder Kreditorennummer für FIK ungültig", `${within(DENMARK).de} und ist die Zahlungsart FIK (93), muss die Zahlungsreferenz mit der Kartenart 71#, 73# oder 75# beginnen und die Kreditorennummer genau 8 Zeichen haben.`, "Übernimm beides vom Zahlschein: die Kartenart mit der Zahlungsreferenz (BT-83), zum Beispiel 71#123456789012345, und die Kreditorennummer im Feld für das Konto (BT-84), zum Beispiel 12345678."],
  ),
  "DK-R-011": rule(
    ["BT-83"],
    ["FIK payment reference has the wrong length", `${within(DENMARK).en} and an FIK payment has the card type 71# or 75#, 15 or 16 digits must follow.`, "Enter the whole payment reference from the payment slip (BT-83), with leading zeros, for example 71#000000012345674."],
    ["Zahlungsreferenz für FIK hat die falsche Länge", `${within(DENMARK).de} und hat eine FIK-Zahlung die Kartenart 71# oder 75#, müssen danach 15 oder 16 Ziffern folgen.`, "Gib die ganze Zahlungsreferenz vom Zahlschein an (BT-83), mit führenden Nullen, zum Beispiel 71#000000012345674."],
  ),
  "DK-R-013": rule(
    ["BT-29", "BT-46"],
    ["schemeID missing for the seller or buyer identifier", `${within(DENMARK).en}, an identifier of the seller or buyer must say what kind of number it is.`, 'Add schemeID to the identifier (BT-29 or BT-46), for example schemeID="0088" for a GLN or schemeID="0184" for a CVR number.'],
    ["schemeID bei der Kennung des Verkäufers oder Käufers fehlt", `${within(DENMARK).de}, muss bei einer Kennung des Verkäufers oder Käufers stehen, um welche Art Nummer es sich handelt.`, 'Ergänze schemeID bei der Kennung (BT-29 oder BT-46), zum Beispiel schemeID="0088" bei einer GLN oder schemeID="0184" bei einer CVR-Nummer.'],
  ),
  "DK-R-014": rule(
    ["BT-30"],
    ["seller registration number is not marked as a CVR number", "The registration number of a seller in Denmark is its CVR number. The attribute schemeID must say so.", 'Set schemeID on the registration number (BT-30) to "0184", and check that it is the CVR number.'],
    ["Registrierungsnummer des Verkäufers nicht als CVR-Nummer gekennzeichnet", "Die Registrierungsnummer eines Verkäufers in Dänemark ist seine CVR-Nummer. Das muss im Attribut schemeID stehen.", 'Setz schemeID bei der Registrierungsnummer (BT-30) auf "0184" und prüfe, ob es die CVR-Nummer ist.'],
  ),
  "DK-R-016": rule(
    ["BT-115"],
    ["credit note with a negative total", `${within(DENMARK).en}, the amount due of a credit note must not be negative. A credit note already means that the buyer gets money back.`, "Check the amount due (BT-115) and the signs of the amounts it is made of: what the buyer gets back has no minus sign in a credit note. Then calculate the totals again, including payments and rounding. If the buyer has to pay, send an invoice instead."],
    ["Gutschrift mit negativem Gesamtbetrag", `${within(DENMARK).de}, darf der fällige Betrag einer Gutschrift nicht negativ sein. Eine Gutschrift bedeutet schon, dass der Käufer Geld zurückbekommt.`, "Prüfe den fälligen Betrag (BT-115) und die Vorzeichen der Beträge, aus denen er sich ergibt: Was der Käufer zurückbekommt, steht in einer Gutschrift ohne Minuszeichen. Berechne danach die Summen neu, auch mit Zahlungen und Rundung. Muss der Käufer etwas zahlen, schick stattdessen eine Rechnung."],
  ),
  "DK-R-017": rule(
    ["BT-47"],
    ["buyer registration number is not marked as a CVR number", `${within(DENMARK).en}, the buyer's registration number must be its CVR number. The attribute schemeID must say so.`, 'Set schemeID on the registration number (BT-47) to "0184", and check that it is the CVR number.'],
    ["Registrierungsnummer des Käufers nicht als CVR-Nummer gekennzeichnet", `${within(DENMARK).de}, muss die Registrierungsnummer des Käufers seine CVR-Nummer sein. Das muss im Attribut schemeID stehen.`, 'Setz schemeID bei der Registrierungsnummer (BT-47) auf "0184" und prüfe, ob es die CVR-Nummer ist.'],
  ),
}

const SLOVAKIA = { en: "Slovakia", de: "der Slowakei" }
const slovakia: Record<string, PeppolHelp> = {
  "SK-R-001": rule(
    ["BT-3", "BG-3"],
    ["corrected invoice without preceding invoice reference", `${within(SLOVAKIA).en}, a corrected invoice (type code 384) should say which invoice it corrects.`, "Enter the number of the original invoice (BT-25), and its date if possible (BT-26)."],
    ["korrigierte Rechnung ohne Verweis auf die vorausgegangene Rechnung", `${within(SLOVAKIA).de}, soll bei einer korrigierten Rechnung (Typ 384) stehen, welche Rechnung sie korrigiert.`, "Gib die Nummer der ursprünglichen Rechnung an (BT-25), möglichst auch ihr Datum (BT-26)."],
  ),
  "SK-R-002": addressPartMissing(within(SLOVAKIA), "street", "seller", "BT-35"),
  "SK-R-003": addressPartMissing(within(SLOVAKIA), "city", "seller", "BT-37"),
  "SK-R-004": addressPartMissing(within(SLOVAKIA), "postcode", "seller", "BT-38"),
  "SK-R-005": addressPartMissing(within(SLOVAKIA), "street", "buyer", "BT-50"),
  "SK-R-006": addressPartMissing(within(SLOVAKIA), "city", "buyer", "BT-52"),
  "SK-R-007": addressPartMissing(within(SLOVAKIA), "postcode", "buyer", "BT-53"),
}

const ITALY = { en: "Italy", de: "Italien" }
const italy: Record<string, PeppolHelp> = {
  "IT-R-001": rule(
    ["BT-32"],
    ["Italian tax number has the wrong length", "The tax number of a seller in Italy (Codice Fiscale) has 11 to 16 characters, only capital letters and digits.", "Check the tax number (BT-32) for typos, spaces and lower-case letters. A VAT ID belongs in a field of its own (BT-31)."],
    ["italienische Steuernummer hat die falsche Länge", "Die Steuernummer eines Verkäufers in Italien (Codice Fiscale) hat 11 bis 16 Zeichen, nur Großbuchstaben und Ziffern.", "Prüfe die Steuernummer (BT-32) auf Tippfehler, Leerzeichen und Kleinbuchstaben. Eine USt-IdNr. gehört in ein eigenes Feld (BT-31)."],
  ),
  "IT-R-002": addressPartMissing(from(ITALY), "street", "seller", "BT-35"),
  "IT-R-003": addressPartMissing(from(ITALY), "city", "seller", "BT-37"),
  "IT-R-004": addressPartMissing(from(ITALY), "postcode", "seller", "BT-38"),
}

const NORWAY = { en: "Norway", de: "Norwegen" }
const norway: Record<string, PeppolHelp> = {
  "NO-R-001": rule(
    ["BT-31"],
    ["invalid Norwegian VAT number", `${from(NORWAY).en}, the VAT number is made up of NO, the 9 digits of the organisation number and the letters MVA. The last digit is a check digit that reveals typos.`, "Check the VAT number (BT-31) for typos, spaces and the letters MVA at the end. It should look like this: NO987654325MVA."],
    ["ungültige norwegische Umsatzsteuernummer", `${from(NORWAY).de}, besteht die Umsatzsteuernummer aus NO, den 9 Ziffern der Organisationsnummer und den Buchstaben MVA. Die letzte Ziffer ist eine Prüfziffer, durch die Tippfehler auffallen.`, "Prüfe die Umsatzsteuernummer (BT-31) auf Tippfehler, Leerzeichen und die Buchstaben MVA am Ende. So sollte sie aussehen: NO987654325MVA."],
  ),
  "NO-R-002": rule(
    ["BT-32"],
    ["“Foretaksregisteret” missing for a Norwegian seller", "Limited companies and branches of foreign companies in Norway must state on their invoices that they are in the register of business enterprises. Most sellers in Norway are such companies, so the rule warns if the word “Foretaksregisteret” is missing.", "Enter Foretaksregisteret in the field for the tax number (BT-32), with TAX as the TaxScheme. If the seller is another kind of business, such as a sole trader, you can ignore the warning."],
    ["„Foretaksregisteret“ fehlt bei norwegischem Verkäufer", "Kapitalgesellschaften und Zweigniederlassungen ausländischer Unternehmen in Norwegen müssen auf Rechnungen angeben, dass sie im Unternehmensregister stehen. Das trifft auf die meisten Verkäufer in Norwegen zu, deshalb warnt die Regel, wenn das Wort „Foretaksregisteret“ fehlt.", "Gib im Feld für die Steuernummer (BT-32) Foretaksregisteret an, mit TAX als TaxScheme. Hat der Verkäufer eine andere Rechtsform, ist er zum Beispiel Einzelunternehmer, kannst du die Warnung ignorieren."],
  ),
}

const SWEDEN = { en: "Sweden", de: "Schweden" }
/** These rules want the address and the VAT ID to be Swedish. */
const swedishVat: Localized = { en: "If the seller has an address in Sweden and a VAT ID that starts with SE", de: "Hat der Verkäufer eine Anschrift in Schweden und eine USt-IdNr., die mit SE beginnt" }
const giro = (name: string, title: Text, german: Text) => rule(["BT-84"], [title[0], `If a seller in Sweden is paid by ${name}, ${title[1]}`, title[2]], [german[0], `Wird ein Verkäufer in Schweden über ${name} bezahlt, ${german[1]}`, german[2]])
const sweden: Record<string, PeppolHelp> = {
  "SE-R-001": rule(
    ["BT-31"],
    ["Swedish VAT number has the wrong length", `${swedishVat.en}, the number must have 14 characters: SE, the 10 digits of the organisation number and 01.`, "Check the VAT number (BT-31) for missing digits, spaces and hyphens. It should look like this: SE556012345601."],
    ["schwedische USt-IdNr. hat die falsche Länge", `${swedishVat.de}, muss die Nummer 14 Zeichen haben: SE, die 10 Ziffern der Organisationsnummer und 01.`, "Prüfe die USt-IdNr. (BT-31) auf fehlende Ziffern, Leerzeichen und Bindestriche. So sollte sie aussehen: SE556012345601."],
  ),
  "SE-R-002": rule(
    ["BT-31"],
    ["Swedish VAT number contains other characters than digits", `${swedishVat.en}, only digits may follow SE.`, "Check the VAT number (BT-31) for letters, hyphens and spaces. It should look like this: SE556012345601."],
    ["schwedische USt-IdNr. enthält andere Zeichen als Ziffern", `${swedishVat.de}, dürfen nach SE nur Ziffern stehen.`, "Prüfe die USt-IdNr. (BT-31) auf Buchstaben, Bindestriche und Leerzeichen. So sollte sie aussehen: SE556012345601."],
  ),
  "SE-R-003": rule(
    ["BT-30"],
    ["Swedish organisation number contains other characters than digits", "The organisation number of a seller in Sweden consists of digits only. It is often written with a hyphen, which does not belong in the invoice.", "Enter the organisation number (BT-30) without hyphens and spaces, for example 5560123456 instead of 556012-3456."],
    ["schwedische Organisationsnummer enthält andere Zeichen als Ziffern", "Die Organisationsnummer eines Verkäufers in Schweden besteht nur aus Ziffern. Oft wird sie mit Bindestrich geschrieben, der gehört aber nicht in die Rechnung.", "Gib die Organisationsnummer (BT-30) ohne Bindestrich und Leerzeichen an, zum Beispiel 5560123456 statt 556012-3456."],
  ),
  "SE-R-004": rule(
    ["BT-30"],
    ["Swedish organisation number has the wrong length", "The organisation number of a seller in Sweden has exactly 10 characters.", "Check the organisation number (BT-30) for missing or extra digits. It should look like this: 5560123456."],
    ["schwedische Organisationsnummer hat die falsche Länge", "Die Organisationsnummer eines Verkäufers in Schweden hat genau 10 Zeichen.", "Prüfe die Organisationsnummer (BT-30) auf fehlende oder überzählige Ziffern. So sollte sie aussehen: 5560123456."],
  ),
  "SE-R-005": rule(
    ["BT-32"],
    ["unexpected text in the tax number field of a Swedish seller", "If a seller in Sweden states its organisation number (BT-30), the field for the tax number may only say that it is approved for F-tax: “Godkänd för F-skatt”. Capital or small letters do not matter.", "Enter Godkänd för F-skatt (BT-32). If the seller is not approved for F-tax, remove the field. A VAT ID belongs in a field of its own (BT-31)."],
    ["unerwarteter Text im Feld für die Steuernummer bei schwedischem Verkäufer", "Gibt ein Verkäufer in Schweden seine Organisationsnummer an (BT-30), darf im Feld für die Steuernummer nur stehen, dass er für die F-Steuer zugelassen ist: „Godkänd för F-skatt“. Groß- und Kleinschreibung spielen keine Rolle.", "Gib Godkänd för F-skatt an (BT-32). Ist der Verkäufer nicht für die F-Steuer zugelassen, entferne das Feld. Eine USt-IdNr. gehört in ein eigenes Feld (BT-31)."],
  ),
  "SE-R-006": rule(
    ["BT-96", "BT-103", "BT-119", "BT-152"],
    ["VAT rate that Sweden does not have", `${swedishVat.en}, and the buyer is in Sweden, too, VAT category S allows only the Swedish rates of 25, 12 and 6 %. Until version 3.0.22, the rule applies to buyers in other countries, too.`, "Enter the right rate: 25, 12 or 6. If no VAT is due, use the category that fits, for example E for an exemption or AE for reverse charge."],
    ["Steuersatz, den es in Schweden nicht gibt", `${swedishVat.de}, und sitzt auch der Käufer in Schweden, sind bei Steuerkategorie S nur die schwedischen Steuersätze 25, 12 und 6 % erlaubt. Bis Version 3.0.22 gilt die Regel auch für Käufer in anderen Ländern.`, "Gib den richtigen Steuersatz an: 25, 12 oder 6. Fällt keine Umsatzsteuer an, verwende die passende Kategorie, zum Beispiel E für eine Steuerbefreiung oder AE für Reverse Charge."],
  ),
  "SE-R-007": giro("Plusgiro", ["Plusgiro number contains other characters than digits", "the account number should contain only digits.", "Enter the Plusgiro number (BT-84) without hyphens and spaces, for example 1234566 instead of 123456-6."], ["Plusgiro-Nummer enthält andere Zeichen als Ziffern", "soll die Kontonummer nur aus Ziffern bestehen.", "Gib die Plusgiro-Nummer (BT-84) ohne Bindestrich und Leerzeichen an, zum Beispiel 1234566 statt 123456-6."]),
  "SE-R-008": giro("Bankgiro", ["Bankgiro number contains other characters than digits", "the account number should contain only digits.", "Enter the Bankgiro number (BT-84) without hyphens and spaces, for example 12345674 instead of 1234-5674."], ["Bankgiro-Nummer enthält andere Zeichen als Ziffern", "soll die Kontonummer nur aus Ziffern bestehen.", "Gib die Bankgiro-Nummer (BT-84) ohne Bindestrich und Leerzeichen an, zum Beispiel 12345674 statt 1234-5674."]),
  "SE-R-009": giro("Bankgiro", ["Bankgiro number has the wrong length", "the account number should have 7 or 8 digits.", "Check the Bankgiro number (BT-84) for missing or extra digits. If it is a Plusgiro number, enter SE:PLUSGIRO as the bank (BT-86)."], ["Bankgiro-Nummer hat die falsche Länge", "soll die Kontonummer 7 oder 8 Ziffern haben.", "Prüfe die Bankgiro-Nummer (BT-84) auf fehlende oder überzählige Ziffern. Ist es eine Plusgiro-Nummer, gib als Bank SE:PLUSGIRO an (BT-86)."]),
  "SE-R-010": giro("Plusgiro", ["Plusgiro number has the wrong length", "the account number should have 2 to 8 digits.", "Check the Plusgiro number (BT-84) for missing or extra digits. If it is an IBAN, remove SE:PLUSGIRO as the bank (BT-86)."], ["Plusgiro-Nummer hat die falsche Länge", "soll die Kontonummer 2 bis 8 Ziffern haben.", "Prüfe die Plusgiro-Nummer (BT-84) auf fehlende oder überzählige Ziffern. Ist es eine IBAN, entferne SE:PLUSGIRO als Bank (BT-86)."]),
  "SE-R-011": rule(
    ["BT-81", "BT-86"],
    ["payment method 50 or 56 for a Swedish seller", "A seller in Sweden should not use the payment methods 50 and 56. They are often meant for Bankgiro or Plusgiro, which are entered as a bank transfer.", "For Bankgiro or Plusgiro, set the payment method (BT-81) to 30 and enter SE:BANKGIRO or SE:PLUSGIRO as the bank (BT-86, FinancialInstitutionBranch). If the buyer pays in another way, choose the code for that."],
    ["Zahlungsart 50 oder 56 bei schwedischem Verkäufer", "Ein Verkäufer in Schweden soll die Zahlungsarten 50 und 56 nicht verwenden. Oft ist damit Bankgiro oder Plusgiro gemeint, und beides wird als Überweisung angegeben.", "Setz die Zahlungsart (BT-81) bei Bankgiro oder Plusgiro auf 30 und gib als Bank SE:BANKGIRO oder SE:PLUSGIRO an (BT-86, FinancialInstitutionBranch). Zahlt der Käufer anders, wähle den Code dafür."],
  ),
  "SE-R-012": rule(
    ["BT-81"],
    ["bank transfer within Sweden with payment method 31", `${within(SWEDEN).en}, a bank transfer should have the payment method 30, not 31.`, "Set the payment method (BT-81) to 30."],
    ["Überweisung innerhalb Schwedens mit Zahlungsart 31", `${within(SWEDEN).de}, soll eine Überweisung die Zahlungsart 30 haben, nicht 31.`, "Setz die Zahlungsart (BT-81) auf 30."],
  ),
  "SE-R-013": rule(
    ["BT-30"],
    ["wrong check digit in the Swedish organisation number", "The last digit of a Swedish organisation number is a check digit. Here it does not match the others, so there is probably a typo.", "Compare the organisation number (BT-30) with the company register. It should look like this: 5560123456."],
    ["falsche Prüfziffer in der schwedischen Organisationsnummer", "Die letzte Ziffer einer schwedischen Organisationsnummer ist eine Prüfziffer. Hier passt sie nicht zu den anderen, wahrscheinlich ist also eine Ziffer vertippt.", "Vergleiche die Organisationsnummer (BT-30) mit dem Unternehmensregister. So sollte sie aussehen: 5560123456."],
  ),
}

const GREECE = { en: "Greece", de: "Griechenland" }
/** The VAT ID tells the country of the seller, but some rules want the address to be there as well. */
const greekAddressToo: Localized = { en: `${from(GREECE).en} and has its address (BT-40) there, too`, de: `${from(GREECE).de} und hat er dort auch seine Anschrift (BT-40)` }
/** The invoice number of a Greek seller, whose six parts myDATA prescribes. */
const greekNumber = (title: Localized, part: Localized, fix: Localized) =>
  rule(
    ["BT-1"],
    [title.en, `${from(GREECE).en}, the invoice number consists of six parts with | in between: tax number, date, branch, document type, series and number. ${part.en}`, `${fix.en} A whole invoice number looks like this: 123456783|01/12/2026|0|1.1|A|42.`],
    [title.de, `${from(GREECE).de}, besteht die Rechnungsnummer aus sechs Teilen mit | dazwischen: Steuernummer, Datum, Niederlassung, Dokumentart, Serie und Nummer. ${part.de}`, `${fix.de} Eine ganze Rechnungsnummer sieht so aus: 123456783|01/12/2026|0|1.1|A|42.`],
  )
const MARK = "##M.AR.K##"
const URL_MARK = "##INVOICE|URL##"
/** EN 16931 1.3.17, which Peppol 3.1.0 uses, misses EL in the country codes of BR-CO-09. */
const greekBug = { en: "From Peppol BIS Billing 3.1.0, BR-CO-09 reports numbers with EL by mistake. Do not change a correct number because of that.", de: "Ab Peppol BIS Billing 3.1.0 meldet BR-CO-09 Nummern mit EL fälschlich. Ändere eine richtige Nummer deshalb nicht." }
const greekVat = { en: "It consists of EL and the 9 digits of the tax number (AFM), the last of which is a check digit.", de: "Sie besteht aus EL und den 9 Ziffern der Steuernummer (AFM), von denen die letzte eine Prüfziffer ist." }
const greekAddress = (party: "seller" | "buyer", field: string) => {
  const when = party === "seller" ? from(GREECE) : within(GREECE)
  const [nameEn, nameDe] = party === "seller" ? ["seller", "Verkäufers"] : ["buyer", "Käufers"]
  return rule(
    [field],
    [`${nameEn} electronic address is not a Greek tax number`, `${when.en}, the ${nameEn}'s electronic address must be its tax number (AFM): 9 digits, the last of which is a check digit.`, `Enter the tax number without EL (${field}) and set schemeID to "9933", for example 123456783.`],
    [`elektronische Adresse des ${nameDe} ist keine griechische Steuernummer`, `${when.de}, muss die elektronische Adresse des ${nameDe} seine Steuernummer (AFM) sein: 9 Ziffern, von denen die letzte eine Prüfziffer ist.`, `Gib die Steuernummer ohne EL an (${field}) und setz schemeID auf "9933", zum Beispiel 123456783.`],
  )
}
const greekName = (party: "seller" | "buyer", field: string) => {
  const [nameEn, nameDe] = party === "seller" ? ["seller", "Verkäufers"] : ["buyer", "Käufers"]
  return rule(
    [field],
    [`full name of the ${nameEn} missing`, `${from(GREECE).en}, the ${nameEn}'s full name must also be in the field for the trading name (PartyName), not only in the one for the registered name.`, `Enter the full name ${party === "seller" ? "as it is in the Greek business or tax register " : ""}(${field}), even if it is the same as the registered name.`],
    [`vollständiger Name des ${nameDe} fehlt`, `${from(GREECE).de}, muss der vollständige Name des ${nameDe} auch im Feld für den Handelsnamen stehen (PartyName), nicht nur in dem für den eingetragenen Namen.`, `Gib den vollständigen Namen an${party === "seller" ? ", wie er im griechischen Handels- oder Steuerregister steht" : ""} (${field}), auch wenn er mit dem eingetragenen Namen übereinstimmt.`],
  )
}
const greece: Record<string, PeppolHelp> = {
  "GR-R-001-1": greekNumber({ en: "Greek invoice number does not have six parts", de: "griechische Rechnungsnummer hat nicht sechs Teile" }, { en: "This one has more or fewer parts.", de: "Diese hat mehr oder weniger Teile." }, { en: "Enter all six parts in this order (BT-1), without a | at the beginning or end.", de: "Gib alle sechs Teile in dieser Reihenfolge an (BT-1), ohne | am Anfang oder Ende." }),
  "GR-R-001-2": greekNumber({ en: "Greek invoice number does not start with the right tax number", de: "griechische Rechnungsnummer beginnt nicht mit der richtigen Steuernummer" }, { en: "The first must be the same tax number as in the VAT ID of the seller or its tax representative.", de: "Der erste muss dieselbe Steuernummer sein wie in der USt-IdNr. des Verkäufers oder seines Steuervertreters." }, { en: "Start the invoice number (BT-1) with the 9 digits of the VAT ID (BT-31 or BT-63), without EL.", de: "Beginne die Rechnungsnummer (BT-1) mit den 9 Ziffern der USt-IdNr. (BT-31 oder BT-63), ohne EL." }),
  "GR-R-001-3": greekNumber({ en: "date in the Greek invoice number is not the invoice date", de: "Datum in der griechischen Rechnungsnummer ist nicht das Rechnungsdatum" }, { en: "The second must be the invoice date in the format DD/MM/YYYY.", de: "Der zweite muss das Rechnungsdatum im Format TT/MM/JJJJ sein." }, { en: "Use the same date in the invoice number (BT-1) as in the invoice date (BT-2), with leading zeros and slashes.", de: "Verwende in der Rechnungsnummer (BT-1) dasselbe Datum wie beim Rechnungsdatum (BT-2), mit führenden Nullen und Schrägstrichen." }),
  "GR-R-001-4": greekNumber({ en: "branch number in the Greek invoice number is invalid", de: "Nummer der Niederlassung in der griechischen Rechnungsnummer ungültig" }, { en: "The third is the number of the branch in the tax register and must be a whole number, 0 or higher.", de: "Der dritte ist die Nummer der Niederlassung im Steuerregister und muss eine ganze Zahl ab 0 sein." }, { en: "Enter the number of the branch there (BT-1), or 0 for the head office.", de: "Gib dort die Nummer der Niederlassung an (BT-1) oder 0 für den Hauptsitz." }),
  "GR-R-001-5": greekNumber({ en: "document type in the Greek invoice number is invalid", de: "Dokumentart in der griechischen Rechnungsnummer ungültig" }, { en: "The fourth is the document type from the Greek system myDATA. Up to version 3.0.22, only 1.1, 1.6, 2.1, 2.4, 5.1 and 5.2 are allowed. Version 3.1.0 no longer has this rule.", de: "Der vierte ist die Dokumentart aus dem griechischen System myDATA. Bis Version 3.0.22 sind nur 1.1, 1.6, 2.1, 2.4, 5.1 und 5.2 erlaubt. Version 3.1.0 hat diese Regel nicht mehr." }, { en: "Enter the code that fits (BT-1), for example 1.1 for a sales invoice or 2.1 for a service.", de: "Gib den passenden Code an (BT-1), zum Beispiel 1.1 für eine Verkaufsrechnung oder 2.1 für eine Dienstleistung." }),
  "GR-R-001-6": greekNumber({ en: "series missing in the Greek invoice number", de: "Serie in der griechischen Rechnungsnummer fehlt" }, { en: "The fifth is the series of the invoice and must not be empty.", de: "Der fünfte ist die Serie der Rechnung und darf nicht leer sein." }, { en: "Enter the series there (BT-1), exactly as it is reported to myDATA.", de: "Gib dort die Serie an (BT-1), genau so, wie sie an myDATA gemeldet wird." }),
  "GR-R-001-7": greekNumber({ en: "number missing in the Greek invoice number", de: "laufende Nummer in der griechischen Rechnungsnummer fehlt" }, { en: "The sixth is the number of the invoice within its series and must not be empty.", de: "Der sechste ist die Nummer der Rechnung innerhalb ihrer Serie und darf nicht leer sein." }, { en: "Enter the number there (BT-1), exactly as it is reported to myDATA.", de: "Gib dort die Nummer an (BT-1), genau so, wie sie an myDATA gemeldet wird." }),
  "GR-R-002": greekName("seller", "BT-28"),
  "GR-R-003": rule(
    ["BT-31"],
    ["invalid Greek VAT ID of the seller", `${from(GREECE).en}, its VAT ID must be a Greek one. ${greekVat.en}`, `Check the VAT ID (BT-31) for typos, and use EL instead of GR at the start. It should look like this: EL123456783. ${greekBug.en}`],
    ["ungültige griechische USt-IdNr. des Verkäufers", `${from(GREECE).de}, muss seine USt-IdNr. eine griechische sein. ${greekVat.de}`, `Prüfe die USt-IdNr. (BT-31) auf Tippfehler und verwende am Anfang EL statt GR. So sollte sie aussehen: EL123456783. ${greekBug.de}`],
  ),
  "GR-R-004-1": rule(
    ["BT-123"],
    ["MARK number missing or repeated", `${greekAddressToo.en}, the invoice needs exactly one MARK. That is the number that the Greek system myDATA gives each registered invoice.`, `Add a supporting document (BG-24) with the MARK as its reference (BT-122) and ${MARK} as its description (BT-123). Register the invoice in myDATA first.`],
    ["MARK-Nummer fehlt oder ist mehrfach vorhanden", `${greekAddressToo.de}, braucht die Rechnung genau eine MARK. Das ist die Nummer, die das griechische System myDATA für jede gemeldete Rechnung vergibt.`, `Ergänze eine rechnungsbegründende Unterlage (BG-24) mit der MARK als Kennung (BT-122) und ${MARK} als Beschreibung (BT-123). Melde die Rechnung vorher bei myDATA.`],
  ),
  "GR-R-004-2": rule(
    ["BT-122"],
    ["invalid MARK number", `${greekAddressToo.en}, the MARK of the system myDATA must be a whole number that does not start with 0.`, `Copy the number from myDATA (BT-122, in the document with the description ${MARK}), without spaces or text in front of it.`],
    ["ungültige MARK-Nummer", `${greekAddressToo.de}, muss die MARK des Systems myDATA eine ganze Zahl sein, die nicht mit 0 beginnt.`, `Übernimm die Nummer aus myDATA (BT-122, in der Unterlage mit der Beschreibung ${MARK}), ohne Leerzeichen oder Text davor.`],
  ),
  "GR-R-005": greekName("buyer", "BT-45"),
  "GR-R-006": rule(
    ["BT-48"],
    ["Greek VAT ID of the buyer missing or invalid", `${within(GREECE).en}, the buyer's VAT ID is required, too. ${greekVat.en}`, `Enter the buyer's VAT ID (BT-48) once, and use EL instead of GR at the start. It should look like this: EL987654324. ${greekBug.en}`],
    ["griechische USt-IdNr. des Käufers fehlt oder ist ungültig", `${within(GREECE).de}, ist auch die USt-IdNr. des Käufers Pflicht. ${greekVat.de}`, `Gib die USt-IdNr. des Käufers einmal an (BT-48) und verwende am Anfang EL statt GR. So sollte sie aussehen: EL987654324. ${greekBug.de}`],
  ),
  "GR-R-008-2": rule(
    ["BT-123"],
    ["more than one link to the Greek invoice", `${greekAddressToo.en}, the invoice may contain only one link to itself (supporting document with the description ${URL_MARK}).`, "Keep the right link and remove the other documents with this description (BT-123)."],
    ["mehr als ein Link zur griechischen Rechnung", `${greekAddressToo.de}, darf die Rechnung nur einen Link zu sich selbst enthalten (Unterlage mit der Beschreibung ${URL_MARK}).`, "Behalte den richtigen Link und entferne die anderen Unterlagen mit dieser Beschreibung (BT-123)."],
  ),
  "GR-R-008-3": rule(
    ["BT-124"],
    ["link to the Greek invoice is empty", `${from(GREECE).en}, a supporting document with the description ${URL_MARK} stands for the link to the invoice. The link itself is missing here.`, "Enter the link (BT-124). If you have none, remove the document. The warning GR-S-008-1 may then remain if there is no other link."],
    ["Link zur griechischen Rechnung ist leer", `${from(GREECE).de}, steht eine Unterlage mit der Beschreibung ${URL_MARK} für den Link zur Rechnung. Der Link selbst fehlt hier.`, "Gib den Link an (BT-124). Hast du keinen, entferne die Unterlage. Gibt es dann keinen anderen Link, kann die Warnung GR-S-008-1 bleiben."],
  ),
  "GR-R-009": greekAddress("seller", "BT-34"),
  "GR-R-010": greekAddress("buyer", "BT-49"),
  "GR-S-008-1": rule(
    ["BT-123"],
    ["link to the Greek invoice missing or repeated", `${greekAddressToo.en}, the invoice should contain exactly one link under which it can be viewed online.`, `Add a supporting document (BG-24) with a reference (BT-122), the link (BT-124) and ${URL_MARK} as its description (BT-123). If there are several, keep only the right one.`],
    ["Link zur griechischen Rechnung fehlt oder ist mehrfach vorhanden", `${greekAddressToo.de}, soll die Rechnung genau einen Link enthalten, unter dem man sie online ansehen kann.`, `Ergänze eine rechnungsbegründende Unterlage (BG-24) mit einer Kennung (BT-122), dem Link (BT-124) und ${URL_MARK} als Beschreibung (BT-123). Gibt es mehrere, behalte nur die richtige.`],
  ),
  "GR-S-011": rule(
    ["BT-31"],
    ["Greek VAT ID of the seller missing or invalid", `${from(GREECE).en}, the invoice should state its Greek VAT ID once. ${greekVat.en}`, `Enter the VAT ID (BT-31), and use EL instead of GR at the start. It should look like this: EL123456783. ${greekBug.en}`],
    ["griechische USt-IdNr. des Verkäufers fehlt oder ist ungültig", `${from(GREECE).de}, soll seine griechische USt-IdNr. einmal in der Rechnung stehen. ${greekVat.de}`, `Gib die USt-IdNr. an (BT-31) und verwende am Anfang EL statt GR. So sollte sie aussehen: EL123456783. ${greekBug.de}`],
  ),
}

const ICELAND = { en: "Iceland", de: "Island" }
const EINDAGI = { en: "Eindagi is the last day on which the buyer can pay without interest. It is in a supporting document with the description EINDAGI.", de: "Eindagi ist der letzte Tag, an dem der Käufer ohne Verzugszinsen zahlen kann. Er steht in einer Unterlage mit der Beschreibung EINDAGI." }
const kennitala = (party: "seller" | "buyer", field: string) => {
  const when = party === "seller" ? from(ICELAND) : within(ICELAND)
  const de = party === "seller" ? "Verkäufers" : "Käufers"
  return rule(
    [field],
    [`Icelandic registration number of the ${party} missing`, `${when.en}, the invoice must state the ${party}'s registration number (kennitala).`, `Enter the 10 digits of the kennitala (${field}) with schemeID="0196".`],
    [`isländische Registrierungsnummer des ${de} fehlt`, `${when.de}, muss die Registrierungsnummer (Kennitala) des ${de} in der Rechnung stehen.`, `Gib die 10 Ziffern der Kennitala an (${field}), mit schemeID="0196".`],
  )
}
const icelandicAddress = (party: "seller" | "buyer", street: string, postcode: string) => {
  const when = party === "seller" ? from(ICELAND) : within(ICELAND)
  const de = party === "seller" ? "Verkäufers" : "Käufers"
  return rule(
    [street, postcode],
    [`${party} street or postcode missing`, `${when.en}, the ${party}'s address must contain the street and the postcode.`, `Enter the street (${street}) and the postcode (${postcode}), each in its own field.`],
    [`Straße oder Postleitzahl des ${de} fehlt`, `${when.de}, müssen in der Anschrift des ${de} Straße und Postleitzahl stehen.`, `Gib die Straße (${street}) und die Postleitzahl (${postcode}) an, jeweils in ihrem eigenen Feld.`],
  )
}
const icelandicAccount = (code: string, name: Localized, type: Localized, example: string) =>
  rule(
    ["BT-84"],
    [`Icelandic account number missing or too short or long`, `${from(ICELAND).en} and the payment method is ${name.en} (${code}), the invoice needs an account number with exactly 12 digits.`, `Enter the account number (BT-84) without spaces and hyphens: 4 digits for the bank, ${type.en} and 6 for the number, for example ${example}.`],
    [`isländische Kontonummer fehlt oder hat die falsche Länge`, `${from(ICELAND).de} und ist die Zahlungsart ${name.de} (${code}), braucht die Rechnung eine Kontonummer mit genau 12 Ziffern.`, `Gib die Kontonummer (BT-84) ohne Leerzeichen und Bindestriche an: 4 Ziffern für die Bank, ${type.de} und 6 für die Nummer, zum Beispiel ${example}.`],
  )
const iceland: Record<string, PeppolHelp> = {
  "IS-R-001": rule(
    ["BT-3"],
    ["unexpected invoice type code for an Icelandic seller", `${from(ICELAND).en}, the document should be either a normal invoice or a normal credit note.`, "Use 380 for an invoice or 381 for a credit note (BT-3)."],
    ["unerwarteter Code für den Rechnungstyp bei isländischem Verkäufer", `${from(ICELAND).de}, soll das Dokument eine normale Rechnung oder eine normale Gutschrift sein.`, "Verwende 380 für eine Rechnung oder 381 für eine Gutschrift (BT-3)."],
  ),
  "IS-R-002": kennitala("seller", "BT-30"),
  "IS-R-003": icelandicAddress("seller", "BT-35", "BT-38"),
  "IS-R-004": kennitala("buyer", "BT-47"),
  "IS-R-005": icelandicAddress("buyer", "BT-50", "BT-53"),
  "IS-R-006": icelandicAccount("9", { en: "a claim in the online bank", de: "eine Forderung im Online-Banking" }, { en: "66 for the type of account", de: "66 für die Art des Kontos" }, "010166123456"),
  "IS-R-007": icelandicAccount("42", { en: "a transfer to a bank account", de: "eine Überweisung auf ein Bankkonto" }, { en: "2 for the type of account", de: "2 für die Art des Kontos" }, "010126123456"),
  "IS-R-008": rule(
    ["BT-122"],
    ["final due date (Eindagi) not in the format YYYY-MM-DD", `${EINDAGI.en} ${from(ICELAND).en}, it must be a date in the format YYYY-MM-DD.`, "Write the date in this format as the reference of the document (BT-122), for example 2027-01-15."],
    ["letzter Zahlungstag (Eindagi) nicht im Format JJJJ-MM-TT", `${EINDAGI.de} ${from(ICELAND).de}, muss er ein Datum im Format JJJJ-MM-TT sein.`, "Schreib das Datum in diesem Format als Kennung der Unterlage (BT-122), zum Beispiel 2027-01-15."],
  ),
  "IS-R-009": rule(
    ["BT-9"],
    ["final due date (Eindagi) without a due date", `${EINDAGI.en} ${from(ICELAND).en}, the invoice must then also have a normal due date.`, "Enter the due date (BT-9). It must not be later than the Eindagi. A credit note has no field for this date that the rule reads: remove the document with the Eindagi there, it is optional."],
    ["letzter Zahlungstag (Eindagi) ohne Fälligkeitsdatum", `${EINDAGI.de} ${from(ICELAND).de}, muss die Rechnung dann auch ein normales Fälligkeitsdatum haben.`, "Gib das Fälligkeitsdatum an (BT-9). Es darf nicht nach dem Eindagi liegen. In einer Gutschrift gibt es kein Feld dafür, das die Regel auswertet: Entferne dort die Unterlage mit dem Eindagi, sie ist freiwillig."],
  ),
  "IS-R-010": rule(
    ["BT-9", "BT-122"],
    ["final due date (Eindagi) before the due date", `${EINDAGI.en} ${from(ICELAND).en}, it must not be earlier than the due date.`, "Check both dates: the due date (BT-9) and the Eindagi (BT-122). They may be the same. In a credit note, remove the document with the Eindagi: it is optional, and the rule does not find the due date there."],
    ["letzter Zahlungstag (Eindagi) vor dem Fälligkeitsdatum", `${EINDAGI.de} ${from(ICELAND).de}, darf er nicht vor dem Fälligkeitsdatum liegen.`, "Prüfe beide Daten: das Fälligkeitsdatum (BT-9) und den Eindagi (BT-122). Sie dürfen gleich sein. Entferne in einer Gutschrift die Unterlage mit dem Eindagi: Sie ist freiwillig, und die Regel findet das Fälligkeitsdatum dort nicht."],
  ),
}

const NETHERLANDS = { en: "the Netherlands", de: "den Niederlanden" }
const dutchNumber = (party: "seller" | "buyer", field: string) => {
  const when = party === "seller" ? from(NETHERLANDS) : within(NETHERLANDS)
  const de = party === "seller" ? "Verkäufers" : "Käufers"
  return rule(
    [field],
    [`${party} registration number is not a KVK or OIN number`, `${when.en}, the ${party}'s registration number must be a KVK number for a company or an OIN for an authority.`, `Enter the number (${field}) and set schemeID to "0106" for a KVK number or "0190" for an OIN.`],
    [`Registrierungsnummer des ${de} ist keine KVK-Nummer oder OIN`, `${when.de}, muss die Registrierungsnummer des ${de} bei Unternehmen eine KVK-Nummer und bei Behörden eine OIN sein.`, `Gib die Nummer an (${field}) und setz schemeID bei einer KVK-Nummer auf "0106" und bei einer OIN auf "0190".`],
  )
}
const netherlands: Record<string, PeppolHelp> = {
  "NL-R-001": rule(
    ["BT-25", "credit-note-type"],
    ["credit note without reference to the invoice", `${from(NETHERLANDS).en}, a credit note must say which invoice it belongs to.`, "Enter the number of the original invoice (BT-25), and its date if possible (BT-26)."],
    ["Gutschrift ohne Verweis auf die Rechnung", `${from(NETHERLANDS).de}, muss in einer Gutschrift stehen, zu welcher Rechnung sie gehört.`, "Gib die Nummer der ursprünglichen Rechnung an (BT-25), möglichst auch ihr Datum (BT-26)."],
  ),
  "NL-R-002": rule(
    ["BT-35", "BT-37", "BT-38"],
    ["seller street, city or postcode missing", `${from(NETHERLANDS).en}, the seller's address must contain the street, the city and the postcode.`, "Enter the street (BT-35), the city (BT-37) and the postcode (BT-38), each in its own field."],
    ["Straße, Ort oder Postleitzahl des Verkäufers fehlt", `${from(NETHERLANDS).de}, müssen in der Anschrift des Verkäufers Straße, Ort und Postleitzahl stehen.`, "Gib Straße (BT-35), Ort (BT-37) und Postleitzahl (BT-38) an, jeweils in ihrem eigenen Feld."],
  ),
  "NL-R-003": dutchNumber("seller", "BT-30"),
  "NL-R-004": rule(
    ["BT-50", "BT-52", "BT-53"],
    ["buyer street, city or postcode missing", `${within(NETHERLANDS).en}, the buyer's address must contain the street, the city and the postcode.`, "Enter the street (BT-50), the city (BT-52) and the postcode (BT-53), each in its own field."],
    ["Straße, Ort oder Postleitzahl des Käufers fehlt", `${within(NETHERLANDS).de}, müssen in der Anschrift des Käufers Straße, Ort und Postleitzahl stehen.`, "Gib Straße (BT-50), Ort (BT-52) und Postleitzahl (BT-53) an, jeweils in ihrem eigenen Feld."],
  ),
  "NL-R-005": dutchNumber("buyer", "BT-47"),
  "NL-R-006": rule(
    ["BG-12"],
    ["tax representative street, city or postcode missing", "If the seller and its tax representative are both in the Netherlands, the representative's address must contain the street, the city and the postcode.", "Complete the address of the tax representative (BG-12). If there is none, remove the tax representative (BG-11)."],
    ["Straße, Ort oder Postleitzahl des Steuervertreters fehlt", "Sitzen der Verkäufer und sein Steuervertreter beide in den Niederlanden, müssen in der Anschrift des Steuervertreters Straße, Ort und Postleitzahl stehen.", "Vervollständige die Anschrift des Steuervertreters (BG-12). Gibt es keinen, entferne den Steuervertreter (BG-11)."],
  ),
  "NL-R-007": rule(
    ["BG-16", "BT-115"],
    ["payment details missing", `${from(NETHERLANDS).en} and the buyer has something to pay, the invoice must say how.`, "Add the payment details (BG-16) with the payment method (BT-81), for example 58 and the IBAN (BT-84) for a SEPA transfer."],
    ["Zahlungsangaben fehlen", `${from(NETHERLANDS).de} und muss der Käufer etwas zahlen, muss in der Rechnung stehen, wie.`, "Ergänze die Zahlungsangaben (BG-16) mit der Zahlungsart (BT-81), bei einer SEPA-Überweisung zum Beispiel 58 und die IBAN (BT-84)."],
  ),
  "NL-R-008": rule(
    ["BT-81"],
    ["payment method not allowed in the Netherlands", `${within(NETHERLANDS).en}, only these payment methods are allowed: 30, 48, 49, 57, 58 and 59.`, "Choose the code that fits (BT-81): 58 for a SEPA transfer, 30 for another transfer, 59 for a SEPA direct debit, 49 for another direct debit, 48 for a card or 57 for a standing agreement."],
    ["Zahlungsart in den Niederlanden nicht erlaubt", `${within(NETHERLANDS).de}, sind nur diese Zahlungsarten erlaubt: 30, 48, 49, 57, 58 und 59.`, "Wähle den passenden Code (BT-81): 58 für eine SEPA-Überweisung, 30 für eine andere Überweisung, 59 für eine SEPA-Lastschrift, 49 für eine andere Lastschrift, 48 für eine Karte oder 57 für eine laufende Vereinbarung."],
  ),
  "NL-R-009": rule(
    ["BT-13", "BT-132"],
    ["order line without an order number", `${from(NETHERLANDS).en} and an invoice line names a line of the order, the invoice must also say which order it is.`, "Enter the order number for the whole invoice (BT-13), or remove the order line number (BT-132) from the lines."],
    ["Bestellposition ohne Bestellnummer", `${from(NETHERLANDS).de} und nennt eine Rechnungsposition eine Bestellposition, muss in der Rechnung auch stehen, um welche Bestellung es geht.`, "Gib die Bestellnummer für die ganze Rechnung an (BT-13) oder entferne bei den Positionen die Nummer der Bestellposition (BT-132)."],
  ),
}

/** These rules take the country from the VAT ID first. The others go by the address. */
const byVatId = (rules: Record<string, PeppolHelp>) =>
  Object.fromEntries(
    Object.entries(rules).map(([id, help]) => {
      // Only this one leaves out the tax representative.
      const [en, de] = id === "GR-R-009" ? ["", ""] : [", for the seller also from that of its tax representative", ", beim Verkäufer auch der seines Steuervertreters,"]
      return [id, { ...help, why: { en: `${help.why.en} Peppol takes the country from the VAT ID${en}, and only without one from the address.`, de: `${help.why.de} Das Land entnimmt Peppol der USt-IdNr.${de} und nur ohne sie der Anschrift.` } }]
    }),
  )

/** By ID. The rules that XRechnung has taken over from Peppol are in rule-help.ts. */
export const peppolHelp: Record<string, PeppolHelp> = { ...general, ...numbers, ...germany, ...denmark, ...byVatId(greece), ...iceland, ...byVatId(italy), ...netherlands, ...byVatId(norway), ...sweden, ...slovakia, ...byVatId({ "SK-R-001": slovakia["SK-R-001"]! }) }
