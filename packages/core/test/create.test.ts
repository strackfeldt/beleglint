import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { calculateTotals, createInvoice, formatPath, InvoiceInputError, type InvoiceInput, type InvoiceIssue, InvoiceRejectedError } from "../src/create.ts"
import { defaultRuleSource } from "#default-rules"
import * as Beleglint from "../src/effect.ts"
import { parseXmlDocument, type Element } from "../src/xml.ts"
import { cash, directDebit, full, minimal, randomInvoice } from "./helpers/invoices.ts"

const SYNTAXES = ["ubl", "cii"] as const

type Path = ReadonlyArray<string | number>
/** A copy of `value` with one field replaced; undefined removes it. */
const set = (value: any, path: Path, to: unknown): any => {
  const [key, ...rest] = path
  const copy = Array.isArray(value) ? [...value] : { ...value }
  copy[key!] = rest.length ? set(copy[key!], rest, to) : to
  return copy
}
const parse = (path: string): Path => path.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p))

const inputIssues = (input: unknown): ReadonlyArray<InvoiceIssue> => {
  try {
    calculateTotals(input as InvoiceInput)
  } catch (error) {
    if (error instanceof InvoiceInputError) return error.issues
    throw error
  }
  return []
}
const brief = (issues: ReadonlyArray<InvoiceIssue>) => issues.map((i) => `${formatPath(i.path)} ${i.ruleId ?? "-"}`)

describe("createInvoice()", () => {
  for (const syntax of SYNTAXES)
    it.each([
      ["minimal", minimal],
      ["full", full],
      ["direct debit", directDebit],
      ["cash", cash],
    ])(`writes a valid ${syntax} invoice and credit note: %s`, async (_, input) => {
      for (const typeCode of [input.typeCode ?? "380", "381"] as const) {
        const { report, issues } = await createInvoice({ ...input, typeCode }, { syntax })
        expect(report).toMatchObject({ valid: true, complete: true, ruleSet: { id: `xrechnung-${syntax === "cii" ? "cii" : typeCode === "381" ? "ubl-creditnote" : "ubl-invoice"}` } })
        expect(issues).toEqual([])
      }
    })

  // The conformance harness checks more of these, also with KoSIT.
  it("writes valid invoices from random input", async () => {
    for (let seed = 1; seed <= 20; seed++) for (const syntax of SYNTAXES) await createInvoice(randomInvoice(seed), { syntax })
  }, 30_000)

  it("skips the rules with validate: false", async () => {
    const created = await createInvoice(minimal, { syntax: "ubl", validate: false })
    expect(created.report).toBeUndefined()
    expect(created.xml).toBe((await createInvoice(minimal, { syntax: "ubl" })).xml)
  })

  it("rejects a report that is not complete", async () => {
    const { report } = await createInvoice(minimal, { syntax: "ubl" })
    const validator = { validate: async () => ({ ...report!, complete: false }) }
    await expect(createInvoice(minimal, { syntax: "ubl", validator })).rejects.toBeInstanceOf(InvoiceRejectedError)
  })

  it("asks for the syntax", async () => {
    await expect(createInvoice(minimal, undefined as never)).rejects.toThrow(/syntax/)
  })

  it("keeps text as it is", async () => {
    const note = 'a < b & "c" > d\n  Zeile 2 ]]> \u{1F600}'
    for (const syntax of SYNTAXES) {
      const { xml } = await createInvoice({ ...minimal, notes: [note] }, { syntax })
      expect(read(xml, syntax === "ubl" ? "Note" : "ExchangedDocument/IncludedNote/Content")).toBe(note)
    }
  })
})

// ---------------------------------------------------------------------------------------------

/** Text at a path of local names, e.g. "InvoiceLine[2]/Price/PriceAmount/@currencyID". */
const read = (xml: string, path: string): string | undefined => {
  let element: Element | undefined = parseXmlDocument(xml).documentElement!
  for (const step of path.split("/")) {
    if (step.startsWith("@")) return element.getAttribute(step.slice(1)) ?? undefined
    const [, name, index] = /^(\w+)(?:\[(\d+)\])?$/.exec(step)!
    element = element.children.filter((c) => c.localName === name)[Number(index ?? 1) - 1]
    if (!element) return undefined
  }
  return element.textContent!
}

const A = "SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement"
const D = "SupplyChainTradeTransaction/ApplicableHeaderTradeDelivery"
const S = "SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement"
const L = "SupplyChainTradeTransaction/IncludedSupplyChainTradeLineItem"
const SP = "AccountingSupplierParty/Party"
const BP = "AccountingCustomerParty/Party"

