// Early payment discounts (Skonto) in all profiles, and the profile extended.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { type CoreInvoiceInput, createInvoice, type InvoiceInput, InvoiceInputError, InvoiceRejectedError, type PaymentDiscount, type Profile } from "../src/create.ts"
import { checkInput } from "../src/create/check.ts"
import { nameOf, profileOf } from "../src/create/profiles.ts"
import { validate } from "../src/index.ts"
import { compareInvoices, readInvoice, type ReceivedInvoice } from "../src/read.ts"
import { core, full, minimal, peppol, peppolFull, randomCoreInvoice } from "./helpers/invoices.ts"
import { lost, write } from "./helpers/read.ts"

// The invoice amounts to 1190.00 EUR.
const invoice: InvoiceInput = { ...minimal, issueDate: "2026-12-22", dueDate: "2027-01-21", lines: [{ ...minimal.lines[0]!, quantity: 10, unitPrice: "100.00", vat: { category: "S", rate: 19 } }] }
const discounts: ReadonlyArray<PaymentDiscount> = [{ percent: 3, days: 7 }, { percent: "2.5", until: "2027-01-05", baseAmount: "595.00", amount: "14.88" }]
const LINES = "#SKONTO#TAGE=7#PROZENT=3.00#\n#SKONTO#TAGE=14#PROZENT=2.50#BASISBETRAG=595.00#\n"
const extended = async (input: CoreInvoiceInput) => createInvoice<"extended">(input, { syntax: "cii", profile: "extended" })
const termsOf = async (xml: string) => (await readInvoice(xml)).invoice
const problems = (input: unknown, profile?: Profile) =>
  createInvoice<"en16931">(input as CoreInvoiceInput, { syntax: "cii", validate: false, profile: (profile ?? "xrechnung") as "en16931" }).then(
    () => [],
    (e: InvoiceInputError) => e.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  )

describe("in XRechnung", () => {
  for (const syntax of ["ubl", "cii"] as const)
    for (const typeCode of ["380", "381"] as const)
      it(`is the text that BR-DE-18 prescribes: ${syntax} ${typeCode}`, async () => {
        for (const [paymentTerms, before] of [[undefined, ""], ["Bitte Rechnungsnummer angeben", "Bitte Rechnungsnummer angeben\n"], ["Zwei\r\nZeilen \n", "Zwei\nZeilen\n"]] as const) {
          const input = { ...invoice, typeCode, ...(paymentTerms ? { paymentTerms } : {}), paymentDiscounts: discounts }
          const { xml, totals, report } = await createInvoice(input, { syntax })
          expect(report!.valid).toBe(true)
          expect(totals.due).toBe("1190.00")
          expect(xml).toContain(`>${before}${LINES}</`)
          const read = await readInvoice(xml)
          expect(read.unmapped).toEqual([])
          expect(read.invoice.dueDate).toBe("2027-01-21")
          expect(read.invoice.paymentTerms).toBe(before.trimEnd() || undefined)
          expect(read.invoice.paymentDiscounts).toEqual([{ percent: "3.00", days: "7" }, { percent: "2.50", days: "14", baseAmount: "595.00" }])
          expect((await createInvoice(read.invoice as InvoiceInput, { syntax })).xml).toBe(xml)
        }
      })

  it("leaves out a base that is the amount due", async () => expect(await write({ ...invoice, paymentDiscounts: [{ percent: 2, days: 0, baseAmount: 1190 }] }, "ubl")).toContain(">#SKONTO#TAGE=0#PROZENT=2.00#\n<"))
  it("counts days across a change of the clocks and in a leap year", async () =>
    expect(await write({ ...invoice, issueDate: "2028-02-28", paymentDiscounts: [{ percent: 2, until: "2028-04-01" }] }, "ubl")).toContain("TAGE=33#"))
  it("is not needed", async () => expect(await write({ ...invoice, paymentDiscounts: [] }, "ubl")).toBe(await write(invoice, "ubl")))
})

