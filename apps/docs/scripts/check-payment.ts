// The panel at the top of the viewer says who pays whom, how much, until when and where to. It must not
// state anything as certain that the file says in two ways. Every file here is the sample with one change.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createInvoice, type InvoiceInput } from "beleglint/create"
import { readInvoice } from "beleglint/read"
import { render, textOf } from "./render-viewer.ts"

const failures: string[] = []
const test = async (name: string, run: () => Promise<void>) => {
  await run().catch((e: Error) => failures.push(`${name}: ${e.message.split("\n").slice(0, 12).join("\n  ")}`))
}

const ubl = readFileSync(join(import.meta.dirname, "../public/samples/valid.xml"), "utf8")
const { invoice } = await readInvoice(ubl)
const { xml: cii } = await createInvoice(invoice as InvoiceInput, { syntax: "cii", validate: false })
assert.match(cii, /CrossIndustryInvoice/)

const swap = (xml: string, ...changes: ReadonlyArray<readonly [RegExp | string, string]>) =>
  changes.reduce((text, [from, to]) => {
    const changed = text.replace(from, to)
    assert.notEqual(changed, text, `the sample no longer has ${from}`)
    return changed
  }, xml)
/** The panel and the whole page as text, with one space between elements. */
const show = async (xml: string, locale: "en" | "de" = "en") => {
  const html = render({ result: await readInvoice(xml), name: "x.xml", locale })
  assert.ok(!/<dd>(<[^>]*>)*<\/dd>/.test(html), "a label without a value")
  const plain = (part: string) => textOf(part).replace(/\u0001+/g, " ").replace(/\s+/g, " ")
  const panel = /<section class="pay".*?<\/section>/s.exec(html)![0]
  return { panel: plain(panel), page: plain(html), links: panel.includes('href="#viewer-rest"') }
}
type Page = Awaited<ReturnType<typeof show>>
const has = ({ panel }: Page, ...parts: ReadonlyArray<string | RegExp>) => {
  for (const part of parts) assert.ok(typeof part === "string" ? panel.includes(part) : part.test(panel), `“${part}” is not in: ${panel}`)
}
const hasNot = ({ panel }: Page, ...parts: ReadonlyArray<string | RegExp>) => {
  for (const part of parts) assert.ok(typeof part === "string" ? !panel.includes(part) : !part.test(panel), `“${part}” is in: ${panel}`)
}
const contradicts = (page: Page, about: string) => {
  has(page, `contradicts itself about ${about}`)
  assert.ok(page.links, "no link to the details")
}
const SELLER = "Musterbüro GmbH"
const PAYABLE = '<cbc:PayableAmount currencyID="EUR">1297.00</cbc:PayableAmount>'
const TYPE = "<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>"
const DUE = "<cbc:DueDate>2026-12-31</cbc:DueDate>"
const ACCOUNT = /<cac:PayeeFinancialAccount>.*?<\/cac:PayeeFinancialAccount>/s
const party = (inside: string) => `<cac:PayeeParty>${inside}</cac:PayeeParty>`
const called = (name: string) => `<cac:PartyName><cbc:Name>${name}</cbc:Name></cac:PartyName>`
const withPayee = (...payees: ReadonlyArray<string>) => swap(ubl, ["<cac:PaymentMeans>", `${payees.join("")}<cac:PaymentMeans>`])

await test("an ordinary invoice", async () => {
  for (const xml of [ubl, cii]) {
    const page = await show(xml)
    has(page, "€1,297.00", "by 31 December 2026", `Payee ${SELLER}`, "DE02 1203 0000 0000 2020 51", "The buyer owes the seller this amount.")
    hasNot(page, "contradicts", "also states", "not in the expected form", "unclear")
  }
  hasNot(await show(ubl, "de"), "widerspricht")
})