const addressFields = (field: string, ubl: string, cii: string): Array<[string, string, string]> => [
  [`${field}.line1`, `${ubl}/StreetName`, `${cii}/LineOne`],
  [`${field}.line2`, `${ubl}/AdditionalStreetName`, `${cii}/LineTwo`],
  [`${field}.line3`, `${ubl}/AddressLine/Line`, `${cii}/LineThree`],
  [`${field}.postalCode`, `${ubl}/PostalZone`, `${cii}/PostcodeCode`],
  [`${field}.city`, `${ubl}/CityName`, `${cii}/CityName`],
  [`${field}.subdivision`, `${ubl}/CountrySubentity`, `${cii}/CountrySubDivisionName`],
  [`${field}.country`, `${ubl}/Country/IdentificationCode`, `${cii}/CountryID`],
]
const partyFields = (field: string, ubl: string, cii: string): Array<[string, string, string]> => [
  [`${field}.name`, `${ubl}/PartyLegalEntity/RegistrationName`, `${cii}/Name`],
  [`${field}.tradingName`, `${ubl}/PartyName/Name`, `${cii}/SpecifiedLegalOrganization/TradingBusinessName`],
  [`${field}.vatId`, `${ubl}/PartyTaxScheme/CompanyID`, `${cii}/SpecifiedTaxRegistration/ID`],
  [`${field}.registrationId.value`, `${ubl}/PartyLegalEntity/CompanyID`, `${cii}/SpecifiedLegalOrganization/ID`],
  [`${field}.registrationId.scheme`, `${ubl}/PartyLegalEntity/CompanyID/@schemeID`, `${cii}/SpecifiedLegalOrganization/ID/@schemeID`],
  [`${field}.electronicAddress.value`, `${ubl}/EndpointID`, `${cii}/URIUniversalCommunication/URIID`],
  [`${field}.electronicAddress.scheme`, `${ubl}/EndpointID/@schemeID`, `${cii}/URIUniversalCommunication/URIID/@schemeID`],
  [`${field}.contact.name`, `${ubl}/Contact/Name`, `${cii}/DefinedTradeContact/PersonName`],
  [`${field}.contact.phone`, `${ubl}/Contact/Telephone`, `${cii}/DefinedTradeContact/TelephoneUniversalCommunication/CompleteNumber`],
  [`${field}.contact.email`, `${ubl}/Contact/ElectronicMail`, `${cii}/DefinedTradeContact/EmailURIUniversalCommunication/URIID`],
  ...addressFields(`${field}.address`, `${ubl}/PostalAddress`, `${cii}/PostalTradeAddress`),
]
const adjustmentFields = (field: string, ubl: string, cii: string): Array<[string, string, string]> => [
  [`${field}.reason`, `${ubl}/AllowanceChargeReason`, `${cii}/Reason`],
  [`${field}.reasonCode`, `${ubl}/AllowanceChargeReasonCode`, `${cii}/ReasonCode`],
]

