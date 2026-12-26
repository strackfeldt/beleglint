// Broken input for Peppol invoices, and the field that the error must name, with the real rules of OpenPeppol.
// For errors that createInvoice finds itself, the rule that it names must fire, too.
import { createValidator } from "beleglint"
import { createInvoice, formatPath, InvoiceInputError, type InvoiceIssue, InvoiceRejectedError, type PeppolInvoiceInput } from "beleglint/create"
import { peppolRules } from "../../core/src/peppol-rules.ts"
import { profileOf } from "../../core/src/create/profiles.ts"
import { calculate } from "../../core/src/create/totals.ts"
import { Issues } from "../../core/src/create/check.ts"
import { serialise } from "../../core/src/create/tree.ts"
import { toUbl } from "../../core/src/create/ubl.ts"
import { directDebit, full, NATIONAL, peppol, peppolFull } from "../../core/test/helpers/invoices.ts"

/** A correct invoice from this country, to a buyer in the same or in Ireland. */
const from = (country: string, isDomestic = true): PeppolInvoiceInput => {
  const { seller, more } = NATIONAL.find((n) => n.seller.address.country === country)!
  const { taxNumber: _, ...buyer } = seller
  const invoice = { ...peppol, seller, buyer: isDomestic ? { ...buyer, name: "Buyer" } : peppol.buyer } as PeppolInvoiceInput
  return { ...invoice, ...more?.(invoice) } as PeppolInvoiceInput
}
/** A copy with one field replaced; undefined removes it. */
const set = (value: unknown, [key, ...rest]: ReadonlyArray<string>, to: unknown): unknown => {
  const copy = (Array.isArray(value) ? [...value] : { ...(value as object) }) as Record<string, unknown>
  if (rest.length) copy[key!] = set(copy[key!], rest, to)
  else if (to === undefined) delete copy[key!]
  else copy[key!] = to
  return copy
}

const GERMAN = peppolFull
const DEBIT = { ...GERMAN, payment: directDebit.payment }
const [DK, NO, SE, IT, NL, IS, SK, GR] = ["DK", "NO", "SE", "IT", "NL", "IS", "SK", "GR"].map((c) => from(c)) as [PeppolInvoiceInput, PeppolInvoiceInput, PeppolInvoiceInput, PeppolInvoiceInput, PeppolInvoiceInput, PeppolInvoiceInput, PeppolInvoiceInput, PeppolInvoiceInput]
const line = peppol.lines[0]!
const exempt = (exemptionCode: string) => [{ ...line, vat: { category: "Z" as const } }, { ...line, vat: { category: "E" as const, exemptionCode } }]