await test("1. the payee", async () => {
  const two = await show(withPayee(party(called("Alpha")), party(called("Beta"))))
  contradicts(two, "who is to be paid")
  has(two, "Name Alpha", "Name Beta")
  hasNot(two, SELLER)
  // The seller is one of them.
  for (const xml of [withPayee(party(called(SELLER)), party(called("Alpha"))), swap(cii, ["<ram:SpecifiedTradeSettlementPaymentMeans>", `${[SELLER, "Alpha"].map((n) => `<ram:PayeeTradeParty><ram:Name>${n}</ram:Name></ram:PayeeTradeParty>`).join("")}$&`])]) {
    const page = await show(xml)
    contradicts(page, "who is to be paid")
    has(page, `Name ${SELLER}`, "Name Alpha")
  }
  const names = await show(withPayee(party(called("Alpha") + called("Beta"))))
  contradicts(names, "who is to be paid")
  hasNot(names, SELLER)
  // Read in part: the identifier is clear, the name is not.
  const part = await show(withPayee(party(`<cac:PartyIdentification><cbc:ID>42</cbc:ID></cac:PartyIdentification>${called("Alpha")}${called("Beta")}`)))
  contradicts(part, "who is to be paid")
  has(part, "Alpha", "Beta", "42")
  hasNot(part, "Pay to someone other")
  // A name where the reader has no field for it.
  const other = await show(withPayee(party("<cac:PartyLegalEntity><cbc:RegistrationName>Alpha</cbc:RegistrationName></cac:PartyLegalEntity>")))
  has(other, "Alpha")
  hasNot(other, `Payee ${SELLER}`)
  const inCii = await show(swap(cii, ["<ram:SpecifiedTradeSettlementPaymentMeans>", ["Alpha", "Beta"].map((n) => `<ram:PayeeTradeParty><ram:Name>${n}</ram:Name></ram:PayeeTradeParty>`).join("") + "<ram:SpecifiedTradeSettlementPaymentMeans>"]))
  contradicts(inCii, "who is to be paid")
  has(inCii, "Alpha", "Beta")
  hasNot(inCii, SELLER)
  // Two sellers: whoever is meant, it is not certain.
  contradicts(await show(swap(ubl, [/<cbc:RegistrationName>Musterbüro GmbH<\/cbc:RegistrationName>/, "$&<cbc:RegistrationName>Other</cbc:RegistrationName>"])), "who is to be paid")
  // One payee is still stated, and a flood of them stays short.
  has(await show(withPayee(party(called("Alpha")))), "Pay to someone other than the seller Alpha")
  const many = await show(withPayee(...Array.from({ length: 500 }, (_, i) => party(called(`Payee${i}`)))))
  has(many, "492 more")
  assert.ok(many.panel.length < 1500)
})

await test("2. the direction", async () => {
  for (const xml of [swap(ubl, [TYPE, TYPE.replace("380", "381")]), swap(ubl, [TYPE, TYPE + TYPE.replace("380", "381")]), swap(cii, [/<ram:TypeCode>380<\/ram:TypeCode>/, "$&<ram:TypeCode>381</ram:TypeCode>"])]) {
    const page = await show(xml)
    contradicts(page, "whether this is an invoice or a credit note")
    has(page, "€1,297.00", "code 381")
    hasNot(page, `Payee ${SELLER}`, "owes the")
    assert.match(page.page, /^ ?Invoice or credit note/)
  }
  // Only the code says it in CII: without a known one, the direction is open.
  for (const to of ["<ram:TypeCode>xyz</ram:TypeCode>", ""]) {
    const page = await show(swap(cii, [/<ram:TypeCode>380<\/ram:TypeCode>/, to]))
    has(page, "does not clearly say whether this is an invoice or a credit note")
    hasNot(page, `Payee ${SELLER}`, "owes the")
  }
})

await test("3. signs", async () => {
  const prepaid = (amount: string) => show(swap(ubl, [PAYABLE, `<cbc:PrepaidAmount currencyID="EUR">${amount}</cbc:PrepaidAmount>${PAYABLE}`]))
  assert.match((await prepaid("100.00")).page, /Already paid −€100\.00/)
  assert.match((await prepaid("-100.00")).page, /Already paid \(−€100\.00 in the file\) \+€100\.00/)
  assert.match((await prepaid("0.00")).page, /Already paid €0\.00/)
  const adjusted = (charge: boolean, amount: string) =>
    show(swap(ubl, ["<cac:TaxTotal>", `<cac:AllowanceCharge><cbc:ChargeIndicator>${charge}</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Why</cbc:AllowanceChargeReason><cbc:Amount currencyID="EUR">${amount}</cbc:Amount></cac:AllowanceCharge><cac:TaxTotal>`]))
  assert.match((await adjusted(false, "10.00")).page, /Allowance Why −€10\.00/)
  assert.match((await adjusted(false, "-10.00")).page, /Allowance Why \(−€10\.00 in the file\) \+€10\.00/)
  assert.match((await adjusted(true, "10.00")).page, /Charge Why \+€10\.00/)
  assert.match((await adjusted(true, "-10.00")).page, /Charge Why −€10\.00/)
})

