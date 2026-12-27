// Discounts for early payment in the form: what it keeps, what it says about them, and what the preview shows.
import { createInvoice, type InvoiceInput } from "beleglint/create"
import { describe, expect, it } from "vitest"
import { minimal } from "../../../packages/core/test/helpers/invoices.ts"
import { shownText } from "../../../packages/core/test/helpers/pdf.ts"
import { work } from "../src/main/work.ts"
import { issueText } from "../src/renderer/lib/text.ts"
import { meaningOf } from "../src/shared/discounts.ts"
import { change, extras, formatPath, newDiscount, newDraft, setAt, withGroups } from "../src/shared/draft.ts"
import type { Draft } from "../src/shared/types.ts"

const draft = { ...minimal, issueDate: "2026-12-22", dueDate: undefined } as unknown as Draft
const withDiscounts = (...paymentDiscounts: unknown[]): Draft => ({ ...draft, paymentDiscounts })

describe("a discount in the draft", () => {
  const at = (field: string) => ["paymentDiscounts", 0, field] as const
  it("starts with the usual one, and is valid like that", async () => {
    expect((await work.create(withGroups(withDiscounts(newDiscount(true))), "ubl"))).toMatchObject({ status: "created", xml: expect.stringContaining("#SKONTO#TAGE=14#PROZENT=2.00#") })
  })
  it("stays when its last field is cleared, and goes when it is removed", () => {
    const one = withDiscounts({ percent: "2" })
    expect(setAt(one, at("percent"), "").paymentDiscounts).toEqual([{}])
    expect(setAt(withDiscounts({}, { percent: "3" }), ["paymentDiscounts", 1, "days"], "7").paymentDiscounts).toEqual([{}, { percent: "3", days: "7" }])
    expect(change(one, ["paymentDiscounts"], []).draft).not.toHaveProperty("paymentDiscounts")
  })
  it("keeps asking for a date while one is changed", () => {
    const cleared = setAt(withDiscounts({ percent: "2", until: "2027-01-05", baseAmount: "10.00" }), at("until"), "")
    expect(cleared.paymentDiscounts).toEqual([{ percent: "2", until: "", baseAmount: "10.00" }])
    expect(setAt(cleared, at("until"), "2027-01-06").paymentDiscounts).toEqual([{ percent: "2", until: "2027-01-06", baseAmount: "10.00" }])
    // With both, clearing one leaves the other.
    expect(setAt(withDiscounts({ percent: "2", days: "7", until: "2027-01-05" }), at("until"), "").paymentDiscounts).toEqual([{ percent: "2", days: "7" }])
  })
  it("has a field for everything it can hold", () => {
    expect(extras({ ...newDraft("2026-12-22"), paymentDiscounts: [{ percent: 2, days: 7, until: "2027-01-05", baseAmount: "10.00", amount: "0.20" }, {}] })).toEqual([])
    expect(extras(withDiscounts({ percent: 2, other: 1 })).map((e) => formatPath(e.path))).toContain("paymentDiscounts[0].other")
  })
  it("is not in the next invoice", () => expect(newDraft("2026-12-22", withDiscounts({ percent: 2, days: 7 }))).not.toHaveProperty("paymentDiscounts"))
})