describe("problems", () => {
  it.each<[string, object, string[]]>([
    ["nothing", {}, ["paymentDiscounts.0.percent: Missing percentage of the discount.", "paymentDiscounts.0.days: Missing days, or until for a date."]],
    ["both ends", { percent: 2, days: 7, until: "2026-12-29" }, ["paymentDiscounts.0.days: Give either days or until."]],
    ["part of a day", { percent: 2, days: 7.5 }, ["paymentDiscounts.0.days: Expected a whole number of days after the issue date, at most 9999; got 7.5."]],
    ["negative days", { percent: 2, days: -1 }, ["paymentDiscounts.0.days: Expected a whole number of days after the issue date, at most 9999; got -1."]],
    ["an end before the issue date", { percent: 2, until: "2026-12-21" }, ["paymentDiscounts.0.until: Before the issue date, 2026-12-22."]],
    ["an end after more than 9999 days", { percent: 2, until: "2055-12-22" }, ["paymentDiscounts.0.until: More than 9999 days after the issue date, 2026-12-22."]],
    ["a third decimal", { percent: "2.125", days: 7 }, ["paymentDiscounts.0.percent: The percentage has at most two decimals, got 2.125."]],
    ["more than everything", { percent: 100.5, days: 7 }, ["paymentDiscounts.0.percent: Expected a percentage from 0 to 100, got 100.5."]],
    ["less than nothing", { percent: -2, days: 7 }, ["paymentDiscounts.0.percent: Expected a percentage from 0 to 100, got -2."]],
    ["another amount", { percent: 2, days: 7, amount: "23.81" }, ["paymentDiscounts.0.amount: 2 % of 1190.00 is 23.80, got 23.81."]],
    ["another amount for the base", { percent: 2, days: 7, baseAmount: 100, amount: "2.01" }, ["paymentDiscounts.0.amount: 2 % of 100.00 is 2.00, got 2.01."]],
    ["an unknown field", { percent: 2, days: 7, base: 1 }, ["paymentDiscounts.0.base: Unknown field; it would be missing from the invoice."]],
  ])("%s", async (_, discount, expected) => {
    for (const profile of ["xrechnung", "en16931", "extended"] as const) expect(await problems({ ...invoice, paymentDiscounts: [discount] }, profile)).toEqual(expected)
  })
  it("a discount in the text as well", async () => {
    for (const paymentTerms of ["#SKONTO#TAGE=7#PROZENT=3.00#\n", "Text\n #1", "Net 30\r#SKONTO#TAGE=5#PROZENT=3.00#"]) expect(await problems({ ...invoice, paymentTerms, paymentDiscounts: discounts })).toEqual([expect.stringMatching(/^paymentTerms: Beside paymentDiscounts/)])
    expect(await problems({ ...invoice, paymentTerms: "Auftrag #12 und #13", paymentDiscounts: discounts })).toEqual([])
  })
})