await test("4. who owes whom", async () => {
  const code = /<ram:TypeCode>380</
  const amount = (value: string) => [/(<ram:DuePayableAmount[^>]*>)1297(\.00)?/, `$1${value}`] as const
  const cases = [
    [[], "€1,297.00", "The buyer owes the seller this amount.", true],
    [[amount("-1297.00")], "−€1,297.00", "The amount due is negative: the seller owes the buyer €1,297.00.", false],
    [[[code, "<ram:TypeCode>381<"]], "€1,297.00", "The seller owes the buyer this amount.", false],
    [[[code, "<ram:TypeCode>381<"], amount("-1297.00")], "−€1,297.00", "The amount due is negative: the buyer owes the seller €1,297.00.", true],
  ] as const
  for (const [changes, shown, words, buyerPays] of cases) {
    const page = await show(swap(cii, ...changes))
    has(page, `Amount due ${shown}`, words)
    assert.equal(page.panel.includes(`Payee ${SELLER}`), buyerPays, words)
  }
  const nothing = await show(swap(cii, amount("0.00")))
  has(nothing, "Nothing is left to pay.")
  hasNot(nothing, "owes")
  // A payee and a direct debit only concern a buyer who has to pay.
  const debit = swap(cii, ["<ram:SpecifiedTradeSettlementPaymentMeans>", "<ram:PayeeTradeParty><ram:Name>Factor</ram:Name></ram:PayeeTradeParty>$&"], [/(<ram:SpecifiedTradeSettlementPaymentMeans>\s*<ram:TypeCode>)58/, "$159"], [/<ram:PayeePartyCreditorFinancialAccount>.*?<\/ram:PayeePartyCreditorFinancialAccount>/s, ""])
  for (const [xml, buyerPays] of [[debit, true], [swap(debit, amount("-1.00")), false], [swap(debit, amount("0.00")), false], [swap(debit, [code, "<ram:TypeCode>381<"]), false]] as const) {
    const page = await show(xml)
    has(page, "Factor")
    assert.equal(page.panel.includes("Pay to someone other than the seller"), buyerPays, page.panel)
    assert.equal(page.panel.includes("Collected by direct debit"), buyerPays, page.panel)
  }
})