/** Where EN 16931 puts each field, written down independently of the writers. */
const FULL_FIELDS: ReadonlyArray<readonly [field: string, ubl: string, cii: string]> = [
  ["number", "ID", "ExchangedDocument/ID"],
  ["issueDate", "IssueDate", "ExchangedDocument/IssueDateTime/DateTimeString"],
  ["typeCode", "InvoiceTypeCode", "ExchangedDocument/TypeCode"],
  ["currency", "DocumentCurrencyCode", `${S}/InvoiceCurrencyCode`],
  ["buyerReference", "BuyerReference", `${A}/BuyerReference`],
  ["dueDate", "DueDate", `${S}/SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString`],
  ["paymentTerms", "PaymentTerms/Note", `${S}/SpecifiedTradePaymentTerms/Description`],
  ["notes.0", "Note", "ExchangedDocument/IncludedNote/Content"],
  ["notes.1", "Note[2]", "ExchangedDocument/IncludedNote[2]/Content"],
  ["orderReference", "OrderReference/ID", `${A}/BuyerOrderReferencedDocument/IssuerAssignedID`],
  ["contractReference", "ContractDocumentReference/ID", `${A}/ContractReferencedDocument/IssuerAssignedID`],
  ["projectReference", "ProjectReference/ID", `${A}/SpecifiedProcuringProject/ID`],
  ["precedingInvoices.0.number", "BillingReference/InvoiceDocumentReference/ID", `${S}/InvoiceReferencedDocument/IssuerAssignedID`],
  ["precedingInvoices.0.issueDate", "BillingReference/InvoiceDocumentReference/IssueDate", `${S}/InvoiceReferencedDocument/FormattedIssueDateTime/DateTimeString`],
  ...partyFields("seller", SP, `${A}/SellerTradeParty`),
  ["seller.taxNumber", `${SP}/PartyTaxScheme[2]/CompanyID`, `${A}/SellerTradeParty/SpecifiedTaxRegistration[2]/ID`],
  ["seller.legalInfo", `${SP}/PartyLegalEntity/CompanyLegalForm`, `${A}/SellerTradeParty/Description`],
  ["seller.identifiers.0.value", `${SP}/PartyIdentification/ID`, `${A}/SellerTradeParty/ID`],
  ["seller.identifiers.1.value", `${SP}/PartyIdentification[2]/ID`, `${A}/SellerTradeParty/GlobalID`],
  ["seller.identifiers.1.scheme", `${SP}/PartyIdentification[2]/ID/@schemeID`, `${A}/SellerTradeParty/GlobalID/@schemeID`],
  ...partyFields("buyer", BP, `${A}/BuyerTradeParty`),
  ["buyer.identifier.value", `${BP}/PartyIdentification/ID`, `${A}/BuyerTradeParty/GlobalID`],
  ["buyer.identifier.scheme", `${BP}/PartyIdentification/ID/@schemeID`, `${A}/BuyerTradeParty/GlobalID/@schemeID`],
  ["delivery.date", "Delivery/ActualDeliveryDate", `${D}/ActualDeliverySupplyChainEvent/OccurrenceDateTime/DateTimeString`],
  ["delivery.name", "Delivery/DeliveryParty/PartyName/Name", `${D}/ShipToTradeParty/Name`],
  ...addressFields("delivery.address", "Delivery/DeliveryLocation/Address", `${D}/ShipToTradeParty/PostalTradeAddress`),
  ["period.start", "InvoicePeriod/StartDate", `${S}/BillingSpecifiedPeriod/StartDateTime/DateTimeString`],
  ["period.end", "InvoicePeriod/EndDate", `${S}/BillingSpecifiedPeriod/EndDateTime/DateTimeString`],
  ["payment.code", "PaymentMeans/PaymentMeansCode", `${S}/SpecifiedTradeSettlementPaymentMeans/TypeCode`],
  ["payment.iban", "PaymentMeans/PayeeFinancialAccount/ID", `${S}/SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID`],
  ["payment.bic", "PaymentMeans/PayeeFinancialAccount/FinancialInstitutionBranch/ID", `${S}/SpecifiedTradeSettlementPaymentMeans/PayeeSpecifiedCreditorFinancialInstitution/BICID`],
  ["payment.accountName", "PaymentMeans/PayeeFinancialAccount/Name", `${S}/SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/AccountName`],
  ["payment.reference", "PaymentMeans/PaymentID", `${S}/PaymentReference`],
  ["lines.0.id", "InvoiceLine/ID", `${L}/AssociatedDocumentLineDocument/LineID`],
  ["lines.0.name", "InvoiceLine/Item/Name", `${L}/SpecifiedTradeProduct/Name`],
  ["lines.0.description", "InvoiceLine/Item/Description", `${L}/SpecifiedTradeProduct/Description`],
  ["lines.0.quantity", "InvoiceLine/InvoicedQuantity", `${L}/SpecifiedLineTradeDelivery/BilledQuantity`],
  ["lines.0.unit", "InvoiceLine/InvoicedQuantity/@unitCode", `${L}/SpecifiedLineTradeDelivery/BilledQuantity/@unitCode`],
  ["lines.0.unitPrice", "InvoiceLine/Price/PriceAmount", `${L}/SpecifiedLineTradeAgreement/NetPriceProductTradePrice/ChargeAmount`],
  ["lines.0.priceBaseQuantity", "InvoiceLine/Price/BaseQuantity", `${L}/SpecifiedLineTradeAgreement/NetPriceProductTradePrice/BasisQuantity`],
  ["lines.0.period.start", "InvoiceLine/InvoicePeriod/StartDate", `${L}/SpecifiedLineTradeSettlement/BillingSpecifiedPeriod/StartDateTime/DateTimeString`],
  ["lines.0.period.end", "InvoiceLine/InvoicePeriod/EndDate", `${L}/SpecifiedLineTradeSettlement/BillingSpecifiedPeriod/EndDateTime/DateTimeString`],
  ["lines.0.note", "InvoiceLine/Note", `${L}/AssociatedDocumentLineDocument/IncludedNote/Content`],
  ["lines.0.sellerItemId", "InvoiceLine/Item/SellersItemIdentification/ID", `${L}/SpecifiedTradeProduct/SellerAssignedID`],
  ["lines.0.buyerItemId", "InvoiceLine/Item/BuyersItemIdentification/ID", `${L}/SpecifiedTradeProduct/BuyerAssignedID`],
  ["lines.0.orderLineId", "InvoiceLine/OrderLineReference/LineID", `${L}/SpecifiedLineTradeAgreement/BuyerOrderReferencedDocument/LineID`],
  ["lines.0.vat.category", "InvoiceLine/Item/ClassifiedTaxCategory/ID", `${L}/SpecifiedLineTradeSettlement/ApplicableTradeTax/CategoryCode`],
  ["lines.0.vat.rate", "InvoiceLine/Item/ClassifiedTaxCategory/Percent", `${L}/SpecifiedLineTradeSettlement/ApplicableTradeTax/RateApplicablePercent`],
  ...adjustmentFields("lines.0.allowances.0", "InvoiceLine/AllowanceCharge", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge`),
  ["lines.0.allowances.0.percent", "InvoiceLine/AllowanceCharge/MultiplierFactorNumeric", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge/CalculationPercent`],
  ["lines.0.allowances.0.baseAmount", "InvoiceLine/AllowanceCharge/BaseAmount", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge/BasisAmount`],
  ["lines.0.allowances.1.reason", "InvoiceLine/AllowanceCharge[2]/AllowanceChargeReason", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[2]/Reason`],
  ["lines.0.allowances.1.amount", "InvoiceLine/AllowanceCharge[2]/Amount", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[2]/ActualAmount`],
  ...adjustmentFields("lines.0.charges.0", "InvoiceLine/AllowanceCharge[3]", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[3]`),
  ["lines.0.charges.0.amount", "InvoiceLine/AllowanceCharge[3]/Amount", `${L}/SpecifiedLineTradeSettlement/SpecifiedTradeAllowanceCharge[3]/ActualAmount`],
  ["lines.1.vat.rate", "TaxTotal/TaxSubtotal[2]/TaxCategory/Percent", `${S}/ApplicableTradeTax[2]/RateApplicablePercent`],
  ["lines.2.vat.category", "TaxTotal/TaxSubtotal[3]/TaxCategory/ID", `${S}/ApplicableTradeTax[3]/CategoryCode`],
  ["lines.2.vat.exemptionReason", "TaxTotal/TaxSubtotal[3]/TaxCategory/TaxExemptionReason", `${S}/ApplicableTradeTax[3]/ExemptionReason`],
  ["lines.2.vat.exemptionCode", "TaxTotal/TaxSubtotal[3]/TaxCategory/TaxExemptionReasonCode", `${S}/ApplicableTradeTax[3]/ExemptionReasonCode`],
  ...adjustmentFields("allowances.0", "AllowanceCharge", `${S}/SpecifiedTradeAllowanceCharge`),
  ["allowances.0.percent", "AllowanceCharge/MultiplierFactorNumeric", `${S}/SpecifiedTradeAllowanceCharge/CalculationPercent`],
  ["allowances.0.baseAmount", "AllowanceCharge/BaseAmount", `${S}/SpecifiedTradeAllowanceCharge/BasisAmount`],
  ["allowances.0.vat.category", "AllowanceCharge/TaxCategory/ID", `${S}/SpecifiedTradeAllowanceCharge/CategoryTradeTax/CategoryCode`],
  ["allowances.0.vat.rate", "AllowanceCharge/TaxCategory/Percent", `${S}/SpecifiedTradeAllowanceCharge/CategoryTradeTax/RateApplicablePercent`],
  ...adjustmentFields("charges.0", "AllowanceCharge[2]", `${S}/SpecifiedTradeAllowanceCharge[2]`),
  ["charges.0.amount", "AllowanceCharge[2]/Amount", `${S}/SpecifiedTradeAllowanceCharge[2]/ActualAmount`],
  ["charges.0.vat.category", "AllowanceCharge[2]/TaxCategory/ID", `${S}/SpecifiedTradeAllowanceCharge[2]/CategoryTradeTax/CategoryCode`],
  ["charges.0.vat.rate", "AllowanceCharge[2]/TaxCategory/Percent", `${S}/SpecifiedTradeAllowanceCharge[2]/CategoryTradeTax/RateApplicablePercent`],
  ["prepaidAmount", "LegalMonetaryTotal/PrepaidAmount", `${S}/SpecifiedTradeSettlementHeaderMonetarySummation/TotalPrepaidAmount`],
  ["roundingAmount", "LegalMonetaryTotal/PayableRoundingAmount", `${S}/SpecifiedTradeSettlementHeaderMonetarySummation/RoundingAmount`],
  ["attachments.0.id", "AdditionalDocumentReference/ID", `${A}/AdditionalReferencedDocument/IssuerAssignedID`],
  ["attachments.0.description", "AdditionalDocumentReference/DocumentDescription", `${A}/AdditionalReferencedDocument/Name`],
  ["attachments.0.filename", "AdditionalDocumentReference/Attachment/EmbeddedDocumentBinaryObject/@filename", `${A}/AdditionalReferencedDocument/AttachmentBinaryObject/@filename`],
  ["attachments.0.mimeType", "AdditionalDocumentReference/Attachment/EmbeddedDocumentBinaryObject/@mimeCode", `${A}/AdditionalReferencedDocument/AttachmentBinaryObject/@mimeCode`],
  ["attachments.0.content", "AdditionalDocumentReference/Attachment/EmbeddedDocumentBinaryObject", `${A}/AdditionalReferencedDocument/AttachmentBinaryObject`],
]

