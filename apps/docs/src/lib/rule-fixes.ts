// Hand-written help for rules people hit often. `right` is an excerpt of public/samples/valid.xml;
// scripts/check-examples.ts swaps in `wrong` and checks that the validator reports the rule, so the
// examples stay true when the rules change.
import type { Localized } from "./i18n.ts"

export interface RuleFix {
  why: Localized
  wrong: string
  right: string
}

export const ruleFixes: Record<string, RuleFix> = {
  "BR-CO-10": {
    why: {
      en: "The sum of line net amounts (BT-106) must equal the line net amounts added up. Add the rounded amounts as they appear on the lines, not unrounded values from your own calculation.",
      de: "Die Summe der Nettobeträge (BT-106) muss den addierten Nettobeträgen der Positionen entsprechen. Addiere die gerundeten Beträge, so wie sie in den Positionen stehen, nicht ungerundete Werte aus deiner eigenen Berechnung.",
    },
    wrong: `    <cbc:LineExtensionAmount currencyID="EUR">1100.01</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">1100.00</cbc:TaxExclusiveAmount>`,
    right: `    <cbc:LineExtensionAmount currencyID="EUR">1100.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">1100.00</cbc:TaxExclusiveAmount>`,
  },
  "BR-CO-13": {
    why: {
      en: "The total without VAT (BT-109) is the sum of line net amounts, minus document level allowances, plus document level charges. Allowances and charges on a line are already part of its net amount, so do not count them again.",
      de: "Der Gesamtbetrag ohne Umsatzsteuer (BT-109) ist die Summe der Nettobeträge der Positionen, minus Nachlässe und plus Zuschläge auf Rechnungsebene. Nachlässe und Zuschläge einer Position stecken schon in deren Nettobetrag, zähle sie also nicht noch einmal.",
    },
    wrong: `    <cbc:TaxExclusiveAmount currencyID="EUR">1000.00</cbc:TaxExclusiveAmount>`,
    right: `    <cbc:TaxExclusiveAmount currencyID="EUR">1100.00</cbc:TaxExclusiveAmount>`,
  },
  "BR-CO-14": {
    why: {
      en: "The total VAT amount (BT-110) must equal the VAT amounts of the breakdown added up. Round the VAT once per category and rate, then add the rounded amounts.",
      de: "Der Gesamtbetrag der Umsatzsteuer (BT-110) muss der Summe der Steuerbeträge aus der Umsatzsteueraufschlüsselung entsprechen. Runde die Steuer einmal je Kategorie und Steuersatz und addiere dann die gerundeten Beträge.",
    },
    wrong: `    <cbc:TaxAmount currencyID="EUR">197.01</cbc:TaxAmount>`,
    right: `    <cbc:TaxAmount currencyID="EUR">197.00</cbc:TaxAmount>`,
  },
  "BR-CO-15": {
    why: {
      en: "The total with VAT (BT-112) must equal the total without VAT plus the total VAT amount. A one-cent difference is an error, too.",
      de: "Der Gesamtbetrag mit Umsatzsteuer (BT-112) muss dem Gesamtbetrag ohne Umsatzsteuer plus dem Gesamtbetrag der Umsatzsteuer entsprechen. Auch ein Cent Abweichung ist ein Fehler.",
    },
    wrong: `    <cbc:TaxInclusiveAmount currencyID="EUR">1297.01</cbc:TaxInclusiveAmount>`,
    right: `    <cbc:TaxInclusiveAmount currencyID="EUR">1297.00</cbc:TaxInclusiveAmount>`,
  },
  "BR-CO-16": {
    why: {
      en: "The amount due (BT-115) is the total with VAT, minus what has already been paid (BT-113), plus the rounding amount (BT-114). If the invoice is partly paid, state the paid amount instead of only lowering the amount due.",
      de: "Der fällige Betrag (BT-115) ist der Gesamtbetrag mit Umsatzsteuer, minus bereits gezahlter Beträge (BT-113), plus Rundungsbetrag (BT-114). Wenn ein Teil schon bezahlt ist, gib den gezahlten Betrag an, statt nur den fälligen Betrag zu verringern.",
    },
    wrong: `    <cbc:PayableAmount currencyID="EUR">9999.99</cbc:PayableAmount>`,
    right: `    <cbc:PayableAmount currencyID="EUR">1297.00</cbc:PayableAmount>`,
  },
  "BR-CL-23": {
    why: {
      en: "Units are codes from UN/ECE Recommendation 20, not free text. Common ones: C62 (piece), HUR (hour), DAY (day), MON (month), KGM (kilogram), MTR (metre), LTR (litre).",
      de: "Einheiten sind Codes aus der UN/ECE-Empfehlung 20, kein freier Text. Häufige Codes: C62 (Stück), HUR (Stunde), DAY (Tag), MON (Monat), KGM (Kilogramm), MTR (Meter), LTR (Liter).",
    },
    wrong: `    <cbc:InvoicedQuantity unitCode="Stunden">8</cbc:InvoicedQuantity>`,
    right: `    <cbc:InvoicedQuantity unitCode="HUR">8</cbc:InvoicedQuantity>`,
  },
  "BR-S-08": {
    why: {
      en: "For each VAT rate, the taxable amount in the breakdown (BT-116) must equal the lines with that rate, plus document level charges and minus document level allowances with that rate. Check that every line sits in the group of its own rate.",
      de: "Für jeden Steuersatz muss der Steuerbasisbetrag in der Aufschlüsselung (BT-116) der Summe der Positionen mit diesem Satz entsprechen, plus Zuschläge und minus Nachlässe auf Rechnungsebene mit diesem Satz. Prüfe, ob jede Position in der Gruppe ihres eigenen Steuersatzes steht.",
    },
    wrong: `      <cbc:TaxableAmount currencyID="EUR">900.00</cbc:TaxableAmount>`,
    right: `      <cbc:TaxableAmount currencyID="EUR">1000.00</cbc:TaxableAmount>`,
  },
  "BR-DE-2": {
    why: {
      en: "XRechnung requires a contact for the seller (BG-6). Its name, telephone number and email address are required as well: see BR-DE-5, BR-DE-6 and BR-DE-7.",
      de: "XRechnung verlangt einen Ansprechpartner beim Verkäufer (BG-6). Auch Name, Telefonnummer und E-Mail-Adresse sind Pflicht: siehe BR-DE-5, BR-DE-6 und BR-DE-7.",
    },
    wrong: `        <cbc:RegistrationName>Musterbüro GmbH</cbc:RegistrationName>
      </cac:PartyLegalEntity>`,
    right: `        <cbc:RegistrationName>Musterbüro GmbH</cbc:RegistrationName>
      </cac:PartyLegalEntity>
      <cac:Contact>
        <cbc:Name>Erika Mustermann</cbc:Name>
        <cbc:Telephone>+49 40 1234567</cbc:Telephone>
        <cbc:ElectronicMail>rechnung@muster-buero.example</cbc:ElectronicMail>
      </cac:Contact>`,
  },
  "BR-DE-15": {
    why: {
      en: "XRechnung requires the buyer reference (BT-10). For German public authorities this is the Leitweg-ID; ask the buyer for it. Private buyers may accept any reference you agree on.",
      de: "XRechnung verlangt die Käuferreferenz (BT-10). Bei deutschen Behörden ist das die Leitweg-ID; frag den Käufer danach. Private Käufer akzeptieren oft jede Referenz, auf die ihr euch einigt.",
    },
    wrong: `  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>`,
    right: `  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>04011000-12345-34</cbc:BuyerReference>`,
  },
}