// The PDF that beleglint creates uses the same sentences for the same types.
await test("who owes whom, by the type and the payee", async () => {
  const typed = (type: string, ...changes: ReadonlyArray<readonly [RegExp | string, string]>) => swap(cii, ...(type === "380" ? [] : [[/<ram:TypeCode>380</, `<ram:TypeCode>${type}<`] as const]), ...changes)
  const negative = [/(<ram:DuePayableAmount[^>]*>)1297(\.00)?/, "$1-1297.00"] as const
  const payee = ["<ram:SpecifiedTradeSettlementPaymentMeans>", "<ram:PayeeTradeParty><ram:Name>Factor</ram:Name></ram:PayeeTradeParty>$&"] as const
  const debit = [[/(<ram:SpecifiedTradeSettlementPaymentMeans>\s*<ram:TypeCode>)58/, "$159"], [/<ram:PayeePartyCreditorFinancialAccount>.*?<\/ram:PayeePartyCreditorFinancialAccount>/s, ""]] as const
  const words = {
    en: {
      buyer: "The buyer owes the seller this amount.", payee: "The buyer owes this amount, to be paid to the payee named here.", seller: "The seller owes the buyer this amount.",
      negativeInvoice: "The amount due is negative: the seller owes the buyer €1,297.00.", negativeCredit: "The amount due is negative: the buyer owes the seller €1,297.00.", negativePayee: "The amount due is negative: the buyer owes €1,297.00, to be paid to the payee named here.",
      any: /owes/, name: "Payee", missing: "Payee missing", other: "Pay to someone other", collected: "Collected by direct debit", noClaim: "This type of document does not ask for a payment, or does not clearly say who pays.", by: "by 31 December 2026", date: "Due date in the file: 31 December 2026",
    },
    de: {
      buyer: "Diesen Betrag schuldet der Käufer dem Verkäufer.", payee: "Der Käufer schuldet diesen Betrag, zu zahlen an den hier genannten Zahlungsempfänger.", seller: "Diesen Betrag schuldet der Verkäufer dem Käufer.",
      negativeInvoice: "Der offene Betrag ist negativ: Der Verkäufer schuldet dem Käufer 1.297,00 €.", negativeCredit: "Der offene Betrag ist negativ: Der Käufer schuldet dem Verkäufer 1.297,00 €.", negativePayee: "Der offene Betrag ist negativ: Der Käufer schuldet 1.297,00 €, zu zahlen an den hier genannten Zahlungsempfänger.",
      any: /schuldet/, name: "Empfänger", missing: "Empfänger fehlt", other: "Zahlung an jemand anderen", collected: "Wird per Lastschrift eingezogen", noClaim: "Diese Art von Dokument verlangt keine Zahlung oder sagt nicht klar, wer zahlt.", by: "bis 31. Dezember 2026", date: "Fälligkeitsdatum in der Datei: 31. Dezember 2026",
    },
  }
  for (const locale of ["en", "de"] as const) {
    const t = words[locale]
    const says = async (xml: string, sentence: string | undefined, ...more: ReadonlyArray<string>) => {
      const page = await show(xml, locale)
      if (sentence === undefined) hasNot(page, t.any)
      else {
        has(page, sentence)
        assert.equal(page.panel.split(sentence).length, 2)
      }
      has(page, ...more)
      return page
    }
    await says(typed("380"), t.buyer, `${t.name} ${SELLER}`)
    await says(typed("380", negative), t.negativeInvoice)
    await says(typed("381"), t.seller)
    await says(typed("381", negative), t.negativeCredit)
    // 1. Someone else is to be paid.
    await says(typed("380", payee), t.payee, "Factor", t.other)
    await says(typed("393", payee), t.payee, "Factor")
    await says(typed("381", payee, negative), t.negativePayee, "Factor")
    await says(typed("380", payee, negative), t.negativeInvoice)
    await says(typed("381", payee), t.seller)
    // Named where the reader has no field for it, or twice.
    await says(withPayee(party("<cac:PartyLegalEntity><cbc:RegistrationName>Alpha</cbc:RegistrationName></cac:PartyLegalEntity>")), t.payee, "Alpha")
    await says(withPayee(party(called("Alpha")), party(called("Beta"))), undefined)
    // An address alone does not say who it is.
    for (const type of ["380", "393"]) {
      const inUbl = swap(withPayee(party("<cac:PostalAddress><cbc:CityName>Hamburg</cbc:CityName></cac:PostalAddress>")), ...(type === "380" ? [] : [[TYPE, TYPE.replace("380", type)] as const]))
      const inCii = typed(type, ["<ram:SpecifiedTradeSettlementPaymentMeans>", "<ram:PayeeTradeParty><ram:PostalTradeAddress><ram:CityName>Hamburg</ram:CityName></ram:PostalTradeAddress></ram:PayeeTradeParty>$&"])
      for (const xml of [inUbl, inCii]) hasNot(await says(xml, undefined, t.missing, "Hamburg"), SELLER)
    }
    // The claim was sold, but it does not say to whom.
    for (const type of ["393", "472", "473", "501"]) hasNot(await says(typed(type), undefined, t.missing), SELLER)
    for (const type of ["396", "502"]) {
      hasNot(await says(typed(type, negative), undefined, t.missing), SELLER)
      await says(typed(type), t.seller)
    }
    await says(typed("393", negative), t.negativeInvoice)
    hasNot(await says(typed("393", ...debit), undefined, t.missing), t.collected)
    // 2. No claim, or not clear who pays: the panel does not ask for a payment in any other way.
    for (const type of ["102", "130", "202", "203", "204", "325", "382", "456", "457", "458", "553", "751", "817", "870", "935"]) {
      hasNot(await says(typed(type), undefined, t.noClaim, t.date, "DE02 1203"), SELLER, t.by)
      hasNot(await says(typed(type, negative), undefined, t.noClaim), SELLER)
      hasNot(await says(typed(type, payee, ...debit), undefined, t.noClaim, `${t.name} Factor`), t.other, t.collected)
    }
    hasNot(await show(swap(ubl, [TYPE, TYPE.replace("380", "325")]), locale), t.any, SELLER)
    has(await show(typed("380", ...debit), locale), t.collected)
  }
})