/** The invoice, what to change, the rule and the field that is named if it is not the changed one. `only`: a version that has the rule. */
const CASES: ReadonlyArray<readonly [invoice: PeppolInvoiceInput, field: string, value: unknown, ruleId: string, named?: string | undefined, only?: string]> = [
  [peppol, "seller.electronicAddress", undefined, "PEPPOL-EN16931-R020"],
  [peppol, "buyer.electronicAddress", undefined, "PEPPOL-EN16931-R010"],
  [peppol, "orderReference", undefined, "PEPPOL-EN16931-R003", "buyerReference"],
  [{ ...peppol, buyerReference: "x", salesOrderReference: "SO-1" }, "orderReference", undefined, "PEPPOL-EN16931-R008"],
  [peppol, "notes", ["a", "b"], "PEPPOL-EN16931-R002", "notes[1]"],
  [peppol, "typeCode", "130", "PEPPOL-EN16931-P0100"],
  [peppol, "typeCode", "261", "PEPPOL-EN16931-P0101"],
  [peppol, "typeCode", "384", "PEPPOL-EN16931-P0112"],
  [peppol, "businessProcess", "urn:example:process:1", "PEPPOL-EN16931-R007"],
  [peppol, "payment", { method: "other", code: "59" }, "PEPPOL-EN16931-R061", "payment.code"],
  [DEBIT, "payment.mandateId", undefined, "PEPPOL-EN16931-R061"],
  [peppol, "seller.electronicAddress.scheme", "EM", "PEPPOL-EN16931-CL008"],
  [peppol, "buyer.electronicAddress", { scheme: "0088", value: "4000001987654" }, "PEPPOL-COMMON-R040", "buyer.electronicAddress.value"],
  [GERMAN, "attachments.0.mimeType", "text/html", "PEPPOL-EN16931-CL001"],
  [GERMAN, "lines.0.charges.0.reasonCode", "ZZZZ", "PEPPOL-EN16931-CL003"],
  [GERMAN, "allowances.0.reasonCode", "1", "PEPPOL-EN16931-CL002"],
  [peppol, "currency", "XXY", "PEPPOL-EN16931-CL007"],
  [peppol, "lines", exempt("VATEX-EU-G"), "PEPPOL-EN16931-P0104", "lines[1].vat.exemptionCode"],
  [peppol, "lines", exempt("VATEX-EU-O"), "PEPPOL-EN16931-P0105", "lines[1].vat.exemptionCode"],
  [GERMAN, "payment", undefined, "DE-R-001"],
  [GERMAN, "seller.contact", undefined, "DE-R-002"],
  [GERMAN, "seller.address.city", undefined, "DE-R-003"],
  [GERMAN, "seller.address.postalCode", undefined, "DE-R-004"],
  [GERMAN, "seller.contact.name", undefined, "DE-R-005"],
  [GERMAN, "seller.contact.phone", undefined, "DE-R-006"],
  [GERMAN, "seller.contact.email", undefined, "DE-R-007"],
  [GERMAN, "seller.contact.phone", "1", "DE-R-027"],
  [GERMAN, "seller.contact.email", "x", "DE-R-028"],
  [GERMAN, "buyer.address.city", undefined, "DE-R-008"],
  [GERMAN, "buyer.address.postalCode", undefined, "DE-R-009"],
  [GERMAN, "delivery.address.city", undefined, "DE-R-010"],
  [GERMAN, "delivery.address.postalCode", undefined, "DE-R-011"],
  [GERMAN, "buyerReference", undefined, "DE-R-015"],
  [GERMAN, "typeCode", "82", "DE-R-017"],
  [GERMAN, "paymentTerms", "#SKONTO#", "DE-R-018"],
  [{ ...GERMAN, payment: { method: "transfer", iban: "DE02120300000000202051" } }, "payment.iban", "DE00", "DE-R-019"],
  [{ ...GERMAN, payment: { method: "transfer", iban: "DE02120300000000202051", furtherAccounts: [{ iban: "x" }] } }, "payment.furtherAccounts.0.iban", "DE00", "DE-R-019"],
  [DEBIT, "payment.debtorIban", "DE00", "DE-R-020"],
  [GERMAN, "attachments", [full.attachments![0], { ...full.attachments![0], id: "2" }], "DE-R-022"],
  [GERMAN, "precedingInvoices", undefined, "DE-R-026"],
  [DEBIT, "payment.creditorId", undefined, "DE-R-030"],
  [DEBIT, "payment.debtorIban", undefined, "DE-R-031"],
  [GERMAN, "attachments.1.url", "x", "DE-R-T02"],
  [DK, "seller.registrationId", undefined, "DK-R-002"],
  [DK, "seller.registrationId.scheme", "0198", "DK-R-014"],
  [DK, "buyer.registrationId.scheme", "0198", "DK-R-017"],
  [DK, "seller.identifiers", [{ value: "1", scheme: "0184" }, { value: "2" }], "DK-R-013", "seller.identifiers[1].scheme"],
  [{ ...DK, typeCode: "381" }, "lines", [{ ...line, quantity: -1 }], "DK-R-016", "typeCode"],
  [DK, "payment", { method: "transfer", code: "30", accountId: "1" }, "DK-R-005", "payment.code"],
  [DK, "payment.bic", undefined, "DK-R-006", "payment"],
  [DK, "payment", { method: "sepa-direct-debit", code: "49", mandateId: "1" }, "DK-R-007", "payment.debtorIban"],
  [DK, "payment", { method: "transfer", code: "50", accountId: "1234567" }, "DK-R-008", "payment.reference"],
  [DK, "payment", { method: "transfer", code: "50", accountId: "1234567", reference: "04#1" }, "DK-R-009", "payment.reference"],
  [DK, "payment", { method: "transfer", code: "93", accountId: "12345678" }, "DK-R-010", "payment.reference"],
  [DK, "payment", { method: "transfer", code: "93", accountId: "12345678", reference: "71#1" }, "DK-R-011", "payment.reference"],
  [DK, "lines.0.classifications", [{ code: "1", list: "TST", listVersion: "1" }], "DK-R-003"],
  [DK, "lines.0.charges", [{ reason: "x", reasonCode: "ZZZ", amount: 1 }], "DK-R-004", "lines[0].charges[0].reason"],
  [NO, "seller.vatId", "NO974760673", "NO-R-001"],
  [NO, "seller.taxNumber", undefined, "NO-R-002"],
  [IT, "seller.taxNumber", "1", "IT-R-001"],
  [IT, "seller.address.line1", undefined, "IT-R-002"],
  [IT, "seller.address.city", undefined, "IT-R-003"],
  [IT, "seller.address.postalCode", undefined, "IT-R-004"],
  [SE, "seller.vatId", "SE1", "SE-R-001"],
  [SE, "seller.vatId", "SE55603607930X", "SE-R-002"],
  [SE, "seller.registrationId", { value: "55603607X" }, "SE-R-003"],
  [SE, "seller.registrationId", { value: "1" }, "SE-R-004"],
  [SE, "seller.registrationId", { value: "5560360794" }, "SE-R-013"],
  [SE, "seller.taxNumber", "1", "SE-R-005"],
  [SE, "lines.0.vat.rate", 19, "SE-R-006"],
  [SE, "payment.accountId", "x", "SE-R-008"],
  [SE, "payment.code", "50", "SE-R-011"],
  [GR, "number", "1", "GR-R-001-1"],
  [GR, "seller.tradingName", undefined, "GR-R-002"],
  [GR, "seller.vatId", "EL1", "GR-R-003"],
  [GR, "attachments", undefined, "GR-R-004-1"],
  [GR, "attachments.0.id", "x", "GR-R-004-2"],
  [GR, "attachments.1.url", undefined, "GR-R-008-3"],
  [GR, "buyer.tradingName", undefined, "GR-R-005"],
  [GR, "seller.electronicAddress.value", "1", "GR-R-009"],
  [GR, "buyer.electronicAddress.value", "1", "GR-R-010"],
  [IS, "typeCode", "82", "IS-R-001"],
  [IS, "seller.registrationId", undefined, "IS-R-002"],
  [IS, "seller.address.line1", undefined, "IS-R-003", "seller.address"],
  [IS, "buyer.registrationId", undefined, "IS-R-004"],
  [IS, "buyer.address.line1", undefined, "IS-R-005", "buyer.address"],
  [IS, "payment", { method: "transfer", code: "42", accountId: "1" }, "IS-R-007", "payment"],
  [IS, "attachments", [{ id: "x", description: "EINDAGI" }], "IS-R-008"],
  [{ ...IS, attachments: [{ id: "2027-01-05", description: "EINDAGI" }] }, "dueDate", undefined, "IS-R-009"],
  [IS, "attachments", [{ id: "2027-01-01", description: "EINDAGI" }], "IS-R-010"],
  [{ ...NL, typeCode: "381" }, "precedingInvoices", undefined, "NL-R-001"],
  [NL, "seller.address.line1", undefined, "NL-R-002", "seller.address"],
  [NL, "seller.registrationId.scheme", "0007", "NL-R-003"],
  [NL, "buyer.address.line1", undefined, "NL-R-004", "buyer.address"],
  [NL, "buyer.registrationId.scheme", "0007", "NL-R-005"],
  [NL, "taxRepresentative", { name: "R", vatId: "NL123456789B01", address: { country: "NL" } }, "NL-R-006", "taxRepresentative.address"],
  [NL, "payment", undefined, "NL-R-007"],
  [NL, "payment", { method: "transfer", code: "42", accountId: "1" }, "NL-R-008", "payment.code"],
  [{ ...NL, buyerReference: "x", lines: [{ ...line, orderLineId: "1" }] }, "orderReference", undefined, "NL-R-009"],
  [SK, "precedingInvoices", undefined, "SK-R-001", undefined, "3.1.0"],
  [SK, "seller.address.line1", undefined, "SK-R-002", undefined, "3.1.0"],
  [SK, "seller.address.city", undefined, "SK-R-003", undefined, "3.1.0"],
  [SK, "seller.address.postalCode", undefined, "SK-R-004", undefined, "3.1.0"],
  [SK, "buyer.address.line1", undefined, "SK-R-005", undefined, "3.1.0"],
  [SK, "buyer.address.city", undefined, "SK-R-006", undefined, "3.1.0"],
  [SK, "buyer.address.postalCode", undefined, "SK-R-007", undefined, "3.1.0"],
]