describe("what a discount means", () => {
  it("is the last day, the discount and the rest", () => {
    expect(meaningOf({ percent: "2", days: "14" }, "2026-12-22", "1190.00")).toEqual({ until: "2027-01-05", amounts: { discount: "23.80", payable: "1166.20" } })
    expect(meaningOf({ percent: 3, until: "2026-12-24", baseAmount: "50" }, "2026-12-22", "1190.00")).toEqual({ until: "2026-12-24", amounts: { discount: "1.50", payable: "1188.50", base: "50" } })
    expect(meaningOf({ percent: 3, days: 0, baseAmount: "1190" }, "2026-12-22", "1190.00")).toEqual({ until: "2026-12-22", amounts: { discount: "35.70", payable: "1154.30" } })
    expect(meaningOf({ percent: "2", days: "14" }, "2026-12-22", undefined)).toEqual({ until: "2027-01-05" })
  })
  it.each([
    [{}], [{ percent: "2" }], [{ days: "14" }], [{ percent: "2,5,", days: "14" }], [{ percent: "101", days: "14" }], [{ percent: "-2", days: "14" }], [{ percent: "2.555", days: "14" }], [{ percent: "2", days: "1.5" }],
    [{ percent: "2", until: "" }], [{ percent: "2", until: "2026-12-21" }], [{ percent: "2", until: "2027-02-30" }], [{ percent: "2", days: "14", until: "2027-01-05" }], [{ percent: "2", days: "14", baseAmount: "x" }], [null],
  ])("is not said of %j", (discount) => expect(meaningOf(discount, "2026-12-22", "1190.00")).toBeUndefined())
  it("is not said without the date of the invoice", () => expect([undefined, "", "2026-1"].map((date) => meaningOf({ percent: "2", days: "14" }, date, "1190.00"))).toEqual([undefined, undefined, undefined]))

  it("is said of exactly those that createInvoice accepts", async () => {
    const values = {
      percent: ["2", "2.000", "2.50", "2.505", "0", "-0", "-1", "100.00", "100.01", "", "02", "x", 2.5],
      end: [{ days: "14" }, { days: 0 }, { days: "9999" }, { days: "10000" }, { days: "14.0" }, { days: "-1" }, { until: "2026-12-22" }, { until: "2026-12-21" }, { until: "2054-05-08" }, { until: "2054-05-09" }, { until: "2027-02-29" }, { until: "" }, {}],
      more: [{}, { baseAmount: "1000.000" }, { baseAmount: "-50" }, { baseAmount: "1.001" }, { amount: "23.80" }, { amount: "23.8000" }, { amount: "5" }, { amount: "x" }, { baseAmount: "1000", amount: "20" }],
    }
    const seen = { accepted: 0, refused: 0 }
    for (const percent of values.percent)
      for (const end of values.end)
        for (const more of values.more) {
          const discount = { percent, ...end, ...more }
          const input = { ...minimal, issueDate: "2026-12-22", dueDate: undefined, lines: [{ ...minimal.lines[0], quantity: "1", unitPrice: "1000", vat: { category: "S", rate: "19" } }], paymentDiscounts: [discount] } as unknown as InvoiceInput
          const isAccepted = await createInvoice(input, { syntax: "ubl", validate: false }).then(() => true, () => false)
          expect(meaningOf(discount, "2026-12-22", "1190.00") !== undefined, JSON.stringify(discount)).toBe(isAccepted)
          seen[isAccepted ? "accepted" : "refused"]++
        }
    expect(seen.accepted).toBeGreaterThan(100)
    expect(seen.refused).toBeGreaterThan(1000)
  })

  it("is what createInvoice writes, to the cent", async () => {
    for (const unitPrice of ["0.25", "0.75", "33.33", "1000", "12345.67"])
      for (const discount of [{ percent: "2", days: "14" }, { percent: "2.25", until: "2027-01-05" }, { percent: "0.5", days: "400", baseAmount: "0.99" }, { percent: "100", days: "0" }]) {
        const input = { ...minimal, issueDate: "2026-12-22", dueDate: undefined, lines: [{ ...minimal.lines[0], quantity: "1", unitPrice }], paymentDiscounts: [discount] } as unknown as InvoiceInput
        const { xml, totals } = await createInvoice<"extended">(input, { syntax: "cii", profile: "extended", validate: false })
        const meaning = meaningOf(discount, "2026-12-22", totals.due)!
        expect(/ActualDiscountAmount[^>]*>([^<]*)/.exec(xml)?.[1]).toBe(meaning.amounts!.discount)
        // The engine accepts only the very amount.
        const same = { ...discount, amount: meaning.amounts!.discount }
        await createInvoice<"extended">({ ...input, paymentDiscounts: [same] } as unknown as InvoiceInput, { syntax: "cii", profile: "extended", validate: false })
        expect(Number(meaning.amounts!.discount) + Number(meaning.amounts!.payable)).toBeCloseTo(Number(totals.due), 5)
      }
  })
})