await test("5. the due date", async () => {
  const two = await show(swap(ubl, [DUE, `${DUE}<cbc:DueDate>2027-01-15</cbc:DueDate>`]))
  contradicts(two, "the due date")
  has(two, "31 December 2026", "15 January 2027")
  hasNot(two, "No due date", "by 31")
  const impossible = await show(swap(ubl, ["2026-12-31", "2026-02-30"]))
  has(impossible, "The due date in the file is not valid.", "2026-02-30")
  hasNot(impossible, "No due date", "March")
  const terms = (date: string) => `<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">${date}</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>`
  const inCii = await show(swap(cii, [/<ram:SpecifiedTradePaymentTerms>.*?<\/ram:SpecifiedTradePaymentTerms>/s, terms("20261231") + terms("20270115")]))
  contradicts(inCii, "the due date")
  has(inCii, "31 December 2026", "15 January 2027")
  // The place of a credit note, in an invoice.
  const elsewhere = [/<cbc:PaymentMeansCode>58<\/cbc:PaymentMeansCode>/, "$&<cbc:PaymentDueDate>2027-01-15</cbc:PaymentDueDate>"] as const
  contradicts(await show(swap(ubl, elsewhere)), "the due date")
  const alone = await show(swap(ubl, elsewhere, [DUE, ""]))
  has(alone, "15 January 2027")
  hasNot(alone, "No due date")
  has(await show(swap(ubl, [DUE, ""])), "No due date stated")
})

await test("discounts for early payment", async () => {
  const input = { ...invoice, issueDate: "2026-12-01", paymentTerms: "Please state the number", paymentDiscounts: [{ percent: "2.5", days: 14 }, { percent: 3, until: "2026-12-05", baseAmount: "100.00" }] } as unknown as InvoiceInput
  const versions = [await createInvoice(input, { syntax: "ubl", validate: false }), await createInvoice(input, { syntax: "cii", validate: false }), await createInvoice<"extended">(input, { syntax: "cii", profile: "extended", validate: false })]
  for (const { xml } of versions) {
    const page = await show(xml)
    has(page, "€1,297.00", "by 31 December 2026", "Discount 2.5% off if paid by 15 December 2026 (€32.43)", "Discount 3% off €100.00 if paid by 5 December 2026 (€3.00)", "Terms Please state the number")
    hasNot(page, "SKONTO", "contradicts")
    has(await show(xml, "de"), "Skonto 2,5\u00a0% Skonto bei Zahlung bis 15. Dezember 2026 (32,43\u00a0€)".replaceAll("\u00a0", " "))
  }
  const wrong = await show(swap(versions[2]!.xml, ["<ram:ActualDiscountAmount>32.43<", "<ram:ActualDiscountAmount>20.00<"]))
  has(wrong, "2.5% off if paid by 15 December 2026", "The file also states a discount of €20.00, which the percentage does not give.")
  hasNot(wrong, "€32.43")
})

await test("the amount, the account and the method", async () => {
  for (const [change, ...values] of [
    [[PAYABLE, `${PAYABLE}${PAYABLE.replace("1297.00", "5.00")}`], "€1,297.00", "€5.00"],
    [[PAYABLE, PAYABLE.replace("EUR", "USD")], "US$1,297.00"],
    [["<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>", "$&<cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode>"], "Currency EUR", "Currency USD", "1,297.00"],
  ] as const) {
    const page = await show(swap(ubl, change))
    contradicts(page, "the amount due")
    has(page, ...values)
    hasNot(page, "owes the", /^ ?Amount due [^a-z]*1,297/)
  }
  const text = await show(swap(ubl, [PAYABLE, PAYABLE.replace("1297.00", "abc")]))
  has(text, "The amount due is not in the expected form.", "abc")

  const second = "DE75512108001245126199"
  const [account] = ACCOUNT.exec(ubl)!
  const [means] = /<cac:PaymentMeans>.*?<\/cac:PaymentMeans>/s.exec(ubl)!
  for (const change of [
    [ACCOUNT, `${account}${account.replace(/DE\d+/, second)}`],
    [means, `${means}${means.replace(/DE\d+/, second).replace("58", "59")}`],
  ] as const) {
    const page = await show(swap(ubl, change))
    contradicts(page, "how to pay")
    has(page, "DE02 1203", "DE75 5121 0800 1245 1261 99")
  }
  const methods = await show(swap(ubl, [/<cbc:PaymentMeansCode>58<\/cbc:PaymentMeansCode>/, "$&<cbc:PaymentMeansCode>59</cbc:PaymentMeansCode>"]))
  contradicts(methods, "how to pay")
  has(methods, "SEPA bank transfer (code 58)", "SEPA direct debit (code 59)", /DE02/)
  hasNot(methods, "does not say how to pay", "Collected")
  // Several accounts for the same method are an offer, not a contradiction.
  hasNot(await show(swap(ubl, [means, `${means}${means.replace(/DE\d+/, second)}`])), "contradicts")
})