const get = (value: any, path: Path): unknown => path.reduce((v, key) => v?.[key], value)
const leaves = (value: unknown, path: Path = []): Path[] =>
  typeof value === "object" && value !== null && !(value instanceof Uint8Array) ? Object.entries(value).flatMap(([k, v]) => leaves(v, [...path, Array.isArray(value) ? Number(k) : k])) : [path]

describe("fields", () => {
  const written = async (input: InvoiceInput, syntax: "ubl" | "cii", field: string, at: string) => {
    const { xml } = await createInvoice(input, { syntax, validate: false })
    const value = get(input, parse(field))
    const expected = value instanceof Uint8Array ? Buffer.from(value).toString("base64") : syntax === "cii" && /^\d{4}-\d\d-\d\d$/.test(String(value)) ? String(value).replaceAll("-", "") : String(value)
    const actual = read(xml, at)
    // 19 and "19.00" are the same number.
    return typeof value !== "object" && /rate|percent|amount/i.test(field) ? [Number(actual), Number(expected)] : [actual, expected]
  }

  it.each(FULL_FIELDS)("writes %s", async (field, ubl, cii) => {
    for (const [syntax, at] of [["ubl", ubl], ["cii", cii]] as const) {
      const [actual, expected] = await written(full, syntax, field, at)
      expect(actual, `${syntax} ${at}`).toEqual(expected)
    }
  })

  it("covers every field of the full invoice", () => {
    // Lines 2 and 3 only repeat fields of line 1.
    // The payment method has no element of its own; the code says it.
    const covered = new Set(["payment.method", ...FULL_FIELDS.map(([field]) => field.replace(/^lines\.\d/, "lines"))])
    expect(leaves(full).map((p) => p.join(".").replace(/^lines\.\d/, "lines")).filter((f) => !covered.has(f))).toEqual([])
  })

  it.each<[InvoiceInput, string, string, string]>([
    [directDebit, "payment.mandateId", "PaymentMeans/PaymentMandate/ID", `${S}/SpecifiedTradePaymentTerms/DirectDebitMandateID`],
    [directDebit, "payment.creditorId", `${SP}/PartyIdentification/ID`, `${S}/CreditorReferenceID`],
    [directDebit, "payment.debtorIban", "PaymentMeans/PaymentMandate/PayerFinancialAccount/ID", `${S}/SpecifiedTradeSettlementPaymentMeans/PayerPartyDebtorFinancialAccount/IBANID`],
    [directDebit, "payment.reference", "PaymentMeans/PaymentID", `${S}/PaymentReference`],
    [cash, "payment.code", "PaymentMeans/PaymentMeansCode", `${S}/SpecifiedTradeSettlementPaymentMeans/TypeCode`],
    [cash, "payment.text", "PaymentMeans/PaymentMeansCode/@name", `${S}/SpecifiedTradeSettlementPaymentMeans/Information`],
    // Fields with another place in a UBL credit note.
    [{ ...full, typeCode: "381" }, "dueDate", "PaymentMeans/PaymentDueDate", `${S}/SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString`],
    [{ ...full, typeCode: "381" }, "projectReference", "AdditionalDocumentReference/ID", `${A}/SpecifiedProcuringProject/ID`],
    [{ ...full, typeCode: "381" }, "lines.0.quantity", "CreditNoteLine/CreditedQuantity", `${L}/SpecifiedLineTradeDelivery/BilledQuantity`],
  ])("writes the fields of other payments and credit notes (%#)", async (input, field, ubl, cii) => {
    for (const [syntax, at] of [["ubl", ubl], ["cii", cii]] as const) {
      const [actual, expected] = await written(input, syntax, field, at)
      expect(actual, `${syntax} ${at}`).toEqual(expected)
    }
  })
})

