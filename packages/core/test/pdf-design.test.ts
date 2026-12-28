// The layouts of createInvoicePdf. test/pdf-verapdf.test.ts has veraPDF check some of them, too.
import { readFileSync } from "node:fs"
import { deflateSync } from "node:zlib"
import { describe, expect, it, vi } from "vitest"
import { createInvoice } from "../src/create.ts"
import { validate } from "../src/index.ts"
import { createDraftPdf, createInvoicePdf, type PdfDesign, PdfDesignError, PdfInputError } from "../src/pdf.ts"
import { contrast, inksOf, parseColor } from "../src/pdf/design/color.ts"
import { nameOf, openPdf, type PdfDocument, type Stream } from "../src/pdf/document.ts"
import { sRgbProfile } from "../src/pdf/icc.ts"
import { LABELS } from "../src/pdf/labels.ts"
import { viewOf } from "../src/pdf/view.ts"
import { parseXmlDocument } from "../src/xml.ts"
import { chunk, header, LOGO, makePng, type PngOptions, SIGNATURE } from "./helpers/images.ts"
import { card, cash, core, directDebit, full, minimal, randomCoreInvoice, randomExtendedInvoice, randomInvoice } from "./helpers/invoices.ts"
import { type ShownText, shownText } from "./helpers/pdf.ts"
import { expectAllShown } from "./helpers/shown.ts"

