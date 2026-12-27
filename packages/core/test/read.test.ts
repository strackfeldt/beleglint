import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { createInvoice, type CoreInvoiceInput, type InvoiceInput, type PeppolInvoiceInput } from "../src/create.ts"
import * as Beleglint from "../src/effect.ts"
import { compareInvoices, InputError, readInvoice, type ReadResult, type ReceivedAdjustment, type ReceivedInvoice } from "../src/read.ts"
import { fields } from "../src/read/values.ts"
import { card, cash, core, directDebit, full, minimal, peppol, peppolFull, randomCoreInvoice, randomInvoice, randomPeppolInvoice } from "./helpers/invoices.ts"
import { makePdf } from "./helpers/pdf.ts"
import { fixture, lost, strings, type Syntax, SYNTAXES, write } from "./helpers/read.ts"

const brief = ({ unmapped }: ReadResult) => unmapped.map((u) => [u.location, u.value, u.reason, ...(u.term ? [u.term] : [])])

/** Not in the repository: node packages/rules/scripts/sync.ts --corpus */
const CORPUS = join(import.meta.dirname, "../../conformance/corpus")
const corpus = existsSync(CORPUS)
  ? readdirSync(CORPUS, { recursive: true, encoding: "utf8" })
      .filter((name) => name.toLowerCase().endsWith(".xml"))
      .map((name) => ({ name, bytes: readFileSync(join(CORPUS, name)) }))
      // The unit tests of the rules wrap fragments of invoices in elements of their own.
      .filter(({ bytes }) => /^(?:<\?[^>]*>|<!--[^]*?-->|\s|\uFEFF)*<(?:\w+:)?(?:Invoice|CreditNote|CrossIndustryInvoice)\b/.test(bytes.toString("utf8")))
  : []

/** Every field of T, e.g. "lines.vat.rate"; items of lists have the path of the list. */
type Fields<T> = T extends string | number | Uint8Array ? "" : T extends ReadonlyArray<infer Item> ? Fields<Item> : { [K in keyof T & string]-?: `.${K}${Fields<Exclude<T[K], undefined>>}` }[keyof T & string]
/** Those that createInvoice writes in every profile. references.test.ts has the ones that only EXTENDED has. */
type InputField = Exclude<Fields<CoreInvoiceInput>, `.expectedTotals.${string}` | `${".lines" | ""}.deliveryNoteReference.${string}` | `.lines.orderReference.${string}`>

describe("create → read → create", () => {
  const same = async (input: CoreInvoiceInput, syntax: Syntax, profile: "xrechnung" | "en16931" = "xrechnung") => {
    const created = await createInvoice<"en16931">(input, { syntax, validate: false, profile: profile as "en16931" })
    const { invoice, totals, unmapped } = await readInvoice(created.xml)
    expect(unmapped).toEqual([])
    expect(await write(invoice, syntax, profile)).toBe(created.xml)
    // Amounts that createInvoice leaves out of the document are not made up.
    const written = Object.entries(created.totals).filter(([key]) => totals[key as keyof typeof totals] !== undefined || !["allowances", "charges", "prepaid", "rounding"].includes(key))
    expect(totals).toEqual(Object.fromEntries(written))
  }
  it("gives the same Peppol invoice", async () => {
    const options = { syntax: "ubl", profile: "peppol", validate: false } as const
    for (const input of [peppol, peppolFull, { ...peppolFull, typeCode: "381" as const }, ...Array.from({ length: 300 }, (_, i) => randomPeppolInvoice(i + 1))]) {
      const { xml } = await createInvoice(input, options)
      const { invoice, unmapped } = await readInvoice(xml)
      // Sweden and Denmark have a clearing system and a branch number in the place of the BIC. They are reported.
      const clearing = unmapped.filter((u) => ["SE:BANKGIRO", "1234"].includes(u.value) && u.term === "BT-86").length
      expect(unmapped).toHaveLength(clearing)
      expect((await createInvoice(invoice as PeppolInvoiceInput, options)).xml).toBe(clearing ? xml.replace(/\s*<cac:FinancialInstitutionBranch>[^]*?<\/cac:FinancialInstitutionBranch>/, "") : xml)
    }
    // "TAX" is only for Peppol the scheme that createInvoice writes.
    const { xml } = await createInvoice(full, { syntax: "ubl", validate: false })
    expect((await readInvoice(xml.replace("<cbc:ID>FC<", "<cbc:ID>TAX<"))).unmapped).toMatchObject([{ value: "TAX" }])
  })
  for (const syntax of SYNTAXES) {
    it.each([["minimal", minimal], ["full", full], ["direct debit", directDebit], ["card", card], ["cash", cash], ["account code", { ...minimal, payment: { method: "other", code: "42" } }]] as const)(`gives the same ${syntax} invoice and credit note: %s`, async (_, input) => {
      for (const typeCode of [input.typeCode ?? "380", "381"] as const) await same({ ...input, typeCode }, syntax)
    })
    it(`gives the same ${syntax} for random invoices`, async () => {
      for (let seed = 1; seed <= 500; seed++) await same(randomInvoice(seed, syntax), syntax)
    })
    it(`gives the same ${syntax} for random invoices of plain EN 16931`, async () => {
      await same(core, syntax, "en16931")
      for (const code of ["48", "49", "59", "42", "ZZZ"]) await same({ ...core, payment: { method: "other", code } }, syntax, "en16931")
      for (let seed = 1; seed <= 500; seed++) await same(randomCoreInvoice(seed, syntax), syntax, "en16931")
    })
  }

  // The same XML is not enough: a field that both readInvoice and this test forgot would be missing in
  // both. So the type of the input says which fields there are, and each one has to come back.
  it("gives back every field of the input", async () => {
    const all: Record<InputField, true> = {
      ".number": true, ".issueDate": true, ".typeCode": true, ".businessProcess": true, ".taxPointDate": true, ".accountingReference": true, ".currency": true, ".taxCurrency.currency": true,
      ".taxCurrency.vat": true, ".buyerReference": true, ".dueDate": true, ".paymentTerms": true, ".paymentDiscounts.percent": true, ".paymentDiscounts.days": true, ".paymentDiscounts.until": true, ".paymentDiscounts.baseAmount": true, ".paymentDiscounts.amount": true, ".notes": true, ".notes.text": true, ".notes.subjectCode": true, ".orderReference": true,
      ".salesOrderReference": true, ".despatchAdviceReference": true, ".receivingAdviceReference": true, ".tenderReference": true, ".contractReference": true, ".projectReference": true,
      ".invoicedObject.value": true, ".invoicedObject.scheme": true, ".precedingInvoices.number": true, ".precedingInvoices.issueDate": true, ".seller.name": true,
      ".seller.tradingName": true, ".seller.vatId": true, ".seller.taxNumber": true, ".seller.registrationId.value": true, ".seller.registrationId.scheme": true,
      ".seller.identifiers.value": true, ".seller.identifiers.scheme": true, ".seller.legalInfo": true, ".seller.address.line1": true, ".seller.address.line2": true,
      ".seller.address.line3": true, ".seller.address.postalCode": true, ".seller.address.city": true, ".seller.address.subdivision": true, ".seller.address.country": true,
      ".seller.electronicAddress.scheme": true, ".seller.electronicAddress.value": true, ".seller.contact.name": true, ".seller.contact.phone": true, ".seller.contact.email": true,
      ".buyer.name": true, ".buyer.tradingName": true, ".buyer.vatId": true, ".buyer.registrationId.value": true, ".buyer.registrationId.scheme": true, ".buyer.identifier.value": true,
      ".buyer.identifier.scheme": true, ".buyer.address.line1": true, ".buyer.address.line2": true, ".buyer.address.line3": true, ".buyer.address.postalCode": true,
      ".buyer.address.city": true, ".buyer.address.subdivision": true, ".buyer.address.country": true, ".buyer.electronicAddress.scheme": true, ".buyer.electronicAddress.value": true,
      ".buyer.contact.name": true, ".buyer.contact.phone": true, ".buyer.contact.email": true, ".payee.name": true, ".payee.identifier.value": true, ".payee.identifier.scheme": true,
      ".payee.registrationId.value": true, ".payee.registrationId.scheme": true, ".taxRepresentative.name": true, ".taxRepresentative.vatId": true, ".taxRepresentative.address.line1": true,
      ".taxRepresentative.address.line2": true, ".taxRepresentative.address.line3": true, ".taxRepresentative.address.postalCode": true, ".taxRepresentative.address.city": true,
      ".taxRepresentative.address.subdivision": true, ".taxRepresentative.address.country": true, ".delivery.date": true, ".delivery.name": true, ".delivery.locationId.value": true,
      ".delivery.locationId.scheme": true, ".delivery.address.line1": true, ".delivery.address.line2": true, ".delivery.address.line3": true, ".delivery.address.postalCode": true,
      ".delivery.address.city": true, ".delivery.address.subdivision": true, ".delivery.address.country": true, ".period.start": true, ".period.end": true, ".payment.method": true,
      ".payment.code": true, ".payment.iban": true, ".payment.bic": true, ".payment.accountName": true, ".payment.text": true, ".payment.reference": true,
      ".payment.furtherAccounts.iban": true, ".payment.furtherAccounts.bic": true, ".payment.furtherAccounts.accountName": true, ".payment.furtherAccounts.accountId": true, ".lines.id": true,
      ".lines.name": true, ".lines.description": true, ".lines.quantity": true, ".lines.unit": true, ".lines.unitPrice": true, ".lines.grossPrice": true, ".lines.priceDiscount": true,
      ".lines.priceBaseQuantity": true, ".lines.vat.category": true, ".lines.vat.rate": true, ".lines.allowances.reason": true, ".lines.allowances.reasonCode": true,
      ".lines.allowances.percent": true, ".lines.allowances.baseAmount": true, ".lines.allowances.amount": true, ".lines.charges.reason": true, ".lines.charges.reasonCode": true,
      ".lines.charges.amount": true, ".lines.period.start": true, ".lines.period.end": true, ".lines.note": true, ".lines.sellerItemId": true, ".lines.buyerItemId": true,
      ".lines.standardItemId.value": true, ".lines.standardItemId.scheme": true, ".lines.classifications.code": true, ".lines.classifications.list": true,
      ".lines.classifications.listVersion": true, ".lines.originCountry": true, ".lines.attributes.name": true, ".lines.attributes.value": true, ".lines.orderLineId": true,
      ".lines.invoicedObject.value": true, ".lines.invoicedObject.scheme": true, ".lines.accountingReference": true, ".lines.vat.exemptionReason": true, ".lines.vat.exemptionCode": true,
      ".allowances.reason": true, ".allowances.reasonCode": true, ".allowances.percent": true, ".allowances.baseAmount": true, ".allowances.vat.category": true, ".allowances.vat.rate": true,
      ".charges.reason": true, ".charges.reasonCode": true, ".charges.amount": true, ".charges.vat.category": true, ".charges.vat.rate": true, ".prepaidAmount": true, ".roundingAmount": true,
      ".attachments.id": true, ".attachments.description": true, ".attachments.url": true, ".attachments.filename": true, ".attachments.mimeType": true, ".attachments.content": true,
      ".payment.cardNumber": true, ".payment.cardholder": true, ".payment.mandateId": true, ".payment.creditorId": true, ".payment.debtorIban": true, ".taxPointEvent": true,
      ".payment.creditorIdOwner": true, ".payment.accountId": true, ".lines.charges.percent": true, ".lines.charges.baseAmount": true, ".allowances.vat.exemptionReason": true,
      ".allowances.vat.exemptionCode": true, ".allowances.amount": true, ".charges.vat.exemptionReason": true, ".charges.vat.exemptionCode": true, ".charges.percent": true,
      ".charges.baseAmount": true,
    }
    const known = Object.keys(all)

    const exempt = { category: "E", exemptionReason: "Steuerfrei nach § 4 Nr. 10 UStG", exemptionCode: "VATEX-EU-132" } as const
    const { taxPointDate: _, ...undated } = full
    const examples: ReadonlyArray<InvoiceInput> = [
      full,
      { ...undated, taxPointEvent: "delivery", allowances: [{ reason: "Rabatt", amount: "1.00", vat: exempt }], charges: [{ reason: "Fracht", percent: 5, baseAmount: "10.00", vat: exempt }] },
      { ...minimal, lines: [{ ...minimal.lines[0]!, vat: exempt, charges: [{ reasonCode: "FC", percent: "2.5", baseAmount: "10.00" }] }] },
      { ...card, payment: { ...card.payment, text: "Karte" } as InvoiceInput["payment"] },
      { ...directDebit, payee: full.payee!, payment: { ...directDebit.payment, code: "49", creditorIdOwner: "payee" } as InvoiceInput["payment"] },
      { ...minimal, payment: { method: "transfer", accountId: "0532013000" } },
    ]
    /** Each value with the field it is in, in the notation of the document. */
    const valuesOf = (value: unknown, path = ""): Array<readonly [field: string, value: string]> => {
      if (Array.isArray(value)) return value.flatMap((item) => valuesOf(item, path))
      if (typeof value === "object" && value !== null && !(value instanceof Uint8Array)) return Object.entries(value).flatMap(([key, v]) => valuesOf(v, `${path}.${key}`))
      const text = value instanceof Uint8Array ? value.join() : String(value)
      return [[path, /iban$/i.test(path) ? text.replaceAll(" ", "") : /(?:rate|percent|amount|quantity|price|discount|vat)$/i.test(path) ? String(Number(text)) : text]]
    }
    // XRechnung has no place for these in a discount: a date becomes a number of days, and the amount follows from the percentage.
    const implied = [".paymentDiscounts.until", ".paymentDiscounts.amount"]
    for (const syntax of SYNTAXES) {
      const missing = new Set(known)
      for (const input of examples) {
        const { invoice, totals } = await readInvoice(await write(input, syntax))
        expect(compareInvoices(await readInvoice(await write(input, "cii", "extended")), { document: { source: "xml", syntax: syntax as "cii" }, invoice, totals, unmapped: [] }).filter((d) => d.path[1] === "paymentDiscounts")).toEqual([])
        const read = valuesOf(invoice).map((v) => v.join("="))
        for (const [field, value] of valuesOf(input)) {
          if (implied.includes(field) || (syntax === "cii" && field === ".payment.creditorIdOwner")) continue
          expect(read).toContain(`${field}=${value}`)
          missing.delete(field)
        }
      }
      // CII has no place for it. The guide says so, and compareInvoices reports it.
      expect([...missing]).toEqual([...implied, ...(syntax === "cii" ? [".payment.creditorIdOwner"] : [])].sort((a, b) => known.indexOf(a) - known.indexOf(b)))
    }
  })
})