export const wrongFields = async (version: string, sch: Uint8Array): Promise<{ readonly total: number; readonly failures: string[] }> => {
  const validator = createValidator({ customRuleSets: await peppolRules(sch) })
  const failures: string[] = []
  const cases = CASES.filter(([, , , , , only]) => only === undefined || only === version)
  for (const [invoice, field, value, ruleId, named = formatPath(field.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p)))] of cases) {
    const input = set(invoice, field.split("."), value) as PeppolInvoiceInput
    let issues: ReadonlyArray<InvoiceIssue>
    try {
      ;({ issues } = await createInvoice(input, { syntax: "ubl", profile: "peppol", validator }))
    } catch (e) {
      if (!(e instanceof InvoiceInputError || e instanceof InvoiceRejectedError)) throw e
      issues = e.issues
    }
    const found = issues.filter((i) => i.ruleId === ruleId)
    if (!found.some((i) => i.exact && formatPath(i.path) === named)) failures.push(`${version} ${ruleId}: expected ${named}, got ${found.map((i) => formatPath(i.path)).join(", ") || `only ${issues.map((i) => i.ruleId).join(", ") || "nothing"}`}`)
    if (found[0]?.source !== "input") continue
    const profile = profileOf("peppol")
    const { root, namespaces } = toUbl(input, calculate(input, new Issues(profile)), profile)
    const report = await validator.validate(serialise(root, namespaces).xml)
    if (!report.findings.some((f) => f.ruleId === ruleId)) failures.push(`${version} ${ruleId}: named for the input, but the rule does not fire`)
  }
  return { total: cases.length, failures }
}