await test("identical copies", async () => {
  // They break a rule, but do not contradict anything.
  const twice = (xml: string, element: RegExp) => swap(xml, [element, "$&$&"])
  for (const element of [/<cbc:InvoiceTypeCode>.*?<\/cbc:InvoiceTypeCode>/, /<cbc:DueDate>.*?<\/cbc:DueDate>/, /<cbc:PayableAmount.*?<\/cbc:PayableAmount>/, /<cbc:DocumentCurrencyCode>.*?<\/cbc:DocumentCurrencyCode>/, /<cbc:PaymentMeansCode>.*?<\/cbc:PaymentMeansCode>/, ACCOUNT, /<cac:LegalMonetaryTotal>.*?<\/cac:LegalMonetaryTotal>/s, /<cbc:RegistrationName>Musterbüro GmbH<\/cbc:RegistrationName>/])
    for (const locale of ["en", "de"] as const) {
      const page = await show(twice(ubl, element), locale)
      hasNot(page, /contradicts|widerspricht/)
      has(page, `${locale === "en" ? "Payee" : "Empfänger"} ${SELLER}`, "DE02 1203 0000 0000 2020 51")
    }
  for (const element of [/<ram:TypeCode>380<\/ram:TypeCode>/, /<ram:DuePayableAmount.*?<\/ram:DuePayableAmount>/, /<ram:DueDateDateTime>.*?<\/ram:DueDateDateTime>/s]) hasNot(await show(twice(cii, element)), "contradicts")
  const alpha = party(called("Alpha") + "<cac:PostalAddress><cbc:CityName>Bonn</cbc:CityName></cac:PostalAddress>")
  const page = await show(withPayee(alpha, alpha))
  has(page, "Pay to someone other than the seller Alpha")
  hasNot(page, "contradicts")
  // The same amount in another currency is another amount.
  contradicts(await show(swap(ubl, [PAYABLE, PAYABLE + PAYABLE.replace("EUR", "USD")])), "the amount due")
  // One of three is different.
  contradicts(await show(swap(ubl, [DUE, `${DUE}${DUE}<cbc:DueDate>2027-01-15</cbc:DueDate>`])), "the due date")
})

await test("a payee who is the seller", async () => {
  const id = (value: string) => `<cac:PartyIdentification><cbc:ID>${value}</cbc:ID></cac:PartyIdentification>`
  const withId = swap(ubl, [/<cbc:EndpointID schemeID="EM">rechnung@.*?<\/cbc:EndpointID>/, `$&${id("SUP-42")}`])
  const payee = (xml: string, inside: string) => show(swap(xml, ["<cac:PaymentMeans>", `${party(inside)}<cac:PaymentMeans>`]))
  for (const page of [await payee(ubl, called(SELLER)), await payee(withId, id("SUP-42") + called(SELLER)), await payee(withId, id("SUP-42"))]) hasNot(page, "someone other", "not the seller")
  has(await payee(withId, id("SUP-42") + called(SELLER)), `Payee ${SELLER}`, "SUP-42")
  // The same name with another number may be someone else.
  has(await payee(withId, id("SUP-43") + called(SELLER)), "Pay to someone other than the seller", "SUP-43")
})

await test("6. a check that never ends", async () => {
  const { invoiceCheck } = await import("../src/components/viewer/check-invoice.ts")
  const workers: Array<{ stopped: boolean }> = []
  let hangs = true
  const checks = invoiceCheck(() => {
    const self = { stopped: false }
    const broken = hangs
    workers.push(self)
    return {
      call: () => (broken ? new Promise(() => {}) : Promise.resolve({ id: 1, ok: true, report: {} as never })),
      stop: () => void (self.stopped = true),
    }
  }, 20)
  const signal = () => new AbortController().signal
  assert.equal(await checks.check(new Uint8Array(), signal()), "stalled")
  // The next file does not wait for the one before it.
  const first = new AbortController()
  const waiting = checks.check(new Uint8Array(), first.signal)
  hangs = false
  first.abort()
  assert.equal(await waiting, undefined)
  assert.deepEqual(workers.map((w) => w.stopped), [true, true, false])
  assert.ok(typeof (await checks.check(new Uint8Array(), signal())) === "object")
  assert.equal(workers.length, 3, "a worker that answers is kept")
  checks.stop()
  assert.ok(workers.every((w) => w.stopped))
})

assert.deepEqual(failures, [])
console.log("Payment panel: ok")
