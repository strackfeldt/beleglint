// Whether a business rule is about data that German VAT law requires on an invoice (§§ 14 (4), 14a UStG). That decides
// what a mistake means: wrong VAT data can cost the recipient the input VAT deduction and needs a correction, while
// other mistakes, such as a missing buyer reference (BT-10), do not matter for VAT (BMF letter of 15 October 2025, no. 35a).
//
// Which field holds which required data: https://xeinkauf.de/xrechnung/ustg (July 2025), recommended by the ministry.
// The labels are our reading of that table. A tax adviser has not confirmed them yet.

/**
 * `required`: data that the law requires is missing or wrong.
 * `check`: it depends on the invoice, for example if the data may be correct but is written the wrong way, or stands elsewhere.
 * `other`: nothing that the law requires.
 */
export type VatRelevance = "required" | "check" | "other"

// The first match wins.
const labels: ReadonlyArray<readonly [VatRelevance, RegExp]> = [
  // ---- VAT categories: 01 breakdown, 02-04 tax numbers, 05-07 rates, 08 taxable amount, 09 tax amount, 10 exemption reason ----
  // Taxes of the Canary Islands, Ceuta and Melilla, and Italian split payment: not German VAT.
  ["check", /^BR-(FXEXT-)?(AF|AG|IG|IP|B)-/],
  // The rules want more than German law does: also the buyer's number for reverse charge, and a VAT ID where a tax number is enough.
  ["check", /^BR-(AE|G|O)-0[234]$/],
  // A reason that is not allowed here. The rate and the amounts can still be right.
  ["check", /^BR-(S|Z)-10$/],
  ["check", /^BR-IC-12$/],
  ["required", /^BR-(FXEXT-)?(S|Z|E|AE|IC|G|O)-/],

  // ---- EN 16931 ----
  // Number, date, names, addresses, lines, quantity, amounts, item, allowances and charges, periods, VAT breakdown.
  ["required", /^BR-(02|03|06|07|08|10|13|16|18|19|22|24|25|29|30|31|32|36|37|41|43|45|46|47|48|56)$/],
  // Type, currency, countries, totals that follow from others, unit, prices, reasons, preceding invoice, place of delivery.
  ["check", /^BR-(04|05|09|11|12|14|20|23|26|27|33|38|42|44|53|55|57)$/],
  ["other", /^BR-(01|15|17|21|28|49|50|51|52|54|61|62|63|64|65)$/],
  ["required", /^BR-CL-(17|18)$/],
  ["check", /^BR-CL-(01|03|04|05|06|14|22|23)$/],
  ["other", /^BR-CL-\d\d$/],
  ["required", /^BR-(FXEXT-)?CO-(04|09|13|14|17|18)$/],
  ["required", /^BR-FXEXT-CO-32$/],
  ["other", /^BR-CO-(05|06|07|08|25)$/],
  ["check", /^BR-(FXEXT-)?CO-\d\d$/],
  // Too many decimals: the amount itself can be right. Bases, paid and rounding amounts are not required.
  ["other", /^BR-DEC-(02|06|16|17|18|25|28)$/],
  ["check", /^BR-DEC-\d\d$/],

  // ---- XRechnung ----
  // City and postcode of both parties, VAT rate, tax number, time of supply.
  ["required", /^BR-DE-(3|4|8|9|14|16|TMP-32)$/],
  // Type, Skonto as an agreed reduction, and the reference of a correction, which may also stand in a note.
  ["check", /^BR-DE-(17|18|26)$/],
  ["other", /^BR-(DE-|TMP-(2|4|5|CVD-01)$)/],
  ["check", /^BR-TMP-[367]$/],
  ["required", /^BR-DEX-03$/],
  ["check", /^BR-DEX-(02|09|15)$/],
  ["other", /^BR-DEX-\d\d$/],
  ["required", /^PEPPOL-EN16931-R(053|120)$/],
  ["other", /^PEPPOL-EN16931-R(001|010|020|041|042|044|061|101)$/],
  ["check", /^PEPPOL-EN16931-R\d{3}(-\d)?$/],

  // ---- ZUGFeRD EXTENDED ----
  ["required", /^BR-FXEXT-BR-(22|24)$/],
  ["check", /^BR-FXEXT-(01|08|12|13|14|BR-(23|26|38|44)|CII-DT-097a)$/],
  ["other", /^BR-FXEXT-(02|03|06|11|27|BR-54-[12])$/],
]

/**
 * Undefined for the syntax rules, unknown rules, and the national and general Peppol rules that only Peppol publishes:
 * nobody has looked at them, and the checker does not run them.
 */
export const vatRelevance = (ruleId: string): VatRelevance | undefined => labels.find(([, pattern]) => pattern.test(ruleId))?.[0]

/** What the mistakes of an invoice mean together. Mistakes without a label have to be checked. */
export const invoiceRelevance = (ruleIds: ReadonlyArray<string>): VatRelevance | undefined => {
  const found = ruleIds.map((id) => vatRelevance(id) ?? "check")
  return (["required", "check", "other"] as const).find((r) => found.includes(r))
}
