// Hand-written help for rules people hit often. `right` is an excerpt of public/samples/valid.xml;
// scripts/check-examples.ts swaps in `wrong` and checks that the validator reports the rule, so the
// examples stay true when the rules change.
export interface RuleFix {
  why: string
  wrong: string
  right: string
}

export const ruleFixes: Record<string, RuleFix> = {
  "BR-CO-10": {
    why: "The sum of line net amounts (BT-106) must equal the line net amounts added up. Add the rounded amounts as they appear on the lines, not unrounded values from your own calculation.",
    wrong: `    <cbc:LineExtensionAmount currencyID="EUR">1100.01</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">1100.00</cbc:TaxExclusiveAmount>`,
    right: `    <cbc:LineExtensionAmount currencyID="EUR">1100.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">1100.00</cbc:TaxExclusiveAmount>`,
  },
  "BR-CO-13": {
    why: "The total without VAT (BT-109) is the sum of line net amounts, minus document level allowances, plus document level charges. Allowances and charges on a line are already part of its net amount, so do not count them again.",
    wrong: `    <cbc:TaxExclusiveAmount currencyID="EUR">1000.00</cbc:TaxExclusiveAmount>`,
    right: `    <cbc:TaxExclusiveAmount currencyID="EUR">1100.00</cbc:TaxExclusiveAmount>`,
  },
  "BR-CO-14": {
    why: "The total VAT amount (BT-110) must equal the VAT amounts of the breakdown added up. Round the VAT once per category and rate, then add the rounded amounts.",
    wrong: `    <cbc:TaxAmount currencyID="EUR">197.01</cbc:TaxAmount>`,
    right: `    <cbc:TaxAmount currencyID="EUR">197.00</cbc:TaxAmount>`,
  },
  "BR-CO-15": {
    why: "The total with VAT (BT-112) must equal the total without VAT plus the total VAT amount. A one-cent difference is an error, too.",
    wrong: `    <cbc:TaxInclusiveAmount currencyID="EUR">1297.01</cbc:TaxInclusiveAmount>`,
    right: `    <cbc:TaxInclusiveAmount currencyID="EUR">1297.00</cbc:TaxInclusiveAmount>`,
  },
  "BR-CO-16": {
    why: "The amount due (BT-115) is the total with VAT, minus what has already been paid (BT-113), plus the rounding amount (BT-114). If the invoice is partly paid, state the paid amount instead of only lowering the amount due.",
    wrong: `    <cbc:PayableAmount currencyID="EUR">9999.99</cbc:PayableAmount>`,
    right: `    <cbc:PayableAmount currencyID="EUR">1297.00</cbc:PayableAmount>`,
  },
  "BR-CL-23": {
    why: "Units are codes from UN/ECE Recommendation 20, not free text. Common ones: C62 (piece), HUR (hour), DAY (day), MON (month), KGM (kilogram), MTR (metre), LTR (litre).",
    wrong: `    <cbc:InvoicedQuantity unitCode="Stunden">8</cbc:InvoicedQuantity>`,
    right: `    <cbc:InvoicedQuantity unitCode="HUR">8</cbc:InvoicedQuantity>`,
  },
  "BR-S-08": {
    why: "For each VAT rate, the taxable amount in the breakdown (BT-116) must equal the lines with that rate, plus document level charges and minus document level allowances with that rate. Check that every line sits in the group of its own rate.",
    wrong: `      <cbc:TaxableAmount currencyID="EUR">900.00</cbc:TaxableAmount>`,
    right: `      <cbc:TaxableAmount currencyID="EUR">1000.00</cbc:TaxableAmount>`,
  },
  "BR-DE-2": {
    why: "XRechnung requires a contact for the seller (BG-6). Its name, telephone number and email address are required as well: see BR-DE-5, BR-DE-6 and BR-DE-7.",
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
    why: "XRechnung requires the buyer reference (BT-10). For German public authorities this is the Leitweg-ID; ask the buyer for it. Private buyers may accept any reference you agree on.",
    wrong: `  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>`,
    right: `  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>04011000-12345-34</cbc:BuyerReference>`,
  },
}