// ---------------------------------------------------------------------------------------------

describe("calculateTotals()", () => {
  const line = (over: object) => ({ ...minimal.lines[0]!, ...over })
  const totals = (over: object) => calculateTotals({ ...minimal, ...over })

  it("does not suffer from binary fractions", () => {
    // 1.005 × 100 is 100.49999999999999 with floats.
    expect(totals({ lines: [line({ quantity: 1, unitPrice: 1.005 })] }).net).toBe("1.01")
    expect(totals({ lines: [line({ quantity: 3, unitPrice: 0.1 }), line({ quantity: 1, unitPrice: "1.10" })] }).net).toBe("1.40")
  })

  it("rounds half away from zero, so a correction mirrors its invoice", () => {
    expect(totals({ lines: [line({ quantity: 1, unitPrice: "0.125" })] }).net).toBe("0.13")
    expect(totals({ lines: [line({ quantity: -1, unitPrice: "0.125" })] }).net).toBe("-0.13")
  })

  it("rounds VAT once for each rate, not for each line", () => {
    const three = Array.from({ length: 3 }, () => line({ quantity: 1, unitPrice: "0.13" }))
    expect(totals({ lines: three })).toMatchObject({ net: "0.39", vat: "0.07" }) // by line: 3 × 0.02 = 0.06
  })

  it("groups 19 and 19.00, and keeps categories with the same rate apart", () => {
    const vat = (v: object) => line({ quantity: 1, unitPrice: 10, vat: v })
    const { vatBreakdown } = totals({ lines: [vat({ category: "S", rate: 19 }), vat({ category: "S", rate: "19.00" }), vat({ category: "Z" }), vat({ category: "E", exemptionReason: "x" })] })
    expect(vatBreakdown.map((g) => [g.category, g.rate, g.taxable])).toEqual([["S", "19", "20.00"], ["Z", "0", "10.00"], ["E", "0", "10.00"]])
  })

  it("fills in the exemption unless the caller gives one", () => {
    const buyer = { ...minimal.buyer, vatId: "FR12345678901" }
    const vat = (v: object) => line({ vat: { category: "AE", ...v } })
    expect(totals({ buyer, lines: [vat({})] }).vatBreakdown[0]).toMatchObject({ exemptionReason: "Steuerschuldnerschaft des Leistungsempfängers", exemptionCode: "VATEX-EU-AE" })
    expect(totals({ buyer, lines: [vat({}), vat({ exemptionReason: "Reverse charge" })] }).vatBreakdown[0]).toMatchObject({ exemptionReason: "Reverse charge" })
  })

  it("agrees with a calculation in fractions", () => {
    type Fraction = [bigint, bigint]
    const fraction = (v: string | number): Fraction => {
      const [whole, part = ""] = String(v).split(".")
      return [BigInt(whole + part), 10n ** BigInt(part.length)]
    }
    const times = ([a, b]: Fraction, [c, d]: Fraction): Fraction => [a * c, b * d]
    const over = ([a, b]: Fraction, [c, d]: Fraction): Fraction => [a * d, b * c]
    const round = ([n, d]: Fraction): bigint => {
      const size = ((n < 0n ? -n : n) * 200n + d) / (2n * d)
      return n < 0n ? -size : size
    }
    const adjust = (list: ReadonlyArray<any> = []) => list.map((a) => (a.amount !== undefined ? round(fraction(a.amount)) : round(over(times(fraction(a.baseAmount), fraction(a.percent)), [100n, 1n]))))
    const add = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n)
    const cents = (s: string) => BigInt(s.replace(".", ""))
    for (let seed = 1; seed <= 500; seed++) {
      const invoice = randomInvoice(seed)
      const nets = invoice.lines.map((l) => round(over(times(fraction(l.quantity), fraction(l.unitPrice)), fraction(l.priceBaseQuantity ?? 1))) - add(adjust(l.allowances)) + add(adjust(l.charges)))
      const bases = new Map<string, bigint>()
      const put = (vat: any, amount: bigint) => bases.set(`${vat.category}${Number(vat.rate ?? 0)}`, (bases.get(`${vat.category}${Number(vat.rate ?? 0)}`) ?? 0n) + amount)
      invoice.lines.forEach((l, i) => put(l.vat, nets[i]!))
      const [allowances, charges] = [adjust(invoice.allowances), adjust(invoice.charges)]
      invoice.allowances?.forEach((a, i) => put(a.vat, -allowances[i]!))
      invoice.charges?.forEach((c, i) => put(c.vat, charges[i]!))
      const vat = add([...bases].map(([key, base]) => round(over(times([base, 100n], fraction(key.replace(/^\D+/, ""))), [100n, 1n]))))
      const net = add(nets) - add(allowances) + add(charges)
      const due = net + vat - round(fraction(invoice.prepaidAmount ?? 0)) + round(fraction(invoice.roundingAmount ?? 0))
      const actual = calculateTotals(invoice)
      expect([actual.net, actual.vat, actual.due].map(cents), `seed ${seed}`).toEqual([net, vat, due])
      expect(actual.lines.map((l) => cents(l.net))).toEqual(nets)
    }
  })

  it("rejects expected totals that differ by a cent", () => {
    expect(totals({ expectedTotals: { net: 1140, vat: "216.60", gross: "1356.6", due: "1356.60" } }).vat).toBe("216.60")
    const issues = inputIssues({ ...minimal, expectedTotals: { vat: "216.61" } })
    expect(issues).toEqual([{ path: ["expectedTotals", "vat"], exact: true, source: "totals", severity: "error", message: "Expected 216.61, but the invoice adds up to 216.60 (S 19 % of 1140.00 = 216.60)." }])
  })
})