const date = new Date("2026-12-22T12:00:00Z")
const LAYOUTS = ["letter", "banner"] as const
const cii = async (input: unknown = minimal) => (await createInvoice(input as typeof minimal, { syntax: "cii", validate: false, profile: "en16931" })).xml.replaceAll("数量", "Menge")
const jpeg = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/logo/${name}.jpg`, import.meta.url)))
const make = (xml: string, design: PdfDesign, language: "de" | "en" = "en") => createInvoicePdf(xml, { language, date, design })
const drawn = async (xml: string, layout: PdfDesign["layout"], more: Partial<PdfDesign> = {}, language: "de" | "en" = "en") => shownText((await make(xml, { version: 1, layout, ...more }, language)).pdf)
const texts = (pages: ShownText[][]) => pages.flat().map((p) => p.text)
const fail = async (promise: Promise<unknown>) => promise.then(
  () => { throw new Error("did not throw") },
  (e: unknown) => e as Error,
) // prettier-ignore
/** Texts at the same height, from left to right. */
const rowsOf = (page: ShownText[]) => {
  const rows = new Map<number, ShownText[]>()
  for (const p of page) rows.set(p.y, [...(rows.get(p.y) ?? []), p])
  return [...rows].sort(([a], [b]) => b - a).map(([, row]) => row.sort((a, b) => a.x - b.x).map((p) => p.text))
}
const withLines = (count: number, more: object = {}) => ({ ...minimal, lines: Array.from({ length: count }, () => minimal.lines[0]!), ...more })
const mm = (n: number) => (n * 72) / 25.4

describe("orders and delivery notes of EXTENDED", () => {
  const extended = async (input: object) => (await createInvoice<"extended">(input as typeof core, { syntax: "cii", profile: "extended", validate: false })).xml.replaceAll("数量", "Menge")
  const pagesOf = async (xml: string, layout: PdfDesign["layout"] | undefined, language: "de" | "en") => {
    const result = await createInvoicePdf(xml, { language, date, ...(layout ? { design: { version: 1, layout } } : {}) })
    expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], warnings: [] })
    return shownText(result.pdf)
  }
  it.each([undefined, ...LAYOUTS])("stand at their line, with the layout %s", async (layout) => {
    const line = core.lines[0]!
    const lines = [
      { ...line, orderLineId: "10", orderReference: { number: "PO-1", issueDate: "2026-10-01" }, deliveryNoteReference: { number: "LS-7", lineId: "3", issueDate: "2026-11-07" } },
      { ...line, orderReference: { number: "PO-2" }, deliveryNoteReference: { number: "LS-7" } },
      { ...line, orderLineId: "30" },
    ]
    const xml = await extended({ ...core, lines, deliveryNoteReference: { number: "LS-7", issueDate: "2026-11-07" }, despatchAdviceReference: "DA-1" })
    const view = viewOf(parseXmlDocument(xml) as never, "de")
    expect(view.lines.map((l) => l.details)).toEqual([["Bestellung: PO-1, 01.10.2026", "Bestellposition: 10", "Lieferschein: LS-7, 07.11.2026, Position 3"], ["Bestellung: PO-2", "Lieferschein: LS-7"], ["Bestellposition: 30"]])
    expect(view.summary).toEqual(expect.arrayContaining([["Lieferavis", "DA-1"], ["Lieferschein", "LS-7, 07.11.2026"]]))
    // Also if only a line has a delivery note.
    const summaryOf = async (input: object) => viewOf(parseXmlDocument(await extended({ ...core, despatchAdviceReference: "DA-1", ...input })) as never, "de").summary
    expect(await summaryOf({ lines })).toContainEqual(["Lieferavis", "DA-1"])
    expect(await summaryOf({})).toContainEqual(["Lieferschein", "DA-1"])
    const shown = texts(await pagesOf(xml, layout, "de")).join(" ")
    for (const part of [...view.lines.flatMap((l) => l.details), "Lieferavis", "LS-7, 07.11.2026"]) expect(shown).toContain(part)
    expect(shown).not.toContain("Referenced Document")
    expect(texts(await pagesOf(xml, layout, "en")).join(" ")).toContain("Delivery note: LS-7, 7 Nov 2026, line 3")
  })
  it.each([undefined, ...LAYOUTS])("lose nothing in random invoices, with the layout %s", async (layout) => {
    for (let seed = 1; seed <= 25; seed++) {
      const xml = await extended({ ...randomExtendedInvoice(seed), ...(seed % 3 ? { paymentDiscounts: [{ percent: 2, days: 7 }, { percent: "1.5", days: seed, baseAmount: "50.00" }].slice(0, seed % 3) } : {}) })
      expectAllShown(xml, await pagesOf(xml, layout, "en"), `invoice ${seed}`)
    }
  })
})

describe("discounts for early payment in EXTENDED", () => {
  const input = { ...core, issueDate: "2026-12-22", dueDate: "2027-01-21", paymentTerms: "Bitte Nummer angeben", paymentDiscounts: [{ percent: 2, days: 14 }, { percent: "1.5", until: "2027-01-12", baseAmount: "100.00" }] }
  const write = async (more: object = {}) => (await createInvoice<"extended">({ ...input, ...more } as typeof core, { syntax: "cii", profile: "extended" })).xml
  const viewed = (xml: string, language: "de" | "en" = "de") => {
    const view = viewOf(parseXmlDocument(xml) as never, language)
    const pairs = view.sections.flatMap((s) => s.groups.flat())
    return { due: view.summary.find(([label]) => label === view.labels.due)?.[1], terms: pairs.find(([label]) => label === view.labels.terms)?.[1].split("\n") ?? [], fields: pairs.filter(([label]) => / – /.test(label)).map(([label, value]) => `${label.split(" – ").at(-1)}: ${value}`) }
  }

  it.each([undefined, ...LAYOUTS])("are said once, in words, with the layout %s", async (layout) => {
    for (const more of [{}, { paymentDiscounts: input.paymentDiscounts.slice(0, 1) }, { seller: { ...core.seller, address: { country: "DE" } }, buyer: { ...core.buyer, address: { country: "DE" } } }]) {
      const xml = await write(more)
      const [both, count] = [!("paymentDiscounts" in more), (s: string, part: string) => s.split(part).length - 1]
      for (const [language, one, two] of [["de", "2 % Skonto bei Zahlung bis 05.01.2027 (", "1,5 % Skonto auf 100,00 EUR bei Zahlung bis 12.01.2027 (1,50 EUR)"], ["en", "2 % discount for payment by 5 Jan 2027 (", "1.5 % discount on 100.00 EUR for payment by 12 Jan 2027 (1.50 EUR)"]] as const) {
        const result = await createInvoicePdf(xml, { language, date, ...(layout ? { design: { version: 1, layout } } : {}) })
        const shown = texts(await shownText(result.pdf)).join(" ")
        expect(count(shown, one), shown).toBe(1)
        expect(count(shown, two)).toBe(both ? 1 : 0)
        expect(count(shown, language === "de" ? "Skonto" : "discount")).toBe(both ? 2 : 1)
        expect(shown).not.toMatch(/#|early payment|Basis |Trade Payment|Date Time/)
      }
    }
  })

  // What the words do not say must still be there. The changes are to the first discount.
  const [START, DAYS, BASE, PERCENT, AMOUNT] = [/<ram:BasisDateTime>[^]*?<\/ram:BasisDateTime>\s*/, /<ram:BasisPeriodMeasure[^>]*>14<\/ram:BasisPeriodMeasure>\s*/, /<ram:BasisAmount>1356.60<\/ram:BasisAmount>\s*/, /<ram:CalculationPercent>2.00<\/ram:CalculationPercent>\s*/, /<ram:ActualDiscountAmount>27.13<\/ram:ActualDiscountAmount>\s*/]
  const TEXT = /<ram:Description>2 %[^<]*<\/ram:Description>/
  const END = '<ram:DueDateDateTime><udt:DateTimeString format="102">20270105</udt:DateTimeString></ram:DueDateDateTime><ram:ApplicableTradePaymentDiscountTerms>'
  const OPEN = "<ram:ApplicableTradePaymentDiscountTerms>"
  const SAID = "2 % Skonto bei Zahlung bis 05.01.2027 (27,13 EUR)"
  const COPY = "2 % early payment discount if paid by 2027-01-05"
  it.each<[string, ReadonlyArray<readonly [RegExp | string, string]>, { terms: string[]; fields?: string[]; due?: string }]>([
    ["nothing changed", [], { terms: [SAID] }],
    ["another unit", [[DAYS, '<ram:BasisPeriodMeasure unitCode="WEE">2</ram:BasisPeriodMeasure>']], { terms: [COPY], fields: ["Date Time String: 20261222", "Basis Period Measure: 2 (WEE)", "Basis Amount: 1356.60", "Calculation Percent: 2.00", "Actual Discount Amount: 27.13"] }],
    ["an amount that the percentage does not give", [[AMOUNT, "<ram:ActualDiscountAmount>60.00</ram:ActualDiscountAmount>"]], { terms: ["2 % Skonto bei Zahlung bis 05.01.2027"], fields: ["Actual Discount Amount: 60.00"] }],
    ["an amount in another currency", [[AMOUNT, '<ram:ActualDiscountAmount currencyID="USD">27.13</ram:ActualDiscountAmount>']], { terms: ["2 % Skonto bei Zahlung bis 05.01.2027"], fields: ["Actual Discount Amount: 27.13 (USD)"] }],
    ["a base in another currency", [[BASE, '<ram:BasisAmount currencyID="USD">1356.60</ram:BasisAmount>']], { terms: [COPY], fields: ["Date Time String: 20261222", "Basis Period Measure: 14 (DAY)", "Basis Amount: 1356.60 (USD)", "Calculation Percent: 2.00", "Actual Discount Amount: 27.13"] }],
    ["another text", [[TEXT, "<ram:Description>3 % Skonto</ram:Description>"]], { terms: ["3 % Skonto", SAID] }],
    ["days from another day", [[TEXT, ""], [START, '<ram:BasisDateTime><udt:DateTimeString format="102">20261227</udt:DateTimeString></ram:BasisDateTime>']], { terms: ["2 % Skonto bei Zahlung bis 10.01.2027, 14 Tage ab 27.12.2026 (27,13 EUR)"] }],
    ["a start that is no day", [[START, '<ram:BasisDateTime><udt:DateTimeString format="610">202612</udt:DateTimeString></ram:BasisDateTime>']], { terms: [COPY], fields: ["Date Time String: 202612", "Basis Period Measure: 14 (DAY)", "Basis Amount: 1356.60", "Calculation Percent: 2.00", "Actual Discount Amount: 27.13"] }],
    ["the end as a date", [[START, ""], [DAYS, ""], [OPEN, END]], { terms: [SAID] }],
    ["the end as a date, and a start without days", [[DAYS, ""], [OPEN, END]], { terms: [SAID], fields: ["Date Time String: 20261222"] }],
    ["another date beside the days", [[OPEN, END.replace("20270105", "20270106")]], { terms: [SAID], due: "06.01.2027, 21.01.2027" }],
    ["an instalment due on the last day", [[OPEN, END.replace(OPEN, `<ram:PartialPaymentAmount>500.00</ram:PartialPaymentAmount>${OPEN}`)]], { terms: [SAID], due: "05.01.2027, 21.01.2027", fields: ["Partial Payment Amount: 500.00"] }],
    ["no end", [[START, ""], [DAYS, ""]], { terms: [COPY], fields: ["Basis Amount: 1356.60", "Calculation Percent: 2.00", "Actual Discount Amount: 27.13"] }],
    ["only an amount", [[PERCENT, ""]], { terms: [COPY], fields: ["Date Time String: 20261222", "Basis Period Measure: 14 (DAY)", "Basis Amount: 1356.60", "Actual Discount Amount: 27.13"] }],
    ["a more exact percentage than the text", [[PERCENT, "<ram:CalculationPercent>2.001</ram:CalculationPercent>"], [AMOUNT, ""]], { terms: [COPY, "2,001 % Skonto bei Zahlung bis 05.01.2027"] }],
    ["a penalty for late payment", [[OPEN, '<ram:ApplicableTradePaymentPenaltyTerms><ram:CalculationPercent>9.00</ram:CalculationPercent></ram:ApplicableTradePaymentPenaltyTerms>$&']], { terms: [SAID], fields: ["Calculation Percent: 9.00"] }],
  ])("%s", async (_, changes, { terms, fields = [], due = "21.01.2027" }) => {
    const xml = changes.reduce((s, [from, to]) => {
      expect(s.search(from), String(from)).toBeGreaterThan(-1)
      return s.replace(from, to)
    }, await write())
    expect(viewed(xml)).toEqual({ due, terms: [...terms, "1,5 % Skonto auf 100,00 EUR bei Zahlung bis 12.01.2027 (1,50 EUR)", "Bitte Nummer angeben"], fields })
  })

  it("have their last day as the due date only if there is no other", async () => {
    const xml = (await write({ dueDate: undefined, paymentTerms: undefined, paymentDiscounts: input.paymentDiscounts.slice(0, 1) })).replace(OPEN, END)
    expect(viewed(xml)).toEqual({ due: "05.01.2027", terms: [SAID], fields: [] })
  })
})

describe.each(LAYOUTS)("the layout %s", (layout) => {
  it("makes a valid invoice, and the same file for the same input", async () => {
    for (const input of [minimal, full, core]) {
      const xml = await cii(input)
      const design = { version: 1, layout, logo: LOGO, accentColor: "#1f5c46", footerText: "Example" } as const
      const result = await make(xml, design)
      expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], changes: [], warnings: [] })
      expect((await validate(result.pdf)).document.attachment).toBe("factur-x.xml")
      expect(await make(xml, { ...design, logo: `data:image/png;base64,${Buffer.from(LOGO).toString("base64")}` })).toEqual(result)
    }
  })

  it("has the number of the invoice on every page, however long the name of the seller is", async () => {
    const pages = await drawn(await cii(withLines(80, { seller: { ...minimal.seller, name: "Very Long Company Name ".repeat(12).trim() } })), layout)
    expect(pages.length).toBeGreaterThan(1)
    for (const page of pages.slice(1)) expect(page.some((p) => p.text.includes(minimal.number) && p.text.endsWith("…"))).toBe(true)
  })

  it("shows every value of the XML, whatever the settings", async () => {
    const random = Array.from({ length: 40 }, (_, i) => (i % 2 ? randomInvoice(i) : randomCoreInvoice(i)))
    for (const [i, input] of [full, card, core, cash, directDebit, ...random].entries()) {
      const xml = await cii(input)
      const pages = await drawn(xml, layout, i % 3 ? { logo: LOGO, accentColor: "#ffe100", footerText: "A\nB\nC\nD\nE" } : {})
      expectAllShown(xml, pages, `invoice ${i}`)
      // And every value beside its label.
      const view = viewOf(parseXmlDocument(xml) as never, "en")
      const all = pages.flat().map((p) => p.text).join(" ").replace(/\s/g, "")
      for (const [label] of [...view.summary, ...view.totals, ...view.sections.flatMap((s) => s.groups.flat())]) if (label !== LABELS.en.name && label !== LABELS.en.address) expect(all, `${label} of invoice ${i}`).toContain(label.replace(/\s/g, ""))
    }
  })

  it("keeps everything on the paper", async () => {
    const name = "Gesellschaft für Gebäudetechnik und Wärmerückgewinnung ".repeat(6)
    const inputs = [full, { ...full, seller: { ...full.seller, name }, buyer: { ...full.buyer, name } }, { ...minimal, number: "RE-".repeat(200), notes: ["w".repeat(9000), "a\n".repeat(100)] }, ...Array.from({ length: 30 }, (_, i) => randomInvoice(100 + i))]
    for (const input of inputs) {
      for (const p of (await drawn(await cii(input), layout, { logo: LOGO, footerText: "Text ".repeat(100) })).flat()) {
        expect(p.x, p.text).toBeGreaterThanOrEqual(mm(17))
        expect(p.x, p.text).toBeLessThan(mm(193))
        expect(p.y, p.text).toBeGreaterThan(mm(7))
        expect(p.y, p.text).toBeLessThan(mm(290))
      }
    }
  })

  it("never writes one text over another", async () => {
    for (const input of [full, minimal, withLines(70), ...Array.from({ length: 30 }, (_, i) => randomInvoice(200 + i))]) {
      const { pdf } = await make(await cii(input), { version: 1, layout, footerText: "Example" })
      for (const page of await shownText(pdf)) {
        const sorted = [...page].sort((a, b) => b.y - a.y)
        for (const [i, a] of sorted.entries())
          for (const b of sorted.slice(i + 1)) {
            if (a.y - b.y > Math.max(a.size, b.size) * 0.6) break
            // At least half as wide as the size, for each character on average.
            const [left, right] = a.x < b.x ? [a, b] : [b, a]
            expect(left.x + left.text.length * left.size * 0.3, `${left.text} | ${right.text}`).toBeLessThan(right.x + 1)
          }
      }
    }
  })

  it("never breaks an amount, and says so if one is not legible", async () => {
    const line = minimal.lines[0]!
    for (const [quantity, unitPrice] of [["1", "12345678901234.56"], ["123456789.1234", "98765432109876.5432"], ["1", `${"9".repeat(21)}.99`]]) {
      const xml = await cii({ ...minimal, lines: [{ ...line, quantity, unitPrice }] })
      const view = viewOf(parseXmlDocument(xml) as never, "en")
      const shown = (await drawn(xml, layout)).flat()
      for (const amount of [view.lines[0]!.price, view.lines[0]!.amount, view.payable[1], ...view.totals.map(([, s]) => s), ...view.vat.flatMap((g) => [g.taxable, g.tax])]) {
        const found = shown.filter((p) => p.text.includes(amount))
        expect(found.length, amount).toBeGreaterThan(0)
        for (const p of found) expect(p.size).toBeGreaterThanOrEqual(5)
      }
    }
    const xml = (await cii()).replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, `$1${"9".repeat(107)}`)
    expect(await fail(drawn(xml, layout))).toMatchObject({ name: "PdfInputError", reason: "size", message: expect.stringContaining("too many digits") as string })
  })

  it("keeps the amount due together with the totals", async () => {
    const adjustment = (reason: string) => ({ reason, amount: "1.00", vat: { category: "S", rate: 19 } })
    for (let count = 1; count <= 45; count++) {
      const pages = await drawn(await cii(withLines(count, { allowances: ["A", "B", "C"].map(adjustment), charges: ["D", "E"].map(adjustment), prepaidAmount: "50.00", roundingAmount: "0.01" })), layout)
      const with_ = pages.find((p) => p.some((x) => x.text === "Rounding"))!.map((p) => p.text)
      expect(with_, `${count} lines`).toEqual(expect.arrayContaining(["Sum of the lines", "Net total", "Total with VAT", "Rounding", "Amount due"]))
    }
  })

  it("repeats the head of the table and numbers the pages", async () => {
    const pages = await drawn(await cii(withLines(200)), layout)
    expect(pages.length).toBeGreaterThan(4)
    pages.forEach((page, i) => {
      const words = page.map((p) => p.text)
      expect(words.filter((s) => /^Page /.test(s))).toEqual([`Page ${i + 1} of ${pages.length}`])
      const [rows, heads] = [words.filter((s) => s === "Beratung").length, words.filter((s) => s === "Unit price").length]
      expect(heads).toBe(rows ? 1 : 0)
    })
    expect(texts(pages).filter((s) => s === "Beratung")).toHaveLength(200)
  })

  it("continues long texts on further pages, without a page that is empty", async () => {
    const line = minimal.lines[0]!
    const words = Array.from({ length: 5000 }, (_, i) => `w${i}`)
    const cases = [{ ...minimal, lines: [{ ...line, description: words.join(" ") }] }, { ...minimal, notes: [words.join(" ")] }, { ...minimal, paymentTerms: words.join(" ") }, { ...minimal, seller: { ...minimal.seller, legalInfo: words.join(" ") } }, { ...minimal, buyer: { ...minimal.buyer, name: words.slice(0, 1500).join(" ") } }]
    for (const [i, input] of cases.entries()) {
      const pages = await drawn(await cii(input), layout)
      expect(pages.length, `case ${i}`).toBeGreaterThan(1)
      for (const page of pages) expect(page.length, `case ${i}`).toBeGreaterThan(3)
      const shown = new Set(texts(pages).flatMap((s) => s.split(" ")))
      for (const word of i === 4 ? words.slice(0, 1500) : words) if (!shown.has(word)) expect.fail(`case ${i}: ${word} is missing`)
    }
  })

  it("keeps the payee with each account", async () => {
    const accounts = [{ iban: "DE75512108001245126199", bic: "SOLADEST600" }, { iban: "DE02120300000000202051", bic: "BYLADEM1001" }]
    const means = accounts.map((a) => `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${a.iban}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount><ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${a.bic}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution></ram:SpecifiedTradeSettlementPaymentMeans>`).join("")
    const payee = "<ram:PayeeTradeParty><ram:Name>Acme Factoring AG</ram:Name></ram:PayeeTradeParty>"
    for (let count = 1; count <= 45; count++) {
      const xml = (await cii(withLines(count))).replace(/<ram:SpecifiedTradeSettlementPaymentMeans>[^]*<\/ram:SpecifiedTradeSettlementPaymentMeans>/, payee + means)
      const pages = await drawn(xml, layout)
      expect(texts(pages).filter((s) => s === "IBAN")).toHaveLength(2)
      // It must not look like an account of the seller, so it is not in the footer.
      expect(texts(pages).filter((s) => s.startsWith("IBAN:"))).toEqual([])
      for (const page of pages) {
        const words = page.map((p) => p.text)
        const at = words.indexOf("IBAN")
        if (at < 0) continue
        expect(words.slice(0, at), `${count} lines`).toEqual(expect.arrayContaining(["Payee", "Acme Factoring AG"]))
        expect(words.filter((s) => s === "BIC").length).toBe(words.filter((s) => s === "IBAN").length)
      }
    }
  })

  it("puts the right label and sign next to every amount that decides about money", async () => {
    const adjusted = { ...minimal, prepaidAmount: "100.00", allowances: [{ reason: "Rebate", amount: "10.00", vat: { category: "S", rate: 19 } }], charges: [{ reason: "Freight", amount: "7.50", vat: { category: "S", rate: 19 } }] }
    const xml = await cii(adjusted)
    const rows = async (s: string) => (await drawn(s, layout)).flatMap(rowsOf).map((row) => row.slice(-2).join(" | "))
    expect(await rows(xml)).toEqual(expect.arrayContaining(["Already paid | −100.00", "Rebate | −10.00", "Freight | 7.50", "Allowances | −10.00", "Charges | 7.50"]))
    const negative = xml.replace(/(<ram:(?:TotalPrepaid|Actual|AllowanceTotal|ChargeTotal)Amount[^>]*>)/g, "$1-")
    expect(await rows(negative)).toEqual(expect.arrayContaining(["Already paid (negative: −100.00) | +100.00", "Rebate (negative: −10.00) | +10.00", "Freight | −7.50", "Allowances (negative: −10.00) | +10.00", "Charges | −7.50"]))
    for (const input of Array.from({ length: 30 }, (_, i) => randomInvoice(300 + i))) {
      const random = await cii(input)
      const view = viewOf(parseXmlDocument(random) as never, "en")
      const found = await rows(random)
      for (const [label, value] of [...view.totals, view.payable]) if (label.length < 25) expect(found).toContain(`${label} | ${value}`)
    }
  })

  it("says who owes whom only where it is not the usual way", async () => {
    const sentence = async (type: string, due: string, payee = "") => {
      const xml = (await cii()).replace(">380<", `>${type}<`).replace(/(<ram:DuePayableAmount[^>]*>)[^<]*/, `$1${due}`).replace("<ram:SpecifiedTradeSettlementPaymentMeans>", `${payee}$&`)
      return texts(await drawn(xml, layout)).join(" ").match(/The (?:amount due is negative|buyer owes|seller owes)[^.]*(?:\.\d\d EUR)?\./)?.[0]
    }
    expect(await sentence("380", "100")).toBeUndefined()
    expect(await sentence("380", "-100")).toBe("The amount due is negative: the seller owes the buyer 100.00 EUR.")
    expect(await sentence("381", "100")).toBe("The seller owes the buyer this amount.")
    expect(await sentence("381", "-100")).toBe("The amount due is negative: the buyer owes the seller 100.00 EUR.")
    expect(await sentence("380", "100", "<ram:PayeeTradeParty><ram:Name>Acme</ram:Name></ram:PayeeTradeParty>")).toBe("The buyer owes this amount, to be paid to the payee named below.")
  })

  it("rejects an invoice with characters that it cannot show", async () => {
    const error = await fail(drawn(await cii({ ...minimal, lines: [{ ...minimal.lines[0]!, name: "数量".replace("数量", "数 量") }] }), layout))
    expect(error).toBeInstanceOf(PdfInputError)
    expect(error).toMatchObject({ reason: "characters" })
  })

  it("draws large invoices quickly", async () => {
    const xml = await cii(withLines(5000))
    const start = performance.now()
    const pages = await drawn(xml, layout, { logo: LOGO })
    expect(pages.length).toBeGreaterThan(100)
    expect(performance.now() - start).toBeLessThan(15_000)
  }, 30_000)
})

it.each(LAYOUTS)("the layout %s repeats only the beginning of a name of many lines", async (layout) => {
  const name = Array.from({ length: 70 }, (_, i) => `N${i}`).join("\n")
  const xml = (await cii()).replace("<ram:SpecifiedTradeSettlementPaymentMeans>", `<ram:PayeeTradeParty><ram:Name>${name}</ram:Name></ram:PayeeTradeParty>$&`)
  expect((await drawn(xml, layout)).length).toBeLessThan(8)
})

describe("the layout letter", () => {
  it("has the address in the window of an envelope, however long it is", async () => {
    // DIN 5008, form B: 45 to 90 mm from the top, 20 to 105 mm from the left.
    const inWindow = (p: ShownText) => p.y < 841.89 - mm(45) && p.y > 841.89 - mm(90) && p.x < mm(105)
    const address = { line1: "Nebenstraße 2", line2: "Tor 4", line3: "Rampe", postalCode: "20095", city: "Hamburg", subdivision: "Hamburg", country: "DE" }
    for (const buyer of [minimal.buyer, { ...minimal.buyer, address }, { ...minimal.buyer, name: "Gesellschaft für Gebäudetechnik und Wärmerückgewinnung Norddeutschland mbH & Co. KG", address }]) {
      for (const name of ["Muster GmbH", "Gesellschaft für Gebäudetechnik ".repeat(6)]) {
        const xml = await cii({ ...minimal, seller: { ...minimal.seller, name }, buyer })
        const view = viewOf(parseXmlDocument(xml) as never, "en")
        const inside = (await drawn(xml, "letter", { logo: LOGO }))[0]!.filter(inWindow)
        const [sender, ...lines] = inside
        expect(sender!.text).toMatch(/^(Muster GmbH, Hauptstraße 1, 10115 Berlin, Germany|Gesellschaft.*…)$/)
        expect(lines.map((p) => p.text).join(" ")).toBe([view.buyer.name, ...view.buyer.address].join(" "))
        for (const p of lines) expect(p.size).toBeGreaterThanOrEqual(8)
        for (const p of inside) expect(p.x).toBeCloseTo(mm(25), 1)
      }
    }
  })

  it("has the details of the seller in the footer, or in the text if they do not fit", async () => {
    const pages = await drawn(await cii(), "letter")
    expect(pages).toHaveLength(1)
    expect(texts(pages)).toEqual(expect.arrayContaining(["VAT ID: DE123456789", "IBAN: DE02 1203 0000 0000 2020 51"]))
    expect(texts(pages)).not.toContain("Seller")
    const long = texts(await drawn(await cii({ ...minimal, seller: { ...minimal.seller, legalInfo: "Legal ".repeat(400) } }), "letter"))
    expect(long).toContain("Seller")
    expect(long.join(" ").match(/Legal(?! information)/g)).toHaveLength(400)
  })

  it("has an account in the footer only if it is the seller's", async () => {
    const iban = "IBAN: DE02 1203 0000 0000 2020 51"
    const xml = await cii()
    expect(texts(await drawn(xml, "letter"))).toContain(iban)
    const payees = ["<ram:ID>1</ram:ID>", "<ram:Name>Bank</ram:Name>", "<ram:DefinedTradeContact><ram:PersonName>A</ram:PersonName></ram:DefinedTradeContact>"]
    const others = payees.map((payee) => xml.replace("<ram:SpecifiedTradeSettlementPaymentMeans>", `<ram:PayeeTradeParty>${payee}</ram:PayeeTradeParty>$&`))
    for (const other of [...others, await cii({ ...minimal, typeCode: "381" })]) {
      expect(other).not.toBe(xml)
      const shown = texts(await drawn(other, "letter"))
      expect(shown).not.toContain(iban)
      expect(shown).toContain("DE02 1203 0000 0000 2020 51")
    }
  })

  it("keeps an address of twelve lines in the window", async () => {
    const lines = Array.from({ length: 11 }, (_, i) => `Line ${i}`)
    const xml = (await cii()).replace(/(<ram:BuyerTradeParty>[\s\S]*?<ram:Name>)[^<]*/, `$1${lines.join("\n")}`).replace(/(<ram:BuyerTradeParty>[\s\S]*?)<ram:PostalTradeAddress>[\s\S]*?<\/ram:PostalTradeAddress>/, "$1<ram:PostalTradeAddress><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>")
    const [page] = await drawn(xml, "letter")
    const address = page!.filter((p) => lines.includes(p.text) || p.text === "Germany")
    expect(address.length).toBeGreaterThanOrEqual(12)
    const heights = address.filter((p) => p.x > mm(24) && p.x < mm(26) && p.y > 841.89 - mm(100)).map((p) => 841.89 - p.y)
    expect(Math.min(...heights)).toBeGreaterThan(mm(48))
    expect(Math.max(...heights)).toBeLessThan(mm(90))
  })

  it("keeps the address in the window below a name of any length, and shows all of the name", async () => {
    for (const count of [7, 8, 9, 16, 60]) {
      const name = Array.from({ length: count }, (_, i) => `Company line ${i}.`).join("\n")
      const xml = (await cii()).replace(/(<ram:SellerTradeParty>[\s\S]*?<ram:Name>)[^<]*/, `$1${name}`)
      const pages = await drawn(xml, "letter")
      const [page] = pages
      const { y } = page!.find((p) => p.text === minimal.buyer.name && p.x > mm(24) && p.x < mm(26))!
      expect(841.89 - y).toBeGreaterThan(mm(62.7))
      expect(841.89 - y).toBeLessThan(mm(70))
      // Above the window. What stands in it are only the sender and the recipient.
      const above = page!.filter((p) => p.text.startsWith("Company line") && p.size >= 8 && p.y > 841.89 - mm(60) && !p.text.includes(","))
      for (const p of above) expect(841.89 - p.y).toBeLessThan(mm(45))
      for (let i = 0; i < count; i++) expect(texts(pages).some((t) => t === `Company line ${i}.` || t.includes(`Company line ${i}. `) || t.endsWith(`Company line ${i}.`))).toBe(true)
      expectAllShown(xml, pages, `${count} lines`)
    }
  })

  it("has the first detail of a seller without name and address", async () => {
    const xml = (await cii()).replace(/<ram:SellerTradeParty>[\s\S]*?<\/ram:SellerTradeParty>/, '<ram:SellerTradeParty><ram:ID>S-77</ram:ID><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>')
    for (const layout of LAYOUTS) expect(texts(await drawn(xml, layout)).join(" ")).toContain("S-77")
  })

  it("never draws beyond the page", async () => {
    const pages = await drawn(await cii({ ...minimal, seller: { ...minimal.seller, name: "Long Company ".repeat(200).trim() } }), "letter")
    for (const { y } of pages.flat()) {
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(841.89)
    }
  })
})

describe("the settings", () => {
  const rejected = async (design: unknown) => fail(make(await cii(), design as PdfDesign))

  it.each([
    [null, undefined, 'design must be an object such as { version: 1, layout: "letter" }, not null.'],
    ["letter", undefined, 'design must be an object such as { version: 1, layout: "letter" }, not "letter".'],
    [{ layout: "letter" }, "version", "design.version must be 1, not undefined."],
    [{ version: 2, layout: "letter" }, "version", "design.version must be 1, not 2. A newer version of beleglint may know this one."],
    [{ version: 1 }, "layout", 'design.layout must be "letter" or "banner", not undefined.'],
    [{ version: 1, layout: "constructor" }, "layout", 'design.layout must be "letter" or "banner", not "constructor".'],
    [{ version: 1, layout: "letter", accentColour: "#000000" }, undefined, 'design has an unknown setting: "accentColour". There are version, layout, logo, accentColor and footerText.'],
    [{ version: 1, layout: "letter", accentColor: "green" }, "accentColor", 'design.accentColor must be a colour such as "#1f5c46", not "green".'],
    [{ version: 1, layout: "letter", footerText: 7 }, "footerText", "design.footerText must be a text, not 7."],
    [{ version: 1, layout: "letter", footerText: "x".repeat(501) }, "footerText", "design.footerText has 501 characters. At most 500 are allowed."],
    [{ version: 1, layout: "letter", footerText: "a\nb\nc\nd\ne\nf" }, "footerText", "design.footerText has more than 5 lines."],
    [{ version: 1, layout: "letter", footerText: "数" }, "footerText", "design.footerText has characters that the font of the PDF cannot show: 数 (U+6570)."],
    [{ version: 1, layout: "letter", logo: 5 }, "logo", "design.logo must be the bytes of a PNG or JPEG file as a Uint8Array, or a data URL such as data:image/png;base64,…, not 5."],
    [{ version: 1, layout: "letter", logo: "logo.png" }, "logo", "design.logo must be the bytes of a PNG or JPEG file as a Uint8Array, or a data URL such as data:image/png;base64,…."],
    [{ version: 1, layout: "letter", logo: "data:image/png;base64,%%%" }, "logo", "design.logo is a data URL that is not valid base64."],
    [{ version: 1, layout: "letter", logo: new Uint8Array(0) }, "logo", "design.logo is empty."],
    [{ version: 1, layout: "letter", logo: new Uint8Array([71, 73, 70, 56]) }, "logo", "design.logo is not a PNG or JPEG file."],
    [{ version: 1, layout: "letter", logo: new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="a"/>') }, "logo", "design.logo is an SVG file, which is not supported. Save it as PNG, with at least 1,000 pixels on its longer side."],
    [{ version: 1, layout: "letter", logo: new Uint8Array(5 * 1024 * 1024 + 1) }, "logo", "design.logo has 5.0 MB. At most 5 MB are allowed."],
  ])("names what is wrong: %#", async (design, setting, message) => {
    const error = await rejected(design)
    expect(error).toBeInstanceOf(PdfDesignError)
    expect(error).toBeInstanceOf(TypeError)
    expect(error).toMatchObject({ _tag: "beleglint/PdfDesignError", setting, message })
  })

  it("does not change the pages if there are none", async () => {
    const xml = await cii(full)
    expect(await createInvoicePdf(xml, { language: "de", date, design: undefined } as never)).toEqual(await createInvoicePdf(xml, { language: "de", date }))
  })

  it("takes the logo as it was when it was given", async () => {
    const [xml, logo] = [await cii(), Uint8Array.from(LOGO)]
    const result = make(xml, { version: 1, layout: "letter", logo })
    logo.fill(0)
    expect(await result).toEqual(await make(xml, { version: 1, layout: "letter", logo: LOGO }))
  })

  it("does not copy a logo that is too large", async () => {
    const xml = await cii()
    const from = vi.spyOn(Uint8Array, "from")
    try {
      expect(await fail(make(xml, { version: 1, layout: "letter", logo: new Uint8Array(8 * 1024 * 1024) }))).toMatchObject({ setting: "logo" })
      expect(from.mock.calls.some(([source]) => (source as unknown as ArrayLike<number>)?.length > 5 * 1024 * 1024)).toBe(false)
    } finally {
      from.mockRestore()
    }
  })

  it("keeps text legible on and in every colour", () => {
    const levels = [0, 51, 102, 119, 128, 153, 204, 255]
    for (const r of levels) for (const g of levels) for (const b of levels) {
      const inks = inksOf(parseColor(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`))
      expect(contrast(inks.onAccent, inks.accent)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(inks.accentText, [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(inks.muted, [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
    }
  }) // prettier-ignore
})

