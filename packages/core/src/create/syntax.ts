// What one syntax cannot hold, or its official rules do not accept, although the other one does.
// The guide lists these cases (create.mdx, "Differences between UBL and CII").
import { type Issues, rateRule, vatEntries } from "./check.ts"
import { isCreditNote } from "./codes.ts"
import { exact, minus } from "./decimal.ts"
import { creditorIdOf, noteOf } from "./shared.ts"
import { lines } from "./tree.ts"
import { type Calculated, rateOf } from "./totals.ts"
import type { CoreInvoiceInput } from "./types.ts"

/** The rule rounds the rate to a whole number, and then expects no VAT for 0. In CII it leaves out L and M. */
const checkLowRates = (groups: Calculated["groups"], syntax: "ubl" | "cii", issues: Issues) => {
  for (const { category, rate, tax, path } of groups) {
    const ciiAccepts = category === "L" || category === "M"
    if (rate === "0" || minus(exact(rate), exact("0.5")).units >= 0n || (tax < 50n && tax >= -50n) || (syntax === "cii" && ciiAccepts)) continue
    issues.add([...path, "rate"], `The official ${ciiAccepts ? "UBL " : ""}rules only accept a rate below 0.5 % if its VAT is less than 0.50.${ciiAccepts ? " Use CII." : ""}`, "BR-CO-17")
  }
}

const checkUbl = (invoice: CoreInvoiceInput, { groups }: Calculated, issues: Issues) => {
  const { seller, payee, payment } = invoice

  // UBL has no element for the subject of a note: EN 16931 writes it as #REG#text.
  invoice.notes?.forEach((note, i) => {
    const { text, subjectCode } = noteOf(note)
    const read = /^[^#]*#([^#]*)#/.exec(lines(text))?.[1]
    if (subjectCode === undefined && read !== undefined && [...read].length === 3)
      issues.add(["notes", i, ...(typeof note === "string" ? [] : ["text"])], `UBL would read "#${read}#" as a subject code. Give the code as subjectCode, or write the text without the number signs.`, "BR-CL-08")
  })

  if (isCreditNote(invoice.typeCode) && invoice.dueDate !== undefined && !payment)
    issues.add(["payment"], "A UBL credit note states the due date with the payment instructions. Add them, or leave dueDate out.")

  // The rule for split payment tests every country in the document, also that of an item.
  if (vatEntries(invoice).some(({ vat }) => vat.category === "B"))
    invoice.lines.forEach(({ originCountry }, i) => {
      if (originCountry !== undefined && originCountry !== "IT") issues.add(["lines", i, "originCountry"], "With VAT category B, the official UBL rules only accept items from Italy. Use CII, or leave the country out.", "BR-B-01")
    })

  checkLowRates(groups, "ubl", issues)

  // The rule compares these without regard to what kind of name or identifier they are.
  if (!payee) return
  if (payee.name !== seller.name && payee.name === seller.tradingName)
    issues.add(["payee", "name"], "The official UBL rules do not accept a payee with the trading name of the seller. Use another name for one of them, or CII.", "BR-17")
  const sellerIds = [...(seller.identifiers ?? []).map((id) => id.value), creditorIdOf("seller", payment)]
  const clash = "The official UBL rules do not accept the same identifier for payee and seller, even with another scheme. Use another identifier, or CII."
  if (payee.identifier && sellerIds.includes(payee.identifier.value)) issues.add(["payee", "identifier"], clash, "BR-17")
  const payeeCreditorId = creditorIdOf("payee", payment)
  if (payeeCreditorId !== undefined && sellerIds.includes(payeeCreditorId)) issues.add(["payment", "creditorId"], clash, "BR-17")
}

const checkCii = (invoice: CoreInvoiceInput, { totals, groups }: Calculated, issues: Issues) => {
  const { seller, payee, taxCurrency } = invoice

  for (const party of ["seller", "buyer", "taxRepresentative"] as const)
    if (/^\s/.test(invoice[party]?.vatId ?? "")) issues.add([party, "vatId"], "The official CII rules do not accept a space before the VAT ID. Remove it.", "BR-CO-09")

  // The rules of EXTENDED accept everything below, and it holds several preceding invoices.
  if (issues.profile.isExtended) return

  checkLowRates(groups, "cii", issues)

  if ((invoice.precedingInvoices?.length ?? 0) > 1) issues.add(["precedingInvoices", 1], "CII holds one preceding invoice. Use UBL to refer to several.")

  // The CII rules want more than 0 for L.
  for (const { vat, path } of vatEntries(invoice))
    if (vat.category === "L" && rateOf(vat) === "0") issues.add([...path, "rate"], "The official CII rules do not accept rate 0 for category L. Use UBL.", rateRule("L", path[0]))

  // Here 0 only goes with 0 or more; the UBL rule also accepts it with a negative amount.
  if (taxCurrency && issues.rule("PEPPOL-EN16931-R055")) {
    const [converted, negative] = [exact(taxCurrency.vat).units, totals.vat.startsWith("-")]
    if ((negative && converted === 0n) || (totals.vat === "0.00" && converted < 0n))
      issues.add(["taxCurrency", "vat"], `The official CII rules do not accept ${taxCurrency.vat} beside a VAT total of ${totals.vat}: both must be negative, or neither. Use UBL.`, "PEPPOL-EN16931-R055")
  }

  if (payee?.registrationId && payee.registrationId.value === seller.registrationId?.value)
    issues.add(["payee", "registrationId"], "The official CII rules do not accept the same registration ID for payee and seller, even with another scheme. Use UBL, or leave it out.", "BR-17")
}

/** `invoice` must have passed the input checks. */
export const checkSyntax = (invoice: CoreInvoiceInput, calculated: Calculated, syntax: "ubl" | "cii", issues: Issues) => (syntax === "ubl" ? checkUbl : checkCii)(invoice, calculated, issues)