// ---------------------------------------------------------------------------------------------

describe("input checks", () => {
  // [base, field to change, new value, expected issues]
  const AE = { category: "AE" }
  const K = { category: "K" }
  const O = { category: "O" }
  const { vatId: _, ...sellerWithoutVat } = minimal.seller
  const registered = { ...sellerWithoutVat, registrationId: { value: "HRB 1" } }
  const cases: Array<[InvoiceInput, string, unknown, string[]]> = [
    [minimal, "buyerReference", undefined, ["buyerReference BR-DE-15"]],
    [minimal, "buyerReference", " ", ["buyerReference PEPPOL-EN16931-R008"]],
    [minimal, "number", 42, ["number -"]],
    [minimal, "notes", ["a\u0000b"], ["notes[0] -"]],
    [minimal, "notes", ["a\ud800"], ["notes[0] -"]],
    [minimal, "issueDate", new Date(0), ["issueDate -"]],
    [minimal, "issueDate", "2026-02-30", ["issueDate -"]],
    [minimal, "discount", 5, ["discount -"]],
    [minimal, "toString", 5, ["toString -"]],
    [minimal, "seller.address.zip", "10115", ["seller.address.zip -"]],
    [minimal, "seller.address.city", undefined, ["seller.address.city BR-DE-3"]],
    [minimal, "buyer.address.postalCode", undefined, ["buyer.address.postalCode BR-DE-9"]],
    [minimal, "buyer.address.country", "Germany", ["buyer.address.country -"]],
    [minimal, "seller.contact", undefined, ["seller.contact BR-DE-2"]],
    [minimal, "seller.contact.phone", undefined, ["seller.contact.phone BR-DE-6"]],
    [minimal, "buyer.contact", {}, ["buyer.contact -"]],
    [minimal, "buyer.electronicAddress", undefined, ["buyer.electronicAddress PEPPOL-EN16931-R010"]],
    [minimal, "payment", undefined, ["payment BR-DE-1"]],
    [minimal, "payment.method", "paypal", ["payment.method -"]],
    [minimal, "payment.iban", undefined, ["payment.iban BR-DE-23-a"]],
    [directDebit, "payment.mandateId", undefined, ["payment.mandateId PEPPOL-EN16931-R061"]],
    [cash, "payment.code", "58", ["payment.code BR-DE-23-a"]],
    [cash, "payment.code", "48", ["payment.code BR-DE-24-a"]],
    [minimal, "lines", [], ["lines BR-16"]],
    [minimal, "lines", {}, ["lines -"]],
    [minimal, "lines.0.unit", undefined, ["lines[0].unit BR-23"]],
    [minimal, "lines.0.quantity", "1,5", ["lines[0].quantity -"]],
    [minimal, "lines.0.quantity", Number.NaN, ["lines[0].quantity -"]],
    [minimal, "lines.0.quantity", 1e21, ["lines[0].quantity -"]],
    [minimal, "lines.0.unitPrice", -1, ["lines[0].unitPrice BR-27"]],
    [minimal, "lines.0.priceBaseQuantity", 0, ["lines[0].priceBaseQuantity PEPPOL-EN16931-R121"]],
    [minimal, "lines.0.vat", undefined, ["lines[0].vat BR-CO-04"]],
    [minimal, "lines.0.vat", { category: "X" }, ["lines[0].vat.category -"]],
    [minimal, "lines.0.vat", { category: "S" }, ["lines[0].vat.rate -"]],
    [minimal, "lines.0.vat", { category: "S", rate: 0 }, ["lines[0].vat.rate BR-S-05"]],
    [minimal, "lines.0.vat", { category: "Z", rate: 0 }, ["lines[0].vat.rate -"]],
    [minimal, "lines.0.vat", { category: "E" }, ["lines[0].vat.exemptionReason BR-E-10"]],
    [minimal, "lines.0.allowances", [{ reason: "x", amount: 0.1 + 0.2 }], ["lines[0].allowances[0].amount -"]],
    [minimal, "lines.0.allowances", [{ reason: "x", amount: "1.500" }], []],
    [minimal, "lines.0.allowances", [{ amount: 1 }], ["lines[0].allowances[0].reason BR-42"]],
    [minimal, "lines.0.allowances", [{ reason: "x", percent: 5 }], ["lines[0].allowances[0].baseAmount PEPPOL-EN16931-R041"]],
    [minimal, "lines.0.allowances", [{ reason: "x", percent: 5, baseAmount: 100, amount: 5 }], ["lines[0].allowances[0].amount PEPPOL-EN16931-R040"]],
    [minimal, "charges", [{ reason: "x", amount: 1 }], ["charges[0].vat -"]],
    [minimal, "period", {}, ["period BR-CO-19"]],
    [minimal, "period", { start: "2026-12-02", end: "2026-12-01" }, ["period.end BR-29"]],
    [full, "lines.0.period.start", "2026-11-30", ["lines[0].period.start PEPPOL-EN16931-R110"]],
    [full, "lines.0.period.end", "2027-01-01", ["lines[0].period.end PEPPOL-EN16931-R111"]],
    [full, "attachments", [full.attachments![0], full.attachments![0]], ["attachments[1].filename BR-DE-22"]],
    [full, "attachments.0.content", "Tag;Stunden", ["attachments[0].content -"]],
    [full, "lines.1.id", "A1", ["lines[1].id -"]],
    [full, "lines.0.id", "2", ["lines[1].id -"]],
    [minimal, "seller", { ...sellerWithoutVat, taxNumber: "29/815/08154" }, ["seller.vatId BR-CO-26"]],
    [minimal, "seller", registered, ["seller.vatId BR-DE-16"]],
    [minimal, "lines.0.vat", AE, ["buyer.vatId BR-AE-02"]],
    [minimal, "lines.0.vat", K, ["buyer.vatId BR-IC-02", "delivery.address BR-IC-12"]],
    [{ ...minimal, seller: registered }, "lines.0.vat", { category: "G" }, ["seller.vatId BR-G-02"]],
    [minimal, "lines.0.vat", O, ["seller.vatId BR-O-02"]],
    [{ ...minimal, seller: registered }, "lines", [{ ...minimal.lines[0]!, vat: O }, { ...minimal.lines[0]!, vat: { category: "E", exemptionReason: "x" } }], ["seller.vatId BR-DE-16", "lines[1].vat.category BR-O-11"]],
    [full, "charges.0.vat", { category: "E", exemptionReason: "Anderer Grund" }, ["charges[0].vat.exemptionReason -"]],
    [directDebit, "seller.identifiers", [{ value: "DE98ZZZ09999999999", scheme: "SEPA" }], ["seller.identifiers[0] -"]],
  ]
  it.each(cases.map((c) => [`${c[1]} → ${c[3].join(", ") || "accepted"}`, c] as const))("%s", (_, [base, field, value, expected]) => {
    expect(brief(inputIssues(set(base, parse(field), value)))).toEqual(expected)
  })

  it.each([undefined, null, "x", [], 5])("survives %o", (input) => {
    expect(brief(inputIssues(input))).toEqual([" -"])
  })

  it("reports all problems at once", () => {
    const { buyerReference, payment, ...rest } = minimal
    expect(brief(inputIssues({ ...rest, lines: [{ ...minimal.lines[0], unit: undefined }] }))).toEqual(["buyerReference BR-DE-15", "payment BR-DE-1", "lines[0].unit BR-23"])
  })

  it("does not write a second preceding invoice to CII, which has no place for it", async () => {
    const input = { ...minimal, precedingInvoices: [{ number: "1" }, { number: "2" }] }
    await createInvoice(input, { syntax: "ubl" })
    await expect(createInvoice(input, { syntax: "cii" })).rejects.toMatchObject({ _tag: "beleglint/InvoiceInputError", issues: [{ path: ["precedingInvoices", 1] }] })
  })
})