describe("what is wrong with a discount", () => {
  it.each<[string, object, string, string, string]>([
    ["nothing", {}, "percent", "Diese Angabe fehlt.", "This is missing."],
    ["no end", { percent: "2" }, "days", "Diese Angabe fehlt.", "This is missing."],
    ["a cleared date", { percent: "2", until: "" }, "until", "Diese Angabe fehlt.", "This is missing."],
    ["words", { percent: "zwei", days: "14" }, "percent", "Ein Prozentsatz von 0 bis 100.", "A percentage from 0 to 100."],
    ["more than everything", { percent: "101", days: "14" }, "percent", "Ein Prozentsatz von 0 bis 100.", "A percentage from 0 to 100."],
    ["three decimals", { percent: "2.125", days: "14" }, "percent", "Höchstens zwei Nachkommastellen.", "At most two decimals."],
    ["half a day", { percent: "2", days: "1.5" }, "days", "Eine ganze Zahl von Tagen, höchstens 9999.", "A whole number of days, at most 9999."],
    ["two ends", { percent: "2", days: "7", until: "2027-01-05" }, "days", "Entweder Tage oder ein letzter Tag, nicht beides.", "Either a number of days or a last day, not both."],
    ["a date before the invoice", { percent: "2", until: "2026-12-21" }, "until", "Das ist vor dem Rechnungsdatum.", "This is before the issue date."],
    ["a date far away", { percent: "2", until: "2099-01-01" }, "until", "Das ist mehr als 9999 Tage nach dem Rechnungsdatum.", "This is more than 9999 days after the issue date."],
    ["no date", { percent: "2", until: "soon" }, "until", "Das ist kein Datum.", "This is not a date."],
    ["a base in words", { percent: "2", days: "14", baseAmount: "x" }, "baseAmount", "Das ist kein Betrag.", "This is not an amount."],
    ["an exact base", { percent: "2", days: "14", baseAmount: "1.234" }, "baseAmount", "Höchstens zwei Nachkommastellen.", "At most two decimals."],
    ["another amount", { percent: "2", days: "14", amount: "5.00" }, "amount", "Das passt nicht zum Prozentsatz. Lass das Feld leer, dann wird der Betrag berechnet.", "This does not match the percentage. Leave it empty to have it calculated."],
  ])("is said at its field: %s", async (_, discount, field, german, english) => {
    const result = await work.create(withGroups(withDiscounts({ percent: "3", days: "7" }, discount)), "ubl")
    if (result.status !== "rejected") throw new Error(result.status)
    const issue = result.issues.find((i) => formatPath(i.path) === `paymentDiscounts[1].${field}`)!
    expect([issueText(issue, "de"), issueText(issue, "en")]).toEqual([german, english])
    expect(result.issues.every((i) => formatPath(i.path).startsWith("paymentDiscounts[1]."))).toBe(true)
  })
  it("is said at the payment terms if they have one, too", async () => {
    const result = await work.create({ ...withDiscounts({ percent: "3", days: "7" }), paymentTerms: "#SKONTO#TAGE=7#PROZENT=3.00#\n" }, "ubl")
    if (result.status !== "rejected") throw new Error(result.status)
    expect(result.issues.map((i) => [formatPath(i.path), issueText(i, "de")])).toEqual([["paymentTerms", "Wenn oben ein Skonto steht, darf hier keine Zeile mit # beginnen."]])
  })
})

describe("the preview of the pages", () => {
  const letter = { version: 1, layout: "letter" } as const
  it("has the finished discounts, and says that an unfinished one cannot be saved", async () => {
    const usual = { percent: "2", days: "14" }
    for (const [discounts, isFinished] of [[[usual], true], [[{}, usual], false], [[usual, { percent: "3" }], false], [[usual, { percent: "3", until: "" }], false], [[usual, { ...usual, amount: "0.01" }], false], [[usual, null], false]] as const) {
      const preview = await work.previewPages(withDiscounts(...discounts), "de", letter)
      if (preview.status !== "drawn") throw new Error(preview.status)
      const text = (await shownText(preview.pdf)).flat().map((p) => p.text).join(" ")
      expect(text.match(/Skonto/g), JSON.stringify(discounts)).toHaveLength(1)
      expect(text).toContain("2 % Skonto bei Zahlung innerhalb von 14 Tagen")
      expect(preview.isFinished).toBe(isFinished)
      expect(preview.isFinished).toBe((await work.createPdf(withGroups(withDiscounts(...discounts)), { language: "de", design: letter })).status === "written")
    }
  })
})