// ---------------------------------------------------------------------------------------------
// Nothing is lost.

/** The same document with one value replaced by one that no field expects. */
const marked = (xml: string, index: number) => {
  let i = 0
  return xml.replace(/>([^<>]*[^<>\s][^<>]*)<\/|(\s(?!xmlns|xsi:|version|encoding|standalone)[\w:]+=")([^"]*)"/g, (all, text, attribute) => (i++ !== index ? all : text !== undefined ? ">MARK</" : `${attribute}MARK"`))
}

describe("several prices in a line of EXTENDED", () => {
  const price = (name: string, amount: string, type = "") => `<ram:${name}>${type && `<ram:TypeCode>${type}</ram:TypeCode>`}<ram:ChargeAmount>${amount}</ram:ChargeAmount></ram:${name}>`
  const [net, gross] = ["NetPriceProductTradePrice", "GrossPriceProductTradePrice"]
  const applied = new RegExp(`<ram:${net}>[^]*?</ram:${net}>`)

  it("reads the one without a type, wherever it is, and reports the others", async () => {
    const xml = await write(minimal, "cii")
    const { invoice } = await readInvoice(xml)
    const others = price(gross, "150.00", "AAL") + price(net, "120.00", "AAK")
    for (const to of [`${others}$&`, `$&${others}`]) {
      const result = await readInvoice(xml.replace(applied, to))
      expect(result.invoice).toEqual(invoice)
      expect(result.unmapped.map((u) => [u.value, u.reason]).sort()).toEqual([["120.00", "no-field"], ["150.00", "no-field"], ["AAK", "no-field"], ["AAL", "no-field"]])
    }
  })

  it("does not take one with a type for the price", async () => {
    const { invoice, unmapped } = await readInvoice((await write(minimal, "cii")).replace(applied, price(net, "120.00", "AAK")))
    expect(invoice.lines[0]).not.toHaveProperty("unitPrice")
    expect(unmapped.map((u) => u.value)).toEqual(["AAK", "120.00"])
  })

  it("does not choose between two without a type", async () => {
    const { invoice, unmapped } = await readInvoice((await write(minimal, "cii")).replace(applied, `$&${price(net, "120.00")}`))
    expect(invoice.lines[0]).not.toHaveProperty("unitPrice")
    expect(unmapped.map((u) => u.reason)).toEqual(expect.arrayContaining(["repeated", "repeated"]))
  })
})

describe("unmapped content", () => {
  it("lets no value of a document disappear, wherever it is", async () => {
    const documents = [fixture("en16931.ubl.xml"), fixture("xrechnung.cii.xml"), ...(await Promise.all([full, directDebit, card, cash, { ...full, typeCode: "381" }].flatMap((i) => SYNTAXES.map((s) => write(i, s)))))]
    for (const xml of documents)
      for (let i = 0; ; i++) {
        const changed = marked(xml, i)
        if (changed === xml) break
        const { document, invoice, totals, unmapped } = await readInvoice(changed)
        const found = strings([document, invoice, totals, unmapped]).includes("MARK")
        if (!found) throw new Error(`lost: ${changed.slice(changed.indexOf("MARK") - 100, changed.indexOf("MARK") + 20)}`)
      }
  })

  it.skipIf(!corpus.length)("reads the official samples and accounts for every value", async () => {
    expect(corpus.length).toBeGreaterThan(110)
    for (const { name, bytes } of corpus) {
      const result = await readInvoice(bytes)
      expect(lost(new TextDecoder().decode(bytes), result), name).toEqual([])
    }
  })

  it("names the EN 16931 term and keeps the attributes", async () => {
    const xml = (await write(minimal, "ubl")).replace("<cbc:BuyerReference>", '<cbc:TaxCurrencyCode listID="x">EUR</cbc:TaxCurrencyCode><cbc:BuyerReference>')
    expect((await readInvoice(xml)).unmapped).toEqual([{ location: "/ubl:Invoice[1]/cbc:TaxCurrencyCode[1]", value: "EUR", attributes: { listID: "x" }, reason: "unsupported-value", term: "BT-6" }])
  })

  it("reports foreign elements, text between elements and unknown attributes", async () => {
    const xml = (await write(minimal, "ubl")).replace("<cac:Delivery>", '<cac:Delivery>oops<x:y xmlns:x="urn:x" x:z="1">2</x:y>').replace("<cbc:ID>", '<cbc:ID schemeName="n">')
    expect(brief(await readInvoice(xml))).toEqual([
      ["/ubl:Invoice[1]/cbc:ID[1]/@schemeName", "n", "no-field"],
      ["/ubl:Invoice[1]/cac:Delivery[1]", expect.stringMatching(/^oops\s+$/), "no-field"],
      ["/ubl:Invoice[1]/cac:Delivery[1]/Q{urn:x}y[1]", "2", "no-field"],
    ])
  })
})

// ---------------------------------------------------------------------------------------------

/** Read `input` after changing its XML. */
const changed = async (input: InvoiceInput, syntax: Syntax, ...replacements: ReadonlyArray<readonly [string | RegExp, string]>) => {
  let xml = await write(input, syntax)
  for (const [from, to] of replacements) {
    const next = xml.replace(from, to)
    expect(next, String(from)).not.toBe(xml)
    xml = next
  }
  return readInvoice(xml)
}

describe("received invoices", () => {
  it("reads an invoice without any content", async () => {
    const empty = { invoice: { lines: [] }, totals: { lines: [], vatBreakdown: [] }, unmapped: [] }
    expect(await readInvoice('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>')).toEqual({ document: { source: "xml", syntax: "ubl-invoice" }, ...empty })
    expect(await readInvoice('<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/>')).toEqual({ document: { source: "xml", syntax: "ubl-creditnote" }, ...empty })
    expect(await readInvoice('<x:CrossIndustryInvoice xmlns:x="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"/>')).toEqual({ document: { source: "xml", syntax: "cii" }, ...empty })
  })

  it("states totals as they are, even if they are wrong", async () => {
    const { totals } = await changed(minimal, "ubl", [/(<cbc:PayableAmount[^>]*>)[^<]*/, "$19999.990"], [/(<cbc:LineExtensionAmount[^>]*>)1140.00(?=<\/cbc:LineExtensionAmount>\s*<cac:Item>)/, "$11.005"], [/<cbc:TaxExclusiveAmount.*/, ""])
    expect(totals).toMatchObject({ due: "9999.990", vat: "216.60", lineTotal: "1140.00", lines: [{ id: "1", net: "1.005" }] })
    expect(totals).not.toHaveProperty("net")
  })

  it("keeps amounts exact", async () => {
    const price = "12345678901234567890.123456789012345678901234567890"
    const { invoice } = await changed(minimal, "cii", [">95.00<", `> +${price} <`])
    expect(invoice.lines[0]!.unitPrice).toBe(price)
  })

  it("reports malformed dates and numbers instead of passing them on", async () => {
    const ubl = await changed(minimal, "ubl", [">2026-12-22<", ">2026-02-30<"], [">12<", ">12,5<"])
    expect(ubl.invoice).not.toHaveProperty("issueDate")
    expect(ubl.invoice.lines[0]).not.toHaveProperty("quantity")
    expect(ubl.unmapped.map((u) => [u.value, u.reason])).toEqual([["2026-02-30", "unsupported-value"], ["12,5", "unsupported-value"]])
    const cii = await changed(minimal, "cii", ['format="102">20270105', 'format="610">202701'])
    expect(cii.invoice).not.toHaveProperty("dueDate")
    expect(cii.unmapped).toMatchObject([{ value: "202701", attributes: { format: "610" }, reason: "unsupported-value" }])
  })

  it("does not mix currencies", async () => {
    const { invoice, totals, unmapped } = await changed(minimal, "ubl", [/(<cbc:PriceAmount currencyID=")EUR/, "$1USD"])
    expect(invoice.lines[0]).not.toHaveProperty("unitPrice")
    expect(totals.net).toBe("1140.00")
    expect(unmapped).toMatchObject([{ value: "95.00", attributes: { currencyID: "USD" }, reason: "conflict" }])
  })

  it("reports the currency of the amounts if the invoice does not state one", async () => {
    const { invoice, totals, unmapped } = await changed(minimal, "ubl", [/<cbc:DocumentCurrencyCode>.*/, ""])
    expect(invoice).not.toHaveProperty("currency")
    expect(totals.due).toBe("1356.60")
    expect(new Set(unmapped.map((u) => `${u.location.split("/").at(-1)} ${u.value}`))).toEqual(new Set(["@currencyID EUR"]))
  })

  it("reads the VAT in the accounting currency, in any order", async () => {
    const ubl = '<cac:TaxTotal><cbc:TaxAmount currencyID="CZK">5000.00</cbc:TaxAmount></cac:TaxTotal>'
    const cii = '<ram:TaxTotalAmount currencyID="CZK">5000.00</ram:TaxTotalAmount>'
    for (const [syntax, extra, before] of [["ubl", ubl, "<cac:TaxTotal>"], ["cii", cii, "<ram:TaxTotalAmount"], ["ubl", ubl, "<cac:LegalMonetaryTotal>"], ["cii", cii, "<ram:GrandTotalAmount>"]] as const) {
      const { invoice, totals, unmapped } = await changed(minimal, syntax, [before, extra + before])
      expect(totals.vat).toBe("216.60")
      // The document does not say that this is the currency of the tax declaration.
      expect(invoice).not.toHaveProperty("taxCurrency")
      expect(unmapped).toMatchObject([{ value: "5000.00", attributes: { currencyID: "CZK" }, reason: "conflict", term: "BT-111" }])
      const [code, tag] = syntax === "ubl" ? ["<cbc:TaxCurrencyCode>CZK</cbc:TaxCurrencyCode>", "<cbc:BuyerReference>"] : ["<ram:TaxCurrencyCode>CZK</ram:TaxCurrencyCode>", "<ram:InvoiceCurrencyCode>"]
      expect(await changed(minimal, syntax, [before, extra + before], [tag, code + tag])).toMatchObject({ invoice: { taxCurrency: { currency: "CZK", vat: "5000.00" } }, totals: { vat: "216.60" }, unmapped: [] })
    }
  })

  it("does not calculate an amount that is not stated", async () => {
    const adjustment = { percent: 10, baseAmount: "100.00" }
    const vat = { category: "S", rate: 19 } as const
    for (const syntax of SYNTAXES)
      for (const input of [{ ...minimal, allowances: [{ ...adjustment, reason: "Rabatt", vat }] }, { ...minimal, charges: [{ ...adjustment, reason: "Fracht", vat }] }, { ...minimal, lines: [{ ...minimal.lines[0]!, allowances: [{ ...adjustment, reason: "Rabatt" }] }] }] satisfies InvoiceInput[]) {
        const before = await readInvoice(await write(input, syntax))
        const after = await changed(input, syntax, [syntax === "ubl" ? /<cbc:Amount [^>]*>10.00<\/cbc:Amount>/ : /<ram:ActualAmount>10.00<\/ram:ActualAmount>/, ""])
        const [found] = [...(after.invoice.allowances ?? []), ...(after.invoice.charges ?? []), ...(after.invoice.lines[0]!.allowances ?? [])]
        expect(found).toMatchObject({ reason: expect.any(String) })
        for (const key of ["amount", "percent", "baseAmount"]) expect(found).not.toHaveProperty(key)
        expect(after.unmapped.map((u) => [Number(u.value), u.reason])).toEqual(expect.arrayContaining([[10, "conflict"], [100, "conflict"]]))
        expect(compareInvoices(before, after)).not.toEqual([])
      }
  })

  it("uses a percentage only if it gives the stated amount", async () => {
    const discounted: InvoiceInput = { ...minimal, allowances: [{ reason: "Rabatt", percent: 5, baseAmount: "100.00", vat: { category: "S", rate: 19 } }] }
    for (const syntax of SYNTAXES) {
      expect((await changed(discounted, syntax, [">5.00<", ">5.0<"])).invoice.allowances).toEqual([{ reason: "Rabatt", percent: "5", baseAmount: "100.00", vat: { category: "S", rate: "19" } }])
      const wrong = await changed(discounted, syntax, [">5.00<", ">5.01<"])
      expect(wrong.invoice.allowances).toEqual([{ reason: "Rabatt", amount: "5.01", vat: { category: "S", rate: "19" } }])
      expect(wrong.unmapped.map((u) => [u.value, u.reason])).toEqual([["5", "conflict"], ["100.00", "conflict"]])
    }
  })

  it("gives lines the exemption reason of the breakdown, unless it is ambiguous", async () => {
    const exempt: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, vat: { category: "E", exemptionReason: "§ 19 UStG" } }] }
    const second = '<cac:TaxSubtotal><cac:TaxCategory><cbc:ID>E</cbc:ID><cbc:TaxExemptionReason>§ 4 UStG</cbc:TaxExemptionReason></cac:TaxCategory></cac:TaxSubtotal>'
    expect((await readInvoice(await write(exempt, "ubl"))).invoice.lines[0]!.vat).toEqual({ category: "E", exemptionReason: "§ 19 UStG" })
    const { invoice, totals } = await changed(exempt, "ubl", ["</cac:TaxTotal>", `${second}</cac:TaxTotal>`])
    expect(invoice.lines[0]!.vat).toEqual({ category: "E" })
    expect(totals.vatBreakdown.map((v) => v.exemptionReason)).toEqual(["§ 19 UStG", "§ 4 UStG"])
  })

  it("reports VAT categories that do not exist, but states them in the breakdown", async () => {
    for (const syntax of SYNTAXES) {
      const { invoice, totals, unmapped } = await changed(minimal, syntax, [/>S</g, ">X<"])
      expect(invoice.lines[0]).not.toHaveProperty("vat")
      expect(totals.vatBreakdown).toEqual([{ category: "X", rate: "19", taxable: "1140.00", tax: "216.60" }])
      expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual(expect.arrayContaining([["X", "unsupported-value", "BT-151"]]))
    }
  })

  it("reports a rate that contradicts the category", async () => {
    const zero: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, vat: { category: "Z" } }] }
    const { invoice, unmapped } = await changed(zero, "cii", [">0<", ">7<"])
    expect(invoice.lines[0]!.vat).toEqual({ category: "Z" })
    expect(unmapped).toMatchObject([{ value: "7", reason: "conflict" }])
  })

  it("reads codes that createInvoice does not write", async () => {
    const { invoice, unmapped } = await changed(minimal, "ubl", [">380<", ">751<"], [">58<", ">42<"])
    expect(invoice).toMatchObject({ typeCode: "751", payment: { method: "transfer", code: "42", iban: "DE02120300000000202051" } })
    expect(unmapped).toEqual([])
    await expect(write(invoice, "ubl")).rejects.toThrow(/typeCode/)
  })

  it("reports what a card payment and further accounts say", async () => {
    const card = "<cac:CardAccount><cbc:PrimaryAccountNumberID>1234</cbc:PrimaryAccountNumberID><cbc:NetworkID>VISA</cbc:NetworkID></cac:CardAccount>"
    const second = "<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>AT61</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>"
    const { invoice, unmapped } = await changed(cash, "ubl", [">10<", ">48<"], ["</cbc:PaymentID>", `</cbc:PaymentID>${card}`], ["<cac:TaxTotal>", `${second}<cac:TaxTotal>`])
    expect(invoice.payment).toEqual({ method: "card", code: "48", cardNumber: "1234", text: "Bar bezahlt", reference: "Kasse 3" })
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["VISA", "no-field", undefined], ["58", "repeated", undefined], ["AT61", "repeated", "BT-84"]])
  })

  it("does not take a proprietary account number for an IBAN", async () => {
    const { invoice, unmapped } = await changed(minimal, "cii", [/<ram:IBANID>[^<]*<\/ram:IBANID>/, "<ram:ProprietaryID>123456789</ram:ProprietaryID>"])
    expect(invoice.payment).toMatchObject({ method: "transfer", code: "58" })
    expect(invoice.payment).not.toHaveProperty("iban")
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["123456789", "conflict", "BT-84"]])
    const other = await changed({ ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", accountName: "Muster" } }, "cii", [">58<", ">30<"], [/<ram:IBANID>[^<]*<\/ram:IBANID>/, "<ram:ProprietaryID>123456789</ram:ProprietaryID>"])
    expect(other.invoice.payment).toEqual({ method: "transfer", code: "30", accountId: "123456789", accountName: "Muster" })
    // Nor an IBAN for a number of another kind.
    const misplaced = await changed({ ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", accountName: "Muster" } }, "cii", [">58<", ">30<"], [/ram:IBANID/g, "ram:ProprietaryID"])
    expect(misplaced.invoice.payment).toEqual({ method: "transfer", code: "30", accountName: "Muster" })
    expect(misplaced.unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["DE02120300000000202051", "unsupported-value", "BT-84"]])
    // With both, the IBAN is enough.
    const both = await changed(minimal, "cii", ["</ram:IBANID>", "</ram:IBANID><ram:ProprietaryID>123456789</ram:ProprietaryID>"])
    expect(both.invoice.payment).toEqual({ method: "transfer", code: "58", iban: "DE02120300000000202051" })
    expect(both.unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["123456789", "no-field", "BT-84"]])
  })

  it("does not take another tax for VAT", async () => {
    const discounted: InvoiceInput = { ...minimal, allowances: [{ reason: "Rabatt", amount: "5.00", vat: { category: "S", rate: 19 } }] }
    const scheme = "<cbc:ID>X</cbc:ID><cbc:Percent>3</cbc:Percent><cac:TaxScheme><cbc:ID>OTHER</cbc:ID></cac:TaxScheme>"
    const subtotal = `<cac:TaxSubtotal><cbc:TaxAmount currencyID="EUR">35.00</cbc:TaxAmount><cac:TaxCategory>${scheme}</cac:TaxCategory></cac:TaxSubtotal>`
    const trade = "<ram:TypeCode>OTHER</ram:TypeCode><ram:CategoryCode>X</ram:CategoryCode><ram:DueDateTypeCode>5</ram:DueDateTypeCode><ram:RateApplicablePercent>3</ram:RateApplicablePercent>"
    const before = (extra: string, tag: string) => [new RegExp(`<${tag}>`, "g"), `${extra}<${tag}>`] as const
    const changes = {
      ubl: [
        ["<cac:TaxSubtotal>", `${subtotal}<cac:TaxSubtotal>`],
        ["<cac:TaxTotal>", `<cac:TaxTotal><cbc:TaxAmount currencyID="EUR">35.00</cbc:TaxAmount>${subtotal}</cac:TaxTotal><cac:TaxTotal>`],
        before(`<cac:ClassifiedTaxCategory>${scheme}</cac:ClassifiedTaxCategory>`, "cac:ClassifiedTaxCategory"),
        [/(<cac:AllowanceCharge>[^]*?)<cac:TaxCategory>/, `$1<cac:TaxCategory>${scheme}</cac:TaxCategory><cac:TaxCategory>`],
      ],
      cii: [before(`<ram:ApplicableTradeTax>${trade}</ram:ApplicableTradeTax>`, "ram:ApplicableTradeTax"), before(`<ram:CategoryTradeTax>${trade}</ram:CategoryTradeTax>`, "ram:CategoryTradeTax")],
    } as const
    for (const syntax of SYNTAXES) {
      const plain = await readInvoice(await write(discounted, syntax))
      const { invoice, totals, unmapped } = await changed(discounted, syntax, ...changes[syntax])
      // The total includes the other tax.
      const { vat, ...others } = plain.totals
      expect({ invoice, totals }).toEqual({ invoice: plain.invoice, totals: others })
      expect(unmapped).toContainEqual(expect.objectContaining({ value: vat, reason: "conflict" }))
      expect(unmapped.filter((u) => u.value === "OTHER")).toHaveLength(syntax === "ubl" ? 4 : 3)
      expect(new Set(unmapped.filter((u) => u.value !== vat).map((u) => u.reason))).toEqual(new Set(["no-field"]))
      // The terms are about VAT: BT-151 and, in CII, BT-8.
      expect(unmapped.filter((u) => u.term)).toEqual([])
      // Not even if it is the only one.
      const only = await changed(minimal, syntax, [/>VAT</g, ">OTHER<"])
      expect(only.invoice.lines[0]).not.toHaveProperty("vat")
      expect(only.totals.vatBreakdown).toEqual([])
      expect(only.totals).not.toHaveProperty("vat")
    }
  })

  it("reports an account that contradicts the means of payment", async () => {
    for (const syntax of SYNTAXES)
      for (const code of ["10", "20", "48"]) {
        const { invoice, unmapped } = await changed({ ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", bic: "BYLADEM1001", accountName: "Muster" } }, syntax, [">58<", `>${code}<`])
        expect(invoice.payment).toEqual({ method: "other", code })
        expect(new Set(unmapped.map((u) => `${u.value} ${u.reason}`))).toEqual(new Set(["DE02120300000000202051 conflict", "BYLADEM1001 conflict", "Muster conflict"]))
      }
  })

  it("reports a price for another unit than the billed one", async () => {
    const input: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, unit: "HUR", priceBaseQuantity: 2 }] }
    for (const syntax of SYNTAXES) {
      const { invoice, unmapped } = await changed(input, syntax, [/(<\w+:Bas(?:e|is)Quantity unitCode=")HUR/, "$1KGM"])
      expect(invoice.lines[0]).toMatchObject({ unit: "HUR", quantity: "12" })
      expect(invoice.lines[0]).not.toHaveProperty("unitPrice")
      expect(invoice.lines[0]).not.toHaveProperty("priceBaseQuantity")
      expect(unmapped).toMatchObject([{ value: "95.00", reason: "conflict" }, { value: "2", attributes: { unitCode: "KGM" }, reason: "conflict" }])
    }
  })

  it("reads what was paid before from an invoice with split payment only if the amounts confirm it", async () => {
    const italian = { postalCode: "00184", city: "Roma", country: "IT" }
    const split: InvoiceInput = { ...minimal, prepaidAmount: "50.00", seller: { ...minimal.seller, address: italian }, buyer: { ...minimal.buyer, address: italian }, lines: [{ ...minimal.lines[0]!, vat: { category: "B", rate: 22 } }] }
    for (const syntax of SYNTAXES) {
      expect(await readInvoice(await write(split, syntax))).toMatchObject({ invoice: { prepaidAmount: "50.00" }, totals: { prepaid: "300.80" }, unmapped: [] })
      const { prepaidAmount: _, ...unpaid } = split
      const plain = await readInvoice(await write(unpaid, syntax))
      expect([plain.invoice.prepaidAmount, plain.totals.prepaid]).toEqual([undefined, "250.80"])
      // The VAT is not part of what was paid, or the document contradicts itself: in the amount due or, in UBL, the breakdown.
      for (const [from, to] of [[/(PrepaidAmount[^>]*>)300.80/, "$150.00"], [/(<(?:cbc:PayableAmount|ram:DuePayableAmount)[^>]*>)[^<]*/, "$11.00"], ...(syntax === "ubl" ? [[/>B</, ">S<"] as const] : [])] as const) {
        const { invoice, totals } = await changed(split, syntax, [from, to])
        expect(invoice).not.toHaveProperty("prepaidAmount")
        expect(totals.prepaid).toBe(to === "$150.00" ? "50.00" : "300.80")
      }
      // The VAT would be taken off twice.
      const twice = await changed(split, syntax, [syntax === "ubl" ? /<cac:TaxSubtotal>[^]*<\/cac:TaxSubtotal>/ : /<ram:ApplicableTradeTax>(?:(?!<\/ram:ApplicableTradeTax>)[^])*<ram:BasisAmount>[^]*?<\/ram:ApplicableTradeTax>/, "$&$&"])
      expect(twice.totals.vatBreakdown).toHaveLength(2)
      expect(twice.invoice).not.toHaveProperty("prepaidAmount")
      expect(twice.totals.prepaid).toBe("300.80")
    }
  })

  it("takes the VAT out of a prepaid amount only if every category and rate is stated", async () => {
    const italian = { postalCode: "00184", city: "Roma", country: "IT" }
    const vat = (rate: number) => ({ category: "B", rate }) as const
    const split: InvoiceInput = { ...minimal, prepaidAmount: "50.00", seller: { ...minimal.seller, address: italian }, buyer: { ...minimal.buyer, address: italian }, lines: [22, 10].map((rate) => ({ name: `Ware ${rate}`, quantity: 1, unit: "C62", unitPrice: "100.00", vat: vat(rate) })) }
    for (const syntax of SYNTAXES) {
      expect(await readInvoice(await write(split, syntax))).toMatchObject({ invoice: { prepaidAmount: "50.00" }, totals: { prepaid: "82.00", due: "150.00" }, unmapped: [] })
      const xml = await write(split, syntax)
      const category = syntax === "ubl" ? /<cbc:ID>B<\/cbc:ID>/g : /<ram:CategoryCode>B<\/ram:CategoryCode>/g
      const rate = syntax === "ubl" ? /<cbc:Percent>\d+<\/cbc:Percent>/g : /<ram:RateApplicablePercent>\d+<\/ram:RateApplicablePercent>/g
      // Two lines and two entries of the breakdown; each lacks its category or rate, or has another one.
      for (const [place, other] of [[category, (m: string) => m.replace("B", "S")], [rate, (m: string) => m.replace(/\d+/, "4")]] as const) {
        const matches = [...xml.matchAll(place)]
        expect(matches).toHaveLength(4)
        for (const match of matches)
          for (const instead of ["", other(match[0])]) {
            const { invoice, totals } = await readInvoice(xml.slice(0, match.index) + instead + xml.slice(match.index + match[0].length))
            expect(invoice, `${syntax} ${match.index} ${instead}`).not.toHaveProperty("prepaidAmount")
            expect(totals.prepaid).toBe("82.00")
          }
      }
    }
  })

  it("adds accounts to a transfer only if they are another choice for the same payment", async () => {
    const second = { iban: "DE21301204000000015228" }
    const input: InvoiceInput = { ...minimal, payment: { method: "transfer", iban: "DE02120300000000202051", reference: "R-1", furtherAccounts: [second] } }
    for (const [from, to] of [[/(PaymentMeansCode>)58(?![^]*PaymentMeansCode>58)/, "$130"], [/R-1(?![^]*R-1)/, "R-2"], ["DE21301204000000015228", "DE22301204000000015228"]] as const) {
      const { invoice, unmapped } = await changed(input, "ubl", [from, to])
      expect(invoice.payment).toEqual({ method: "transfer", code: "58", iban: "DE02120300000000202051", reference: "R-1" })
      expect(new Set(unmapped.map((u) => u.reason))).toEqual(new Set(["repeated"]))
      expect(unmapped).toHaveLength(3)
    }
    // Neither says which reference is right, so they do not say that it is the same.
    const id = (reference: string) => `<cbc:PaymentID>${reference}</cbc:PaymentID>`
    const unclear = await changed(input, "ubl", [id("R-1"), id("A") + id("B")], [id("R-1"), id("C") + id("D")])
    expect(unclear.invoice.payment).toEqual({ method: "transfer", code: "58", iban: "DE02120300000000202051" })
    expect(unclear.unmapped.map((u) => u.value)).toEqual(["A", "B", "58", "C", "D", "DE21301204000000015228"])
  })

  it("does not say whose creditor identifier it is if the document does not", async () => {
    const debit: InvoiceInput = { ...directDebit, payee: full.payee! }
    expect((await readInvoice(await write(debit, "cii"))).invoice.payment).not.toHaveProperty("creditorIdOwner")
    const id = '<cac:PartyIdentification><cbc:ID schemeID="SEPA">DE98ZZZ09999999998</cbc:ID></cac:PartyIdentification>'
    const { invoice, unmapped } = await changed(debit, "ubl", ["<cac:PayeeParty>", `<cac:PayeeParty>${id}`])
    expect(invoice.payment).not.toHaveProperty("creditorId")
    expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["DE98ZZZ09999999999", "no-field", "BT-90"], ["DE98ZZZ09999999998", "no-field", "BT-90"]])
    const converted = compareInvoices(await readInvoice(await write({ ...debit, payment: { ...debit.payment, creditorIdOwner: "payee" } as InvoiceInput["payment"] }, "ubl")), await readInvoice(await write(debit, "cii")))
    expect(converted).toEqual([{ path: ["invoice", "payment", "creditorIdOwner"], before: "payee" }])
  })

  it("does not take a full card number", async () => {
    for (const syntax of SYNTAXES) {
      const { invoice, unmapped } = await changed(card, syntax, [">4711<", ">4111111111111111<"])
      expect(invoice.payment).toEqual({ method: "card", code: "54", cardholder: "Max Mustermann", reference: "R-2" })
      expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["4111111111111111", "unsupported-value", "BT-87"]])
    }
  })

  it("reads a gross price only for the same quantity, and no surcharge as a discount", async () => {
    const input: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, grossPrice: "100.00", priceDiscount: "5.00" }] }
    for (const syntax of SYNTAXES) {
      const { invoice, unmapped } = await changed(input, syntax, [/(Indicator>)false/, "$1true"])
      expect(invoice.lines[0]).toMatchObject({ unitPrice: "95.00" })
      expect(invoice.lines[0]).not.toHaveProperty("grossPrice")
      expect(new Set(unmapped.map((u) => u.value))).toEqual(new Set(["true", "5.00", "100.00"]))
    }
    const { invoice, unmapped } = await changed({ ...input, lines: [{ ...input.lines[0]!, priceBaseQuantity: 2 }] }, "cii", [/<ram:BasisQuantity[^>]*>2<\/ram:BasisQuantity>/, ""])
    expect(invoice.lines[0]).toMatchObject({ unitPrice: "95.00", priceBaseQuantity: "2" })
    expect(invoice.lines[0]).not.toHaveProperty("grossPrice")
    expect(unmapped.map((u) => [u.value, u.reason])).toEqual([["100.00", "conflict"], ["false", "no-field"], ["5.00", "conflict"]])
  })

  it("reads the subject of a note in UBL only where EN 16931 puts it", async () => {
    const read = async (note: string) => (await changed({ ...minimal, notes: ["NOTE"] }, "ubl", ["NOTE", note])).invoice.notes
    expect(await read("#REG#HRB 1")).toEqual([{ text: "HRB 1", subjectCode: "REG" }])
    for (const text of ["Auftrag #123# storniert", "#AB#x", "#ABCD#x", "#REG#", "#reg#x"]) expect(await read(text)).toEqual([text])
  })

  const PAYEE: InvoiceInput = { ...minimal, payment: { method: "transfer", code: "30", iban: "DE02120300000000202051", bic: "BYLADEM1001", accountName: "Muster" } }

  it("does not take a domestic account for an IBAN, nor its bank for a BIC", async () => {
    const domestic = await changed(PAYEE, "ubl", ["DE02120300000000202051", "1234567"], ["BYLADEM1001", "SE:BANKGIRO"])
    expect(domestic.invoice.payment).toEqual({ method: "transfer", code: "30", accountId: "1234567", accountName: "Muster" })
    expect(domestic.unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([["SE:BANKGIRO", "unsupported-value", "BT-86"]])
    // Mistyped IBANs, and what is no number, are no accounts of another kind.
    for (const [from, to] of [["DE02120300000000202051", "DE03120300000000202051"], ["DE02120300000000202051", "de02-1203-0000-0000-2020-51"], ["DE02120300000000202051", "IBAN DEO2120300000000202051"], ["DE02120300000000202051", "PayPal"]] as const) {
      const { invoice, unmapped } = await changed(PAYEE, "ubl", [from, to], ["BYLADEM1001", "SE:BANKGIRO"])
      expect(invoice.payment).toEqual({ method: "transfer", code: "30", accountName: "Muster" })
      expect(unmapped.map((u) => [u.value, u.reason, u.term])).toEqual([[to, "unsupported-value", "BT-84"], ["SE:BANKGIRO", "unsupported-value", "BT-86"]])
    }
    // "BANKGIRO" has the form of a BIC, but UBL does not say that it is one.
    expect((await changed(PAYEE, "ubl", ["DE02120300000000202051", "1234567"], ["BYLADEM1001", "BANKGIRO"])).invoice.payment).not.toHaveProperty("bic")
    expect((await changed(PAYEE, "ubl", [/<cbc:ID>(?=DE0212)/, '<cbc:ID schemeID="BBAN">'])).invoice.payment).not.toHaveProperty("iban")
    const named = await changed(PAYEE, "ubl", [/<cbc:ID>(?=DE0212)/, '<cbc:ID schemeID="IBAN">'], [/<cbc:ID>(?=BYLA)/, '<cbc:ID schemeID="BIC">'])
    expect(named).toMatchObject({ invoice: { payment: PAYEE.payment }, unmapped: [] })
    for (const syntax of SYNTAXES) {
      const debtor = await changed(directDebit, syntax, ["DE02120300000000202051", "1234567"])
      expect(debtor.invoice.payment).toEqual({ method: "sepa-direct-debit", mandateId: "M-1", code: "59", creditorId: "DE98ZZZ09999999999", ...(syntax === "ubl" ? { creditorIdOwner: "seller" } : {}), reference: "R-1" })
      expect(debtor.unmapped).toMatchObject([{ value: "1234567", reason: "unsupported-value", term: "BT-91" }])
    }
  })

  it("never takes a damaged IBAN for a domestic account number", async () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const digits = (n: number) => Array.from({ length: n }, () => random(10)).join("")
    const any = () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[random(36)]!
    const remainder = (iban: string) => [...(iban.slice(4) + iban.slice(0, 4))].map((c) => parseInt(c, 36)).join("").match(/.{1,7}/g)!.reduce((rest, part) => Number(BigInt(`${rest}${part}`) % 97n), 0)
    const valid = (country: string, bban: string) => `${country}${String(98 - remainder(`${country}00${bban}`)).padStart(2, "0")}${bban}`
    const at = (s: string, i: number, count: number, instead: string) => s.slice(0, i) + instead + s.slice(i + count)
    const DAMAGES: ReadonlyArray<(iban: string) => string> = [
      (s) => { const i = random(s.length - 1); return at(s, i, 2, s[i + 1]! + s[i]!) },
      (s) => at(s, random(s.length), 1, ""),
      (s) => at(s, random(s.length + 1), 0, any()),
      (s) => at(s, random(s.length), 1, any()),
      // In the country: a wrong, missing or misread one.
      (s) => at(s, random(2), 1, any()),
      (s) => at(s, random(2), 1, ""),
      (s) => s.slice(2),
      (s) => digits(2) + s.slice(2),
      (s) => digits(1) + s.slice(2),
      (s) => s.toLowerCase(),
      (s) => s.slice(0, 2).toLowerCase() + s.slice(2),
    ]
    const FORMATS: ReadonlyArray<(iban: string) => string> = [(s) => s, (s) => s, (s) => s.replace(/.{4}(?=.)/g, "$& "), (s) => s.replace(/.{4}(?=.)/g, "$&-"), (s) => `IBAN ${s}`, (s) => `IBAN: ${s}`, (s) => `iban:${s}`]
    const [ubl, cii] = [await write(PAYEE, "ubl"), (await write(PAYEE, "cii")).replaceAll("ram:IBANID", "ram:ProprietaryID")]
    const countries: ReadonlyArray<readonly [string, number]> = [["DE", 18], ["AT", 16], ["BE", 12], ["NO", 11], ["DK", 14], ["ES", 20], ["PL", 24], ["FI", 14], ["CZ", 20]]
    const expectNoAccount = async (value: string) => {
      for (const xml of [ubl, cii]) {
        const { invoice, unmapped } = await readInvoice(xml.replace("DE02120300000000202051", value))
        expect(invoice.payment, value).not.toHaveProperty("accountId")
        // A lucky change can give another valid IBAN.
        if (!("iban" in invoice.payment!)) expect(unmapped.map((u) => u.value), value).toContain(value)
      }
    }
    for (const value of ["IBAN: DE0212030000", "D302120300000000202051", "IBAN 1234567", "NL91ABNA0417164300 "]) await expectNoAccount(value)
    for (let i = 0; i < 3000; i++) {
      const [country, length] = countries[random(countries.length)]!
      const iban = valid(country, digits(length))
      await expectNoAccount(FORMATS[random(FORMATS.length)]!(DAMAGES[i % DAMAGES.length]!(iban)))
    }
    // Numbers that clearly are none.
    for (const value of ["1234567", "123-4567", "01-0902-0068389-00", "12 34 56 78", "021000021/1234567", "032180000118359719"])
      for (const xml of [ubl, cii]) expect((await readInvoice(xml.replace("DE02120300000000202051", value))).invoice.payment).toMatchObject({ method: "transfer", accountId: value })
  })

  it("takes code 42 for a transfer only with an account that is read", async () => {
    const read = (account: string) => changed(PAYEE, "ubl", [">30<", ' name="Konto">42<'], [/<cbc:ID>DE0212[^<]*/, account])
    expect((await read('<cbc:ID schemeID="IBAN">DE02120300000000202051')).invoice.payment).toMatchObject({ method: "transfer", code: "42", iban: "DE02120300000000202051" })
    expect((await read("<cbc:ID>1234567")).invoice.payment).toMatchObject({ method: "transfer", code: "42", accountId: "1234567", bic: "BYLADEM1001" })
    for (const [account, reason] of [['<cbc:ID schemeID="BBAN">DE02120300000000202051', "conflict"], ["<cbc:ID>DE03120300000000202051", "unsupported-value"]] as const) {
      const { invoice, unmapped } = await read(account)
      expect(invoice.payment).toEqual({ method: "other", code: "42", text: "Konto" })
      expect(unmapped.map((u) => [u.reason, u.term])).toEqual([[reason, "BT-84"], ["no-field", "BT-85"], ["no-field", "BT-86"]])
    }
  })

  it("does not guess the method of payment", async () => {
    for (const syntax of SYNTAXES) {
      const code = syntax === "ubl" ? /<cbc:PaymentMeansCode>.*/ : /<ram:TypeCode>5[89]<.*/
      const debit = await changed(directDebit, syntax, [">59<", ">49<"])
      // Not SEPA, which the code says: createInvoice has one method for both.
      expect(debit).toMatchObject({ invoice: { payment: { method: "sepa-direct-debit", code: "49", mandateId: "M-1" } }, unmapped: [] })
      expect((await changed(directDebit, syntax, [code, ""])).invoice.payment).toEqual({ method: "other", reference: "R-1" })
      const transfer = await changed(minimal, syntax, [code, ""])
      expect(transfer.invoice).not.toHaveProperty("payment")
      expect(transfer.unmapped).toMatchObject([{ value: "DE02120300000000202051", reason: "no-field", term: "BT-84" }])
    }
  })

  it("does not take a total that includes another tax for the VAT", async () => {
    const ubl = '<cac:TaxSubtotal><cbc:TaxAmount currencyID="EUR">3.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cac:TaxScheme><cbc:ID>OTHER</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>'
    const cii = "<ram:ApplicableTradeTax><ram:CalculatedAmount>3.00</ram:CalculatedAmount><ram:TypeCode>OTHER</ram:TypeCode></ram:ApplicableTradeTax><ram:SpecifiedTradePaymentTerms>"
    for (const [syntax, before, after] of [["ubl", "</cac:TaxTotal>", ubl], ["cii", "<ram:SpecifiedTradePaymentTerms>", cii]] as const) {
      const { totals, unmapped } = await changed(minimal, syntax, [before, after])
      expect(totals).not.toHaveProperty("vat")
      expect(totals.vatBreakdown).toEqual([{ category: "S", rate: "19", taxable: "1140.00", tax: "216.60" }])
      expect(unmapped).toContainEqual(expect.objectContaining({ value: "216.60", reason: "conflict" }))
    }
  })

  it("finds the VAT by its currency, not by its place", async () => {
    const total = (syntax: Syntax, amount: string, currency?: string) => {
      const unit = currency ? ` currencyID="${currency}"` : ""
      return syntax === "ubl" ? `<cac:TaxTotal><cbc:TaxAmount${unit}>${amount}</cbc:TaxAmount></cac:TaxTotal>` : `<ram:TaxTotalAmount${unit}>${amount}</ram:TaxTotalAmount>`
    }
    for (const syntax of SYNTAXES) {
      const vat = async (currency: string | undefined, accounting: string | undefined, ...totals: ReadonlyArray<string>) => {
        const [tax, own, code] = syntax === "ubl" ? [/<cac:TaxTotal>[^]*<\/cac:TaxTotal>/, /<cbc:DocumentCurrencyCode>.*/, "cbc:DocumentCurrencyCode"] : [/<ram:TaxTotalAmount.*/, /<ram:InvoiceCurrencyCode>.*/, "ram:InvoiceCurrencyCode"]
        const accountingCode = syntax === "ubl" ? "cbc:TaxCurrencyCode" : "ram:TaxCurrencyCode"
        const codes = `<!-- -->${accounting ? `<${accountingCode}>${accounting}</${accountingCode}>` : ""}${currency ? `<${code}>${currency}</${code}>` : ""}`
        const result = await changed(minimal, syntax, [tax, totals.join("")], [own, codes])
        for (const amount of ["500", "400"]) expect(strings([result.totals.vat ?? [], result.invoice.taxCurrency, result.unmapped]).filter((v) => v === amount).length).toBe(totals.join("").includes(amount) ? 1 : 0)
        return result.totals.vat
      }
      expect(await vat("EUR", "USD", total(syntax, "500"), total(syntax, "400", "EUR"))).toBe("400")
      expect(await vat("EUR", "USD", total(syntax, "500", "USD"), total(syntax, "400", "EUR"))).toBe("400")
      expect(await vat("EUR", "USD", total(syntax, "500", "USD"), total(syntax, "400"))).toBe("400")
      expect(await vat("EUR", undefined, total(syntax, "400"))).toBe("400")
      expect(await vat("EUR", "USD", total(syntax, "500"))).toBeUndefined()
      expect(await vat("EUR", "USD", total(syntax, "500"), total(syntax, "400"))).toBeUndefined()
      expect(await vat("EUR", undefined, total(syntax, "500", "EUR"), total(syntax, "400", "EUR"))).toBeUndefined()
      expect(await vat(undefined, "USD", total(syntax, "500", "USD"), total(syntax, "400", "EUR"))).toBeUndefined()
      expect(await vat(undefined, "USD", total(syntax, "500", "USD"))).toBeUndefined()
    }
  })

  it("does not mix currencies if the invoice does not state one", async () => {
    const discounted: InvoiceInput = { ...minimal, allowances: [{ reason: "Rabatt", percent: 10, baseAmount: "100.00", vat: { category: "S", rate: 19 } }] }
    const { invoice, totals, unmapped } = await changed(discounted, "ubl", [/<cbc:DocumentCurrencyCode>.*/, ""], [/(<cbc:BaseAmount currencyID=")EUR/, "$1USD"])
    expect(invoice.allowances).toEqual([{ reason: "Rabatt", vat: { category: "S", rate: "19" } }])
    expect(totals).toMatchObject({ lines: [{ id: "1" }] })
    expect(totals).not.toHaveProperty("due")
    expect(unmapped.map((u) => `${u.value} ${u.attributes?.["currencyID"]} ${u.reason}`)).toEqual(expect.arrayContaining(["10.00 EUR conflict", "100.00 USD conflict", "10 undefined conflict"]))
  })

  it("gives no value for an element that contains elements or is nil", async () => {
    for (const [content, reason] of [['>1<x xmlns="">2</x>3.00<', "unsupported-value"], ['><x xmlns="">-</x>13.00<', "unsupported-value"], [' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true">13.00<', "conflict"]] as const) {
      const { totals, unmapped } = await changed(minimal, "ubl", [/(<cbc:PayableAmount[^>]*)>[^<]*</, `$1${content}`])
      expect(totals).not.toHaveProperty("due")
      expect(unmapped[0]).toMatchObject({ location: expect.stringContaining("PayableAmount"), reason })
    }
    const { totals } = await changed(minimal, "ubl", [/(<cbc:PayableAmount[^>]*>)[^<]*/, "$1 1<!-- 9 -->3<![CDATA[.0]]><?x 9?>0 "])
    expect(totals.due).toBe("13.00")
  })

  it("reports attributes of XML Schema unless they say nothing", async () => {
    const xsi = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    const { unmapped } = await changed(minimal, "ubl", ["<cbc:BuyerReference>", `<cbc:AccountingCost ${xsi} xsi:nil="true"/><cbc:BuyerReference ${xsi} xsi:nil="false" xsi:schemaLocation="a b" xsi:type="x">`])
    expect(brief({ unmapped } as unknown as ReadResult)).toEqual([["/ubl:Invoice[1]/cbc:BuyerReference[1]/@xsi:type", "x", "no-field"]])
  })

  it("does not read a type that contradicts the document", async () => {
    for (const [typeCode, stated] of [["381", "380"], ["380", "381"]] as const) {
      const { invoice, unmapped } = await changed({ ...minimal, typeCode }, "ubl", [`TypeCode>${typeCode}<`, `TypeCode>${stated}<`])
      expect(invoice).not.toHaveProperty("typeCode")
      expect(unmapped).toMatchObject([{ value: stated, reason: "conflict" }])
    }
  })

  it("reads type 81, which both UBL documents may have", async () => {
    for (const typeCode of ["380", "381"] as const) expect(await changed({ ...minimal, typeCode }, "ubl", [`TypeCode>${typeCode}<`, "TypeCode>81<"])).toMatchObject({ invoice: { typeCode: "81" }, unmapped: [] })
  })

  it("says whether an adjustment without an amount was a charge", async () => {
    for (const indicator of ["true", "false"]) {
      const { invoice, unmapped } = await changed(minimal, "ubl", ["<cac:Item>", `<cac:AllowanceCharge><cbc:ChargeIndicator>${indicator}</cbc:ChargeIndicator><cbc:Amount currencyID="USD">12</cbc:Amount></cac:AllowanceCharge><cac:Item>`])
      expect(invoice.lines).toEqual((await readInvoice(await write(minimal, "ubl"))).invoice.lines)
      expect(unmapped.map((u) => [u.value, u.reason])).toEqual([[indicator, "no-field"], ["12", "conflict"]])
    }
  })

  it("has terms that are text, whatever the codes are", async () => {
    for (const code of ["constructor", "toString", "__proto__"]) {
      const { unmapped } = await changed(minimal, "cii", ["</ram:ApplicableHeaderTradeAgreement>", `<ram:AdditionalReferencedDocument><ram:IssuerAssignedID>D</ram:IssuerAssignedID><ram:TypeCode>${code}</ram:TypeCode></ram:AdditionalReferencedDocument></ram:ApplicableHeaderTradeAgreement>`])
      expect(structuredClone(unmapped)).toMatchObject([{ value: "D", reason: "no-field" }, { value: code }])
      expect(unmapped[0]).not.toHaveProperty("term")
    }
  })

  it("reports the type of an ordinary project reference", async () => {
    const { invoice, unmapped } = await changed(minimal, "ubl", ["<cac:AccountingSupplierParty>", "<cac:ProjectReference><cbc:ID>P</cbc:ID><cbc:DocumentTypeCode>999</cbc:DocumentTypeCode></cac:ProjectReference><cac:AccountingSupplierParty>"])
    expect(invoice.projectReference).toBe("P")
    expect(unmapped).toMatchObject([{ value: "999", reason: "no-field" }])
  })

  it("does not take groups and information for lines of the invoice", async () => {
    for (const [status, count] of [["DETAIL", 1], ["GROUP", 0], ["INFORMATION", 0]] as const) {
      const { invoice, totals, unmapped } = await changed(minimal, "cii", [/(<ram:LineID>1<\/ram:LineID>)/, `$1<ram:LineStatusReasonCode>${status}</ram:LineStatusReasonCode>`])
      expect([invoice.lines.length, totals.lines.length]).toEqual([count, count])
      expect(unmapped.some((u) => u.value === "95.00")).toBe(!count)
    }
  })

  it("only takes what says so for a tax number", async () => {
    for (const [scheme, taxNumber] of [["TAX", "29/815/08154"], ["VA", undefined], ["LOC", undefined]] as const) {
      const { invoice } = await changed(full, "ubl", [">FC<", `>${scheme}<`])
      expect(invoice.seller?.taxNumber).toBe(taxNumber)
      expect(invoice.seller?.vatId).toBe("DE123456789")
    }
  })

  it("does not read a price for an unknown quantity", async () => {
    const input: InvoiceInput = { ...minimal, lines: [{ ...minimal.lines[0]!, priceBaseQuantity: 2 }] }
    for (const syntax of SYNTAXES)
      for (const [from, to] of [[/(<\w+:Bas(?:e|is)Quantity[^>]*>)2</, "$1two<"], [/(<\w+:(?:Invoiced|Billed)Quantity) unitCode="HUR"/, "$1"]] as const)
        expect((await changed(input, syntax, [from, to])).invoice.lines[0]).not.toHaveProperty("unitPrice")
  })

  it("reads XML that mentions a PDF", async () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:Note>Attached as %PDF-1.7</cbc:Note></Invoice>'
    for (const input of [xml, new TextEncoder().encode(xml), new TextEncoder().encode(`\uFEFF${xml}`)]) expect((await readInvoice(input)).invoice.notes).toEqual(["Attached as %PDF-1.7"])
  })

  it("reads any prefix, and content in comments, CDATA and entities as XML means it", async () => {
    const xml = (await write(minimal, "ubl")).replace(/\bcbc\b/g, "b").replace(">RE-2026-0042<", "> RE<!-- no -->-<![CDATA[<2026>]]>&amp;1\n<")
    expect((await readInvoice(xml)).invoice.number).toBe("RE-<2026>&1")
  })

  it("reads what only the full parser reads, and the declared encoding", async () => {
    const xml = await write(full, "cii")
    const { invoice } = await readInvoice(xml)
    // Very long documents are left to the full parser.
    expect((await readInvoice(xml + " ".repeat(8_000_001))).invoice).toEqual(invoice)
    const latin1 = Buffer.from((await write(minimal, "ubl")).replace("UTF-8", "ISO-8859-1"), "latin1")
    expect((await readInvoice(latin1)).invoice.seller?.address?.line1).toBe("Hauptstraße 1")
  })

  it("reads PDFs and names their other files", async () => {
    const xml = await write(minimal, "cii")
    const bytes = new TextEncoder().encode(xml)
    const pdf = await makePdf([{ name: "terms.txt", bytes: new Uint8Array([65]) }, { name: "factur-x.xml", bytes }], { compress: true })
    const fromPdf = await readInvoice(pdf)
    const fromXml = await readInvoice(xml)
    expect(fromPdf).toEqual({ ...fromXml, document: { ...fromXml.document, source: "pdf", attachment: "factur-x.xml", otherFiles: ["terms.txt"] } })
    expect(await readInvoice(pdf.buffer as ArrayBuffer)).toEqual(fromPdf)
  })

  it("rejects what is not an invoice with an InputError", async () => {
    const pdf = await makePdf([{ name: "a.txt", bytes: new Uint8Array([65]) }])
    for (const [input, message] of [["", /./], ["hello", /./], ["<a>", /./], ["<Invoice/>", /root element/], ["<!DOCTYPE a><a/>", /DOCTYPE/], ["<a>".repeat(5000), /./], [pdf, /no invoice XML/]] as const) {
      const error = await readInvoice(input).catch((e: unknown) => e)
      expect(error, String(input).slice(0, 20)).toBeInstanceOf(InputError)
      expect((error as Error).message).toMatch(message)
    }
    expect(await Effect.runPromise(Beleglint.readInvoice("<a/>").pipe(Effect.catchTag("beleglint/InputError", () => Effect.succeed("caught"))))).toBe("caught")
    expect((await Effect.runPromise(Beleglint.readInvoice(await write(minimal, "ubl")))).invoice.number).toBe(minimal.number)
  })

  it("reads many VAT totals in the currency of the tax declaration as fast as others", async () => {
    const xml = (await write(minimal, "cii")).replace("<ram:InvoiceCurrencyCode>", "<ram:TaxCurrencyCode>PLN</ram:TaxCurrencyCode><ram:InvoiceCurrencyCode>")
    const timeFor = async (currency: string) => {
      const many = xml.replace("<ram:TaxTotalAmount", `${`<ram:TaxTotalAmount currencyID="${currency}">1</ram:TaxTotalAmount>`.repeat(300_000)}<ram:TaxTotalAmount`)
      const start = performance.now()
      await readInvoice(many)
      return performance.now() - start
    }
    const others = await timeFor("EUR")
    expect((await timeFor("PLN")) / others).toBeLessThan(4)
  }, 60_000)

  it("stays fast on hostile documents", async () => {
    const root = (content: string) => `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${content}</Invoice>`
    const n = 200_000
    const digits = "9".repeat(3_000_000)
    const start = performance.now()
    expect((await readInvoice(root("<a>1</a>".repeat(n)))).unmapped).toHaveLength(n)
    expect((await readInvoice(root("<cbc:Note>1</cbc:Note>".repeat(n)))).invoice.notes).toHaveLength(n)
    await readInvoice(root(`<cbc:ID>a${" ".repeat(3_000_000)}b</cbc:ID>`))
    await readInvoice(root(`<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>${digits}</cbc:MultiplierFactorNumeric><cbc:Amount>1</cbc:Amount><cbc:BaseAmount>${digits}</cbc:BaseAmount></cac:AllowanceCharge>`))
    await readInvoice(root("x<a>".repeat(190) + "</a>".repeat(190)))
    expect(performance.now() - start).toBeLessThan(10_000)
  })
})

describe("compareInvoices", () => {
  const convert = async (xml: string, syntax: Syntax) => {
    const before = await readInvoice(xml)
    return compareInvoices(before, await readInvoice(await write(before.invoice, syntax)))
  }
  it("finds nothing after a complete conversion", async () => {
    for (const input of [minimal, full, directDebit, card, cash, ...Array.from({ length: 200 }, (_, i) => randomInvoice(i + 1))])
      for (const [from, to] of [["ubl", "cii"], ["cii", "ubl"]] as const) {
        // Only UBL says whose creditor identifier it is. With a payee, that makes a difference.
        const isOpen = input.payment.method === "sepa-direct-debit" && input.payee
        expect((await convert(await write(input, from), to)).map((d) => d.path)).toEqual(isOpen ? [["invoice", "payment", "creditorIdOwner"]] : [])
      }
  })

  it("finds what createInvoice fills in or calculates differently", async () => {
    const credit = await write({ ...minimal, typeCode: "381" }, "ubl")
    expect(await convert(credit.replace(/<cbc:CreditNoteTypeCode>.*/, ""), "cii")).toEqual([{ path: ["invoice", "typeCode"], after: "380" }])
    expect((await convert(credit.replace(">381<", ">380<"), "cii")).map((d) => d.path)).toEqual([["invoice", "typeCode"], ["unmapped", 0]])
    const xml = await write(minimal, "ubl")
    expect(await convert(xml.replace(/<cbc:DocumentCurrencyCode>.*/, "").replaceAll(' currencyID="EUR"', ""), "cii")).toEqual([{ path: ["invoice", "currency"], after: "EUR" }])
    const line = xml.replace(/(<cbc:LineExtensionAmount[^>]*>)1140.00(?=<\/cbc:LineExtensionAmount>\s*<cac:Item>)/, "$11141.00")
    expect(await convert(line, "cii")).toEqual([{ path: ["totals", "lines", 0, "net"], before: "1141.00", after: "1140.00" }])
  })

  it("tells an invoice from a credit note without a type code", async () => {
    const read = async (typeCode: "380" | "381", syntax: Syntax) => readInvoice((await write({ ...minimal, typeCode }, syntax)).replace(/<cbc:\w+TypeCode>38.*|<ram:TypeCode>38.*/, ""))
    const [invoice, credit, neither] = [await read("380", "ubl"), await read("381", "ubl"), await read("381", "cii")]
    expect([invoice, credit, neither].map((r) => r.invoice.typeCode)).toEqual([undefined, undefined, undefined])
    expect(compareInvoices(invoice, credit)).toEqual([{ path: ["document", "syntax"], before: "ubl-invoice", after: "ubl-creditnote" }])
    expect(compareInvoices(neither, credit)).toEqual([{ path: ["document", "syntax"], before: "cii", after: "ubl-creditnote" }])
    expect(compareInvoices(credit, credit)).toEqual([])
  })

  it("tells a missing VAT rate from 0, except where the category has no other", async () => {
    for (const [category, isSame] of [["S", false], ["M", false], ["L", false], ["Z", true]] as const) {
      const xml = await write({ ...minimal, lines: [{ ...minimal.lines[0]!, vat: { category, rate: category === "Z" ? undefined : category === "S" ? 7 : 0 } }] }, "ubl")
      const stated = xml.replaceAll("<cbc:Percent>7</cbc:Percent>", "<cbc:Percent>0</cbc:Percent>")
      const [line, breakdown] = [/(<cac:ClassifiedTaxCategory>[^]*?)<cbc:Percent>0<\/cbc:Percent>/, /(<cac:TaxSubtotal>[^]*?)<cbc:Percent>0<\/cbc:Percent>/].map((place) => stated.replace(place, "$1"))
      expect(line).not.toBe(stated)
      expect(breakdown).not.toBe(stated)
      const before = await readInvoice(stated)
      expect(compareInvoices(before, await readInvoice(line!)), category).toEqual(isSame ? [] : [{ path: ["invoice", "lines", 0, "vat", "rate"], before: "0" }])
      expect(compareInvoices(before, await readInvoice(breakdown!)).length, category).toBe(isSame ? 0 : 2)
    }
  })

  it("pairs entries of the VAT breakdown that are the same before those of the same kind", async () => {
    const result = await readInvoice(await write(minimal, "ubl"))
    const withBreakdown = (...vatBreakdown: ReadResult["totals"]["vatBreakdown"]) => ({ ...result, totals: { ...result.totals, vatBreakdown } })
    const [a, b, c] = [{ category: "E", rate: "0", taxable: "10.00", tax: "0.00", exemptionReason: "A" }, { category: "E", taxable: "20.00", tax: "0.00", exemptionReason: "B" }, { category: "E", rate: "0", taxable: "30.00", tax: "0.00", exemptionReason: "B" }]
    expect(compareInvoices(withBreakdown(a, b), withBreakdown({ ...b, rate: "0.00" }, a))).toEqual([])
    expect(compareInvoices(withBreakdown(a, b), withBreakdown(c, a))).toEqual([{ path: ["totals", "vatBreakdown", 1, "taxable"], before: "20.00", after: "30.00" }])
    expect(compareInvoices(withBreakdown(a, a), withBreakdown(a))).toEqual([{ path: ["totals", "vatBreakdown", 1], before: a }])
  })

  it("tells a missing amount from 0, except where createInvoice leaves out a 0", async () => {
    const xml = await write({ ...minimal, prepaidAmount: "1356.60" }, "ubl")
    expect(await convert(xml.replace(/<cbc:PayableAmount.*/, ""), "cii")).toEqual([{ path: ["totals", "due"], after: "0.00" }])
    expect(await convert((await write(minimal, "ubl")).replace("<cbc:PayableAmount", '<cbc:PrepaidAmount currencyID="EUR">0.00</cbc:PrepaidAmount><cbc:PayableAmount'), "cii")).toEqual([])
    const result = await readInvoice(xml)
    const priced = { ...result, invoice: { ...result.invoice, lines: [{ ...result.invoice.lines[0]!, priceBaseQuantity: "0" }] } }
    expect(compareInvoices(result, priced)).toEqual([{ path: ["invoice", "lines", 0, "priceBaseQuantity"], after: "0" }])
  })

  it("compares the VAT breakdown in any order and names the right entry", async () => {
    const result = await readInvoice(await write(full, "ubl"))
    const { vatBreakdown } = result.totals
    const withBreakdown = (entries: typeof vatBreakdown) => ({ ...result, totals: { ...result.totals, vatBreakdown: entries } })
    expect(vatBreakdown.length).toBe(3)
    expect(compareInvoices(result, withBreakdown([...vatBreakdown].reverse()))).toEqual([])
    vatBreakdown.forEach((entry, i) => {
      expect(compareInvoices(result, withBreakdown(vatBreakdown.map((e) => (e === entry ? { ...e, tax: "0.99" } : e)).reverse()))).toEqual([{ path: ["totals", "vatBreakdown", i, "tax"], before: entry.tax, after: "0.99" }])
      expect(compareInvoices(result, withBreakdown(vatBreakdown.filter((e) => e !== entry)))).toEqual([{ path: ["totals", "vatBreakdown", i], before: entry }])
    })
    expect(compareInvoices(withBreakdown([]), result).map((d) => d.path.at(-1))).toEqual([0, 1, 2])
  })

  it("compares amounts by value and files by content", async () => {
    const result = await readInvoice(await write(full, "ubl"))
    expect(compareInvoices(result, { ...result, totals: { ...result.totals, due: `${result.totals.due}0` } })).toEqual([])
    const file = { ...result.invoice.attachments![0]!, content: new Uint8Array([1]) }
    expect(compareInvoices(result, { ...result, invoice: { ...result.invoice, attachments: [file, ...result.invoice.attachments!.slice(1)] } }).map((d) => d.path)).toEqual([["invoice", "attachments", 0, "content"]])
  })
})

describe("types", () => {
  it("lets every field be missing, but not be a number or go unnoticed", () => {
    const empty: ReceivedInvoice = { lines: [{}] }
    const discount: ReceivedAdjustment = { amount: "1.00" }
    // @ts-expect-error amounts are strings
    const wrong: ReceivedAdjustment = { amount: 1 }
    // @ts-expect-error a field of the type is not given, so its reader was forgotten
    fields<{ a?: string; b?: string }>({ a: "1" })
    expect([empty, discount, wrong]).toHaveLength(3)
  })
})