describe("findings of the official rules", () => {
  const cases: Array<[InvoiceInput, string, unknown, string]> = [
    [full, "currency", "XXY", "BR-CL-04"],
    [full, "seller.address.country", "XX", "BR-CL-14"],
    [full, "buyer.electronicAddress.scheme", "NOPE", "BR-CL-25"],
    [full, "seller.vatId", "123456789", "BR-CO-09"],
    [full, "seller.identifiers.1.scheme", "9", "BR-CL-10"],
    [full, "buyer.registrationId.scheme", "9", "BR-CL-11"],
    [full, "lines.0.unit", "Stunde", "BR-CL-23"],
    [full, "lines.2.vat.exemptionCode", "NOPE", "BR-CL-22"],
    [full, "lines.0.charges.0.reasonCode", "ZZZZ", "BR-CL-20"],
    [full, "attachments.0.mimeType", "text/html", "BR-CL-24"],
    [full, "paymentTerms", "#SKONTO#", "BR-DE-18"],
    [minimal, "payment.iban", "DE00", "BR-DE-19"],
    [directDebit, "payment.debtorIban", "DE00", "BR-DE-20"],
    [cash, "payment.code", "99", "BR-CL-16"],
    [minimal, "seller.contact.phone", "1", "BR-DE-27"],
    [minimal, "seller.contact.email", "x", "BR-DE-28"],
  ]
  it.each(cases.map((c) => [c[3], c[1], c] as const))("%s names the field %s", async (_ruleId, _field, [base, field, value, ruleId]) => {
    for (const syntax of SYNTAXES) {
      const issues = await createInvoice(set(base, parse(field), value), { syntax }).then(
        (r) => r.issues,
        (e) => (e as InvoiceRejectedError).issues,
      )
      expect(issues.filter((i) => i.ruleId === ruleId)).toMatchObject([{ path: parse(field), exact: true, source: "rule" }])
    }
  })

  it("rejects with the XML and the report", async () => {
    const error = await createInvoice(set(full, ["currency"], "XXY"), { syntax: "ubl" }).catch((e: unknown) => e as InvoiceRejectedError)
    expect(error).toBeInstanceOf(InvoiceRejectedError)
    expect(error).toMatchObject({ _tag: "beleglint/InvoiceRejectedError", report: { valid: false } })
    expect((error as InvoiceRejectedError).xml).toContain("XXY")
    expect((error as Error).message).toMatch(/currency: .*\[BR-CL-04\]/)
  })
})

describe("Effect API", () => {
  const layer = Beleglint.Validator.layer().pipe(Layer.provide(Beleglint.RuleFiles.layer(Beleglint.RuleFiles.fromSource(defaultRuleSource()))))
  it("creates invoices and fails with typed errors", async () => {
    const program = Effect.gen(function* () {
      const created = yield* Beleglint.createInvoice(minimal, { syntax: "ubl" })
      const wrong = yield* Beleglint.createInvoice(set(minimal, ["number"], undefined), { syntax: "ubl" }).pipe(Effect.catchTag("beleglint/InvoiceInputError", (e) => Effect.succeed(e.issues)))
      const rejected = yield* Beleglint.createInvoice(set(minimal, ["currency"], "XXY"), { syntax: "ubl" }).pipe(Effect.flip)
      return { created, wrong, rejected }
    })
    const { created, wrong, rejected } = await Effect.runPromise(program.pipe(Effect.provide(layer)))
    expect(created.totals.due).toBe("1356.60")
    expect(wrong).toMatchObject([{ path: ["number"], ruleId: "BR-02" }])
    expect(rejected._tag).toBe("beleglint/InvoiceRejectedError")
  })
})