describe("where there is only text", () => {
  it("has the German form between Germans", async () => {
    for (const syntax of ["ubl", "cii"] as const) {
      const { xml } = await createInvoice<"en16931">({ ...invoice, paymentDiscounts: discounts }, { syntax, profile: "en16931" })
      expect(xml).toContain(`>${LINES}</`)
      expect((await termsOf(xml)).paymentDiscounts).toHaveLength(2)
    }
    const { xml } = await createInvoice({ ...peppolFull, paymentDiscounts: discounts }, { syntax: "ubl", profile: "peppol", validate: false })
    expect(xml).toMatch(/#SKONTO#TAGE=7#PROZENT=3\.00#\n#SKONTO#TAGE=14#PROZENT=2\.50#BASISBETRAG=595\.00#\n</)
  })
  it("has words for everyone else, which stay text", async () => {
    const text = "Net 30 days\n3 % early payment discount if paid by 2026-12-29\n2.5 % early payment discount if paid by 2027-01-05, on 595.00 EUR"
    const input = { ...core, issueDate: "2026-12-22", lines: invoice.lines, paymentTerms: "Net 30 days", paymentDiscounts: discounts }
    for (const syntax of ["ubl", "cii"] as const) {
      const { xml } = await createInvoice<"en16931">(input, { syntax, profile: "en16931" })
      expect(await termsOf(xml)).toMatchObject({ paymentTerms: text })
      expect(await termsOf(xml)).not.toHaveProperty("paymentDiscounts")
    }
    const { xml } = await createInvoice({ ...peppol, issueDate: "2026-12-22", lines: invoice.lines, paymentTerms: "Net 30 days", paymentDiscounts: discounts }, { syntax: "ubl", profile: "peppol", validate: false })
    expect(await termsOf(xml)).toMatchObject({ paymentTerms: text })
  })
})

describe("text that is not exactly in the form stays text", () => {
  it.each([
    "#SKONTO#TAGE=7#PROZENT=3.00#", // no line break
    "#SKONTO#TAGE=7#PROZENT=3.0#\n",
    "#SKONTO#TAGE=7#PROZENT=3,00#\n",
    "#Skonto#TAGE=7#PROZENT=3.00#\n",
    " #SKONTO#TAGE=7#PROZENT=3.00#\n",
    "#SKONTO#TAGE=7#PROZENT=3.00# \n",
    "#SKONTO#TAGE=7#PROZENT=300.00#\n",
    "#SKONTO#TAGE=7#PROZENT=3.00#BASISBETRAG=10#\n",
    "#SKONTO#TAGE=7#PROZENT=3.00#\n#VERZUG#TAGE=30#PROZENT=5.00#\n",
    "#SKONTO#TAGE=7#PROZENT=3.00#\n#SKONTO#\n",
  ])("%j", async (paymentTerms) => {
    const read = await termsOf(await write({ ...invoice, paymentTerms }, "ubl"))
    expect(read.paymentTerms).toBe(paymentTerms)
    expect(read).not.toHaveProperty("paymentDiscounts")
  })
  it("also between countries that do not know the form", async () => {
    const terms = "#SKONTO#TAGE=7#PROZENT=3.00#\n"
    const { xml } = await createInvoice<"en16931">({ ...core, paymentTerms: terms }, { syntax: "ubl", profile: "en16931" })
    expect((await termsOf(xml)).paymentTerms).toBe(terms)
  })
  it("but free text can stand before, between and after the lines", async () => {
    const read = await termsOf(await write({ ...invoice, paymentTerms: "A\n#SKONTO#TAGE=7#PROZENT=3.00#\nB #1\n#SKONTO#TAGE=10#PROZENT=0.00#\nC" }, "ubl"))
    expect(read).toMatchObject({ paymentTerms: "A\nB #1\nC", paymentDiscounts: [{ percent: "3.00", days: "7" }, { percent: "0.00", days: "10" }] })
  })
})

describe("profile extended", () => {
  it("states each discount in fields, and one due date", async () => {
    const { xml, issues, report, totals } = await extended({ ...invoice, paymentTerms: "Bitte Rechnungsnummer angeben", paymentDiscounts: discounts })
    expect({ rules: report!.ruleSet!.id, valid: report!.valid, issues, due: totals.due }).toEqual({ rules: "zugferd-extended", valid: true, issues: [], due: "1190.00" })
    expect(xml.match(/<ram:DueDateDateTime>/g)).toHaveLength(1)
    expect(xml.replace(/>\s+</g, "><")).toContain(
      '<ram:ApplicableTradePaymentDiscountTerms><ram:BasisDateTime><udt:DateTimeString format="102">20261222</udt:DateTimeString></ram:BasisDateTime><ram:BasisPeriodMeasure unitCode="DAY">14</ram:BasisPeriodMeasure><ram:BasisAmount>595.00</ram:BasisAmount><ram:CalculationPercent>2.50</ram:CalculationPercent><ram:ActualDiscountAmount>14.88</ram:ActualDiscountAmount></ram:ApplicableTradePaymentDiscountTerms>',
    )
    const read = await readInvoice(xml)
    expect(read.unmapped).toEqual([])
    expect(read.invoice).toMatchObject({
      dueDate: "2027-01-21",
      paymentTerms: "Bitte Rechnungsnummer angeben",
      paymentDiscounts: [{ percent: "3.00", days: "7", baseAmount: "1190.00", amount: "35.70" }, { percent: "2.50", days: "14", baseAmount: "595.00", amount: "14.88" }],
    })
    expect((await extended(read.invoice as CoreInvoiceInput)).xml).toBe(xml)
  })

  it("says if nothing needs it, also without checking", async () => {
    const warning = { path: [], exact: false, source: "input", severity: "warning", message: expect.stringContaining('Use "en16931" instead') }
    expect((await extended(invoice)).issues).toEqual([warning])
    expect((await createInvoice<"extended">(core, { syntax: "cii", profile: "extended", validate: false })).issues).toEqual([warning])
    expect((await createInvoice<"en16931">(core, { syntax: "cii", profile: "en16931" })).issues).toEqual([])
  })

  it("does not advise a profile that refuses the invoice", async () => {
    const input = { ...minimal, lines: [{ ...minimal.lines[0]!, vat: { category: "L", rate: 0 } }] } as CoreInvoiceInput
    expect((await extended(input)).issues).toEqual([])
  })

  it("does not exist in UBL", async () => {
    await expect(createInvoice(core, { syntax: "ubl" as "cii", profile: "extended" })).rejects.toThrow('The ZUGFeRD profile EXTENDED only exists in CII. Use syntax: "cii".')
  })

  it("holds everything that EN 16931 has, with the rules of EXTENDED", async () => {
    for (const input of [full, minimal, { ...minimal, precedingInvoices: [{ number: "1" }, { number: "2", issueDate: "2026-12-01" }] }, ...Array.from({ length: 200 }, (_, i) => randomCoreInvoice(i + 1, "cii"))]) {
      const created = await extended(input).catch((e: unknown) => {
        if (!(e instanceof InvoiceRejectedError || e instanceof InvoiceInputError)) throw e
        return e.issues
      })
      if ("xml" in created) {
        const read = await readInvoice(created.xml)
        expect(read.unmapped).toEqual([])
        // The first one can have a discount in its text; it is a field from then on.
        const again = await extended(read.invoice as CoreInvoiceInput)
        if (!input.paymentTerms?.startsWith("#SKONTO")) expect(again.xml).toBe(created.xml)
        expect((await extended((await readInvoice(again.xml)).invoice as CoreInvoiceInput)).xml).toBe(again.xml)
      } else expect(created.map((i) => `${i.ruleId} ${i.path.join(".")} ${i.message}`)).toEqual([])
    }
  })

  it("accepts what only the CII rules of EN 16931 refuse", async () => {
    const line = { ...minimal.lines[0]!, quantity: 1, unitPrice: 1000 }
    for (const input of [
      { ...minimal, lines: [{ ...line, vat: { category: "L", rate: 0 } }] },
      { ...minimal, lines: [{ ...line, vat: { category: "S", rate: "0.4" } }] },
      { ...minimal, seller: { ...minimal.seller, registrationId: { value: "HRB 1" } }, payee: { name: "Bank", registrationId: { value: "HRB 1", scheme: "0204" } } },
    ] as CoreInvoiceInput[]) {
      expect((await extended(input)).report!.valid).toBe(true)
      await expect(createInvoice<"en16931">(input, { syntax: "cii", profile: "en16931" })).rejects.toThrow(InvoiceInputError)
    }
  })

  it("names only rules that it has", () => {
    const rules = readFileSync(new URL("../../rules/data/zugferd/2.6/EXTENDED/FACTUR-X_EXTENDED.sch", import.meta.url), "utf8")
    const source = ["check", "syntax", "totals"].map((f) => readFileSync(new URL(`../src/create/${f}.ts`, import.meta.url), "utf8")).join("")
    const used = [...source.matchAll(/"(BR-(?!DE-)[A-Z]*-?\d+)"/g)].map((m) => m[1]!)
    const vat = ["S", "Z", "E", "AE", "IC", "G", "O", "AF", "AG"].flatMap((c) => ["02", "03", "04", "05", "06", "07"].map((n) => `BR-${c}-${n}`))
    expect(used.length).toBeGreaterThan(40)
    for (const id of [...used, ...vat]) {
      const name = nameOf(profileOf("extended"), id)
      expect(rules.includes(`id="${name ?? id}"`), id).toBe(name !== undefined)
    }
    expect(checkInput({ ...invoice, paymentTerms: "#x", paymentDiscounts: discounts }, profileOf("extended")).list).toMatchObject([{ path: ["paymentTerms"] }])
  })
})

describe("compareInvoices", () => {
  const input = { ...invoice, paymentTerms: "Text", paymentDiscounts: discounts, businessProcess: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0" }
  it("finds the discount of EXTENDED in the text of XRechnung, and back", async () => {
    const [x, u, e] = [await write(input, "cii"), await write(input, "ubl"), await write(input, "cii", "extended")]
    for (const [a, b] of [[x, e], [e, x], [u, e], [e, u]] as const) expect(compareInvoices(await readInvoice(a), await readInvoice(b))).toEqual([])
    const again = await write((await readInvoice(e)).invoice, "cii")
    expect(again).toBe(x)
  })
  it("finds it in the English sentence, but no other change of the text", async () => {
    const abroad = { ...core, issueDate: "2026-12-22", lines: invoice.lines, paymentTerms: "Net 30 days", paymentDiscounts: discounts }
    const [structured, text] = [await readInvoice(await write(abroad, "cii", "extended")), await write(abroad, "ubl", "en16931")]
    const both = async (xml: string) => {
      const other = await readInvoice(xml)
      return [compareInvoices(structured, other), compareInvoices(other, structured)].map((all) => all.map((d) => d.path.slice(0, 2).join(".")))
    }
    expect(await both(text)).toEqual([[], []])
    expect(await both(text.replace("Net 30", "Net 31"))).toEqual([["invoice.paymentTerms"], ["invoice.paymentTerms"]])
    for (const [from, to] of [["3 %", "4 %"], ["2026-12-29", "2026-12-30"], ["595.00 EUR", "596.00 EUR"]] as const) for (const paths of await both(text.replace(from, to))) expect(paths).toContain("invoice.paymentDiscounts")
  })
  it.each<[string, ReadonlyArray<PaymentDiscount>]>([
    ["another percentage", [{ percent: 2, days: 7 }, discounts[1]!]],
    ["another day", [{ percent: 3, days: 8 }, discounts[1]!]],
    ["another base", [discounts[0]!, { percent: "2.5", days: 14, baseAmount: "594.00" }]],
    ["one less", [discounts[0]!]],
    ["none", []],
  ])("finds %s", async (_, paymentDiscounts) => {
    for (const profile of ["xrechnung", "extended"] as const)
      expect(compareInvoices(await readInvoice(await write(input, "cii", "extended")), await readInvoice(await write({ ...input, paymentDiscounts }, "cii", profile))).map((d) => d.path.slice(0, 2).join("."))).toContain("invoice.paymentDiscounts")
  })
})

describe("documents of others", () => {
  const terms = (xml: string, content: string) => xml.replace(/<ram:SpecifiedTradePaymentTerms>[^]*<\/ram:SpecifiedTradePaymentTerms>/, content)
  const at = (days: string) => `<udt:DateTimeString format="102">${days}</udt:DateTimeString>`
  const discount = (content: string) => `<ram:ApplicableTradePaymentDiscountTerms>${content}</ram:ApplicableTradePaymentDiscountTerms>`
  const period = (days: string, unit = "DAY") => `<ram:BasisPeriodMeasure unitCode="${unit}">${days}</ram:BasisPeriodMeasure>`
  const PERCENT = "<ram:CalculationPercent>2</ram:CalculationPercent>"
  const due = (day: string) => `<ram:DueDateDateTime>${at(day)}</ram:DueDateDateTime>`
  const term = (content: string) => `<ram:SpecifiedTradePaymentTerms>${content}</ram:SpecifiedTradePaymentTerms>`
  const read = async (content: string) => {
    const xml = terms(await write({ ...invoice, paymentDiscounts: discounts }, "cii", "extended"), content)
    const { invoice: { dueDate, paymentTerms, paymentDiscounts }, unmapped } = await readInvoice(xml)
    return { dueDate, paymentTerms, paymentDiscounts, unmapped: unmapped.map((u) => `${u.value} ${u.reason}`) }
  }
  type Read = Pick<ReceivedInvoice, "dueDate" | "paymentTerms" | "paymentDiscounts"> & { unmapped: string[] }
  it.each<[string, string, Partial<Read>]>([
    ["the end as due date, and the full amount after it", term(due("20261229") + discount(PERCENT)) + term(due("20270121")), { dueDate: "2027-01-21", paymentDiscounts: [{ percent: "2", until: "2026-12-29" }] }],
    ["days without a start", term(discount(period("10") + PERCENT)), { paymentDiscounts: [{ percent: "2", days: "10" }] }],
    ["days from another day", term(discount(`<ram:BasisDateTime>${at("20270101")}</ram:BasisDateTime>${period("10")}${PERCENT}`)), { paymentDiscounts: [{ percent: "2", until: "2027-01-11" }] }],
    ["the due date of the full amount beside the discount", term(due("20270121") + discount(period("10") + PERCENT)), { dueDate: "2027-01-21", paymentDiscounts: [{ percent: "2", days: "10" }] }],
    ["the end twice", term(due("20270101") + discount(period("10") + PERCENT)) + term(due("20270121")), { dueDate: "2027-01-21", paymentDiscounts: [{ percent: "2", days: "10" }] }],
    ["another unit", term(discount(period("2", "WEE") + PERCENT)), { paymentDiscounts: [{ percent: "2" }], unmapped: ["2 unsupported-value"] }],
    ["an amount that is wrong", term(discount(`${period("10")}${PERCENT}<ram:ActualDiscountAmount>20.00</ram:ActualDiscountAmount>`)), { paymentDiscounts: [{ percent: "2", days: "10" }], unmapped: ["20.00 conflict"] }],
    ["neither percentage nor amount", term(due("20270121") + discount(`<ram:BasisDateTime>${at("20261222")}</ram:BasisDateTime>${period("7")}<ram:BasisAmount>100.00</ram:BasisAmount>`)), { dueDate: "2027-01-21", unmapped: ["20261222 no-field", "7 no-field", "100.00 no-field"] }],
    ["several texts", term("<ram:Description>Mit Skonto</ram:Description>" + discount(period("10") + PERCENT)) + term("<ram:Description>Ohne Abzug</ram:Description>"), { paymentTerms: "Mit Skonto\nOhne Abzug", paymentDiscounts: [{ percent: "2", days: "10" }] }],
    ["the same in text and fields", term("<ram:Description>#SKONTO#TAGE=10#PROZENT=2.00#\n#SKONTO#TAGE=20#PROZENT=1.00#\n</ram:Description>" + discount(period("10") + PERCENT)), { paymentDiscounts: [{ percent: "2", days: "10" }, { percent: "1.00", days: "20" }] }],
    ["interest", term(`${due("20270121")}<ram:ApplicableTradePaymentPenaltyTerms>${PERCENT}</ram:ApplicableTradePaymentPenaltyTerms>`), { dueDate: "2027-01-21", unmapped: ["2 no-field"] }],
  ])("%s", async (_, content, expected) => expect(await read(content)).toEqual({ dueDate: undefined, paymentTerms: undefined, paymentDiscounts: undefined, unmapped: [], ...expected }))

  /** Not in the repository: node packages/rules/scripts/sync.ts --corpus */
  const samples = join(import.meta.dirname, "../../conformance/corpus/zugferd")
  it.skipIf(!existsSync(samples))("reads the discounts of the official samples, and nothing of them is lost", async () => {
    let count = 0
    for (const name of readdirSync(samples, { recursive: true, encoding: "utf8" }).filter((n) => n.toLowerCase().endsWith(".xml"))) {
      const xml = readFileSync(join(samples, name), "utf8")
      const result = await readInvoice(xml)
      expect(lost(xml, result), name).toEqual([])
      const stated = xml.match(/<ram:ApplicableTradePaymentDiscountTerms>|^.*#SKONTO#/gm)?.length ?? 0
      expect(result.invoice.paymentDiscounts ?? [], name).toHaveLength(stated)
      expect(result.unmapped.filter((u) => u.location.includes("DiscountTerms")), name).toEqual([])
      count += stated
    }
    expect(count).toBeGreaterThan(20)
  })
  it("are valid", async () => expect((await validate((await extended({ ...invoice, paymentDiscounts: discounts })).xml)).valid).toBe(true))
})