describe("the logo", () => {
  const design = (logo: Uint8Array) => ({ version: 1, layout: "banner", logo }) as const
  const embedded = async (logo: Uint8Array): Promise<{ doc: PdfDocument; image: Stream; content: string }> => {
    const result = await make(await cii(), design(logo))
    expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [], changes: [] })
    const { doc } = (await openPdf(result.pdf))!
    const page = doc.dict(doc.array(doc.dict(doc.dict(doc.root)!.get("Pages"))!.get("Kids"))![0])!
    const image = doc.stream(doc.dict(doc.dict(page.get("Resources"))!.get("XObject"))!.get("Logo"))!
    return { doc, image, content: new TextDecoder("latin1").decode(await doc.decode(doc.stream(page.get("Contents"))!)) }
  }
  const [width, height] = [13, 11]
  const max = (bits: number) => 2 ** bits - 1
  const kinds: Array<readonly [string, Omit<PngOptions, "width" | "height">]> = []
  for (const interlace of [false, true]) {
    const add = (type: number, sizes: number[], channels: number, more?: (bits: number) => Uint8Array[]) => {
      for (const bits of sizes) kinds.push([`type ${type}, ${bits} bits${interlace ? ", interlaced" : ""}${more ? ", tRNS" : ""}`, { type, bits, interlace, pixel: (x, y) => Array.from({ length: channels }, (_, k) => (type === 3 ? (x + y) % Math.min(4, 2 ** bits) : Math.round((((x * 7 + y * 5 + k * 3) % 16) / 15) * max(bits)))), more: more?.(bits) ?? (type === 3 ? [palette] : []) }])
    }
    const colours = [[255, 0, 0], [0, 128, 0], [0, 0, 255], [250, 240, 10]]
    const palette = chunk("PLTE", Uint8Array.from(colours.flat()))
    add(0, [1, 2, 4, 8, 16], 1)
    add(2, [8, 16], 3)
    add(3, [1, 2, 4, 8], 1)
    add(4, [8, 16], 2)
    add(6, [8, 16], 4)
    add(0, [2, 8], 1, () => [chunk("tRNS", Uint8Array.from([0, 0]))])
    add(3, [2, 8], 1, () => [palette, chunk("tRNS", Uint8Array.from([0, 128]))])
  }

  it.each(kinds)("may be a PNG of %s", async (_, options) => {
    const { doc, image } = await embedded(makePng({ width, height, ...options }))
    const { type, bits, pixel, more } = options
    const hasKey = more!.some((c) => Buffer.from(c).includes("tRNS"))
    const colours = [[255, 0, 0], [0, 128, 0], [0, 0, 255], [250, 240, 10]]
    const to8 = (v: number) => (bits === 16 ? v >> 8 : Math.floor((v * 255) / max(bits)))
    const [color, alpha]: [number[], number[]] = [[], []]
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const s = pixel(x, y)
      color.push(...(type === 3 ? colours[s[0]!]! : s.slice(0, type === 0 || type === 4 ? 1 : 3).map(to8)))
      alpha.push(type === 4 || type === 6 ? to8(s.at(-1)!) : !hasKey ? 255 : type === 3 ? ([0, 128][s[0]!] ?? 255) : s[0] === 0 ? 0 : 255)
    } // prettier-ignore
    expect(nameOf(image.dict.get("ColorSpace"))).toBe(type === 0 || type === 4 ? "DeviceGray" : "DeviceRGB")
    expect(Array.from(await doc.decode(image))).toEqual(color)
    const mask = doc.stream(image.dict.get("SMask"))
    expect(mask ? Array.from(await doc.decode(mask)) : alpha.map(() => 255)).toEqual(alpha)
  })

  it("keeps its colour profile if PDF/A allows it", async () => {
    const pixel = () => [10, 20, 30]
    const profile = (bytes: Uint8Array) => chunk("iCCP", Buffer.concat([Buffer.from("name\0\0", "latin1"), deflateSync(bytes)]))
    const good = await embedded(makePng({ width, height, bits: 8, type: 2, pixel, more: [profile(sRgbProfile())] }))
    expect(nameOf(good.doc.array(good.image.dict.get("ColorSpace"))![0])).toBe("ICCBased")
    // One that is damaged, for other colours or too large does not matter.
    for (const [type, bytes] of [[2, new Uint8Array(200)], [0, sRgbProfile()], [2, new Uint8Array(3_000_000)]] as const) {
      const { image } = await embedded(makePng({ width, height, bits: 8, type, pixel: type ? pixel : () => [7], more: [profile(bytes)] }))
      expect(nameOf(image.dict.get("ColorSpace"))).toBe(type ? "DeviceRGB" : "DeviceGray")
    }
  })

  it.each(["rgb", "gray", "cmyk", "progressive", "sequential"])("may be a JPEG: %s", async (name) => {
    const { doc, image } = await embedded(jpeg(name))
    expect(nameOf(image.dict.get("Filter"))).toBe("DCTDecode")
    const space = image.dict.get("ColorSpace")
    expect(nameOf(space) ?? nameOf(doc.array(space)![0])).toBe({ rgb: "DeviceRGB", progressive: "DeviceRGB", sequential: "DeviceRGB", gray: "DeviceGray", cmyk: "DeviceN" }[name])
    expect(image.dict.has("Decode")).toBe(name === "cmyk")
  })

  const segment = (marker: number, body: Uint8Array) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body])
  const withSegment = (file: Uint8Array, ...segments: Uint8Array[]) => new Uint8Array(Buffer.concat([file.subarray(0, 2), ...segments, file.subarray(2)]))
  const exif = (orientation: number) => segment(0xe1, Buffer.from([..."Exif\0\0MM\0*\0\0\0\b\0\x01\x01\x12\0\x03\0\0\0\x01\0"].map((c) => c.charCodeAt(0)).concat(orientation, 0, 0, 0, 0, 0, 0)))

  it("stands upright if a photo lies on its side, and its notes stay out", async () => {
    const plain = await embedded(jpeg("rgb"))
    expect(plain.content).toMatch(/q [\d.]+ 0 0 [\d.]+ [\d.]+ [\d.]+ cm \/Logo Do Q/)
    const turned = await embedded(withSegment(jpeg("rgb"), exif(6), segment(0xfe, Buffer.from("SECRET PLACE"))))
    expect(turned.content).toMatch(/cm 0 -1 1 0 0 1 cm \/Logo Do Q/)
    expect(Buffer.from(turned.image.data).includes("Exif")).toBe(false)
    expect(Buffer.from(turned.image.data).includes("SECRET")).toBe(false)
    const [, w, h] = /q ([\d.]+) 0 0 ([\d.]+)/.exec(turned.content)!
    expect(Number(w) / Number(h)).toBeCloseTo(32 / 48, 1)
  })

  it("keeps the colour profile of a JPEG, also in several parts", async () => {
    const profile = sRgbProfile()
    const part = (i: number, bytes: Uint8Array) => segment(0xe2, Buffer.concat([Buffer.from(`ICC_PROFILE\0`, "latin1"), Buffer.from([i, 2]), bytes]))
    const [a, b] = [part(1, profile.subarray(0, 100)), part(2, profile.subarray(100))]
    const { doc, image } = await embedded(withSegment(jpeg("rgb"), b, a))
    const space = doc.array(image.dict.get("ColorSpace"))!
    expect(nameOf(space[0])).toBe("ICCBased")
    expect(await doc.decode(doc.stream(space[1])!)).toEqual(profile)
    expect(nameOf((await embedded(withSegment(jpeg("rgb"), a))).image.dict.get("ColorSpace"))).toBe("DeviceRGB")
  })

  it("is rejected if it is damaged, and never breaks anything else", async () => {
    const xml = await cii()
    const reject = async (logo: Uint8Array) => (await fail(make(xml, design(logo)))).message
    const png = makePng({ width: 40, height: 40, bits: 8, type: 2, pixel: (x, y) => [x, y, 0] })
    expect(await reject(png.subarray(0, 60))).toBe("design.logo is cut off: the end of the file is missing.")
    expect(await reject(jpeg("rgb").subarray(0, 400))).toBe("design.logo is cut off: the end of the file is missing.")
    const changed = Uint8Array.from(png)
    changed[60]! ^= 1
    const scan = Buffer.from(jpeg("gray")).indexOf(Buffer.from([0xff, 0xda]))
    const scanned = scan + 2 + jpeg("gray")[scan + 3]!
    expect(await reject(Uint8Array.from([...jpeg("gray").subarray(0, scanned), 0xff, 0xd9]))).toBe("design.logo is damaged: it has no pixels.")
    expect(await reject(changed)).toBe("design.logo is damaged: a checksum in it is wrong.")
    const file = (...chunks: Buffer[]) => new Uint8Array(Buffer.concat([SIGNATURE, ...chunks, chunk("IEND", Buffer.alloc(0))]))
    const data = (bytes: number) => chunk("IDAT", deflateSync(Buffer.alloc(bytes)))
    expect(await reject(file(header(4, 4, 8, 2), data(20)))).toBe("design.logo is damaged: some of its pixels are missing.")
    expect(await reject(file(header(4, 4, 8, 2), chunk("IDAT", Buffer.from("no pixels"))))).toBe("design.logo is damaged: its pixels cannot be unpacked.")
    expect(await reject(file(header(4, 4, 8, 3), data(20)))).toBe("design.logo is damaged: its palette is missing or has the wrong size.")
    expect(await reject(file(header(4, 4, 3, 2), data(20)))).toBe("design.logo is damaged: its header has values that PNG does not have.")
    expect(await reject(file(header(0, 4, 8, 2), data(20)))).toBe("design.logo is damaged: it says that it has no pixels.")
    // Says that it is huge, which is found out before anything is unpacked.
    expect(await reject(file(header(100_000, 100_000, 8, 6), data(20)))).toBe("design.logo has 100,000 × 100,000 pixels. At most 10,000,000 pixels in all are allowed.")
    // Unpacks to far more than its pixels: only they are read.
    expect((await make(xml, design(file(header(4, 4, 8, 2), data(300_000_000))))).pdfa).toBe("PDF/A-3b")
  }, 20_000)

  describe("as a JPEG", () => {
    const reject = async (logo: Uint8Array) => (await fail(make(await cii(), design(logo)))).message
    const MISSING = "design.logo is damaged: some of its pixels are missing."
    const marker = (b: Uint8Array, code: number, from = 0) => Buffer.from(b).indexOf(Buffer.from([0xff, code]), from)
    const without = (b: Uint8Array, at: number) => new Uint8Array(Buffer.concat([b.subarray(0, at), b.subarray(at + 2 + ((b[at + 2]! << 8) | b[at + 3]!))]))

    it("needs every table that its pixels use", async () => {
      for (const name of ["rgb", "gray", "cmyk", "progressive", "sequential"]) {
        const file = jpeg(name)
        for (const table of [0xdb, 0xc4]) expect(await reject(without(file, marker(file, table)))).toBe("design.logo is damaged: one of its tables is missing.")
        const empty = Uint8Array.from(file)
        empty[marker(file, 0xdb) + 9] = 0
        expect(await reject(empty)).toBe("design.logo is damaged: one of its tables is wrong.")
      }
    })

    it("needs all of its pixels", async () => {
      for (const name of ["rgb", "gray", "cmyk", "progressive", "sequential"]) {
        const file = jpeg(name)
        const scan = marker(file, 0xda)
        const pixels = scan + 2 + ((file[scan + 2]! << 8) | file[scan + 3]!)
        // Of the first scan. The other parts stay as they are.
        const end = marker(file, name === "sequential" ? 0xd9 : 0xc4, pixels)
        for (const kept of [1, Math.floor((end - pixels) / 2), end - pixels - 2]) expect(await reject(new Uint8Array(Buffer.concat([file.subarray(0, pixels + kept), file.subarray(end)])))).toMatch(/damaged: (some of its pixels are missing|its pixels cannot be unpacked)/)
      }
      // Every component has to be there, not only the first one.
      const file = jpeg("sequential")
      const higher = Uint8Array.from(file)
      higher[marker(file, 0xc0) + 6]! += 64
      expect(await reject(higher)).toBe(MISSING)
    })

    it("needs the steps of its pixels in their order", async () => {
      const file = jpeg("progressive")
      const scans: Array<readonly [from: number, to: number]> = []
      for (let at = marker(file, 0xda); at > 0; ) {
        const next = marker(file, 0xda, at + 2)
        scans.push([at, Math.min(...[marker(file, 0xc4, at + 2), next, file.length - 2].filter((n) => n > 0))])
        at = next
      }
      const drop = (...which: number[]) => new Uint8Array(Buffer.concat(which.reduceRight<Uint8Array[]>((parts, i) => [parts[0]!.subarray(0, scans[i]![0]), parts[0]!.subarray(scans[i]![1]), ...parts.slice(1)], [file])))
      expect(scans).toHaveLength(10)
      // The first scan, and those that a later one refines.
      const refined = scans.flatMap(([at], i) => (file[at + 4 + 2 * file[at + 4]! + 3]! & 15 ? [i] : []))
      expect(refined).toContain(0)
      for (const i of refined) expect(await reject(drop(i))).toBe(MISSING)
      // Without the last one, it is only less sharp.
      expect((await embedded(drop(9))).image.dict.get("Width")).toBe(45)
    })

    it("needs the table for the average colour in a scan that says it has only other values", async () => {
      const file = Uint8Array.from(jpeg("sequential"))
      const scan = marker(file, 0xda)
      file[scan + 6] = 0x30
      file[scan + 11] = 1
      expect(await reject(file)).toBe("design.logo is damaged: one of its tables is missing.")
    })

    /** White: each block of 8 × 8 pixels has the bits 00. */
    const white = (width: number, height: number, interval: number, change: (segments: Uint8Array[]) => Uint8Array[] = (s) => s) => {
      const blocks = Math.ceil(width / 8) * Math.ceil(height / 8)
      const segments = Array.from({ length: Math.ceil(blocks / interval) }, (_, i) => {
        const bits = 2 * Math.min(interval, blocks - i * interval)
        const bytes = new Uint8Array(Math.ceil(bits / 8))
        if (bits % 8) bytes[bytes.length - 1] = 0xff >> bits % 8
        return bytes
      })
      const code = (id: number) => segment(0xc4, Uint8Array.from([id, 1, ...Array<number>(15).fill(0), 0]))
      const pixels = change(segments).flatMap((s, i) => (i ? [Uint8Array.of(0xff, 0xd0 + ((i - 1) % 8)), s] : [s]))
      return new Uint8Array(
        Buffer.concat([
          Uint8Array.of(0xff, 0xd8), segment(0xdb, new Uint8Array(65).fill(1, 1)), code(0), code(0x10), segment(0xdd, Uint8Array.of(interval >> 8, interval & 255)),
          segment(0xc0, Uint8Array.of(8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0)), segment(0xda, Uint8Array.of(1, 1, 0, 0, 63, 0)), ...pixels, Uint8Array.of(0xff, 0xd9),
        ]), // prettier-ignore
      )
    }

    it("may be of one colour, and may have points to begin again at", async () => {
      for (const interval of [1, 3, 7, 5000]) expect((await embedded(white(200, 90, interval))).image.dict.get("Width")).toBe(200)
      expect(await reject(white(200, 90, 7, (s) => s.slice(0, -1)))).toBe(MISSING)
      expect(await reject(white(200, 90, 7, ([a, , ...rest]) => [a!, new Uint8Array(0), ...rest]))).toBe(MISSING)
    })

    it("is refused quickly if it has very many steps", async () => {
      const file = jpeg("sequential")
      const [scan, end] = [marker(file, 0xda), marker(file, 0xd9)]
      const many = new Uint8Array(Buffer.concat([file.subarray(0, end), ...Array<Uint8Array>(5_000).fill(file.subarray(scan, end)), file.subarray(end)]))
      expect(await reject(many)).toBe("design.logo is stored in more than 100 steps. Save it as a normal JPEG or as PNG.")
    })
  })

  it("gives either a PDF/A or an error that names it, whatever is changed in the file", async () => {
    const xml = await cii()
    let seed = 7
    const random = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n
    let accepted = 0
    for (let i = 0; i < 400; i++) {
      const file = Uint8Array.from([LOGO, jpeg("rgb"), jpeg("cmyk"), jpeg("gray")][i % 4]!)
      for (let k = 0; k <= random(3); k++) file[random(file.length)] = random(256)
      const result = await make(xml, design(random(5) ? file : file.subarray(0, random(file.length)))).catch((e: unknown) => e)
      if (result instanceof Error) expect(result).toMatchObject({ name: "PdfDesignError", setting: "logo" })
      else {
        accepted++
        expect(result).toMatchObject({ pdfa: "PDF/A-3b", problems: [] })
      }
    }
    expect(accepted).toBeGreaterThan(20)
  }, 60_000)
})

describe("createDraftPdf", () => {
  it("draws the same pages, marked and without the invoice", async () => {
    for (const input of [minimal, withLines(80)]) {
      const xml = await cii(input)
      for (const design of [undefined, ...LAYOUTS.map((layout) => ({ version: 1, layout, logo: LOGO }) as const)]) {
        for (const [language, word] of [["de", "Entwurf"], ["en", "Draft"]] as const) {
          const options = { language, ...(design ? { design } : {}) }
          const { pdf } = await createDraftPdf(xml, options)
          const pages = await shownText(pdf)
          const invoice = await shownText((await createInvoicePdf(xml, { ...options, date })).pdf)
          expect(pages).toHaveLength(invoice.length)
          pages.forEach((page, i) => {
            expect(page[0]!.text).toBe(word)
            expect(page.slice(1).map((p) => p.text)).toEqual(invoice[i]!.map((p) => p.text))
          })
          expect((await fail(validate(pdf))).message).toMatch(/PDF/)
          expect(Buffer.from(pdf).includes("EmbeddedFile")).toBe(false)
        }
      }
    }
  })

  it("rejects like createInvoicePdf", async () => {
    expect(await fail(createDraftPdf(await cii(), { language: "en", design: { version: 1, layout: "letter", logo: "" } }))).toBeInstanceOf(PdfDesignError)
    expect(await fail(createDraftPdf(await cii(), {} as never))).toMatchObject({ message: 'createDraftPdf needs the option language: "de" or "en".' })
  })
})
