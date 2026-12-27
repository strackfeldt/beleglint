import { describe, expect, it } from "vitest"
import { parseDecimal, showDecimal, showMoney } from "../src/shared/decimal.ts"
import { extras, newDraft, offeredDraft, setAt, withGroups } from "../src/shared/draft.ts"
import type { Draft } from "../src/shared/types.ts"

describe("decimals", () => {
  it.each([
    ["1234,5", "1234.5"],
    ["1.234,50", "1234.50"],
    ["1.234", "1234"],
    ["1.5", "1.5"],
    ["-2,25", "-2.25"],
    ["1 234,50", "1234.50"],
    ["12,3,4", "12,3,4"],
    ["zwei", "zwei"],
    ["", ""],
  ])("reads German %s as %s", (typed, expected) => expect(parseDecimal(typed, "de")).toBe(expected))
  it.each([
    ["1,234.50", "1234.50"],
    ["1.234", "1.234"],
    ["1,5", "1.5"],
  ])("reads English %s as %s", (typed, expected) => expect(parseDecimal(typed, "en")).toBe(expected))
  it("shows what parseDecimal can read again", () => {
    for (const locale of ["de", "en"] as const) for (const value of ["1234.5", "1.234", "-0.005", "19"]) expect(parseDecimal(showDecimal(value, locale), locale)).toBe(value)
  })
})

it("shows amounts without rounding them, also in a currency without decimals", () => {
  const plain = (amount: string, currency: string, locale: "de" | "en") => showMoney(amount, currency, locale).replace(/\s/g, " ")
  expect(["2975.00", "59.50", "2915.50", "-59.50"].map((a) => plain(a, "JPY", "en"))).toEqual(["¥2,975", "¥59.50", "¥2,915.50", "-¥59.50"])
  expect(["1190.00", "23.80", "1000"].map((a) => plain(a, "EUR", "de"))).toEqual(["1.190,00 €", "23,80 €", "1.000,00 €"])
})

describe("setAt", () => {
  it("removes groups that become empty", () => {
    const draft = setAt({ number: "1" }, ["delivery", "address", "city"], "Berlin")
    expect(draft).toEqual({ number: "1", delivery: { address: { city: "Berlin" } } })
    expect(setAt(draft, ["delivery", "address", "city"], "")).toEqual({ number: "1" })
    expect(setAt(setAt({}, ["notes", 0], "x"), ["notes", 0], "")).toEqual({})
  })
  it("keeps a line whose last field is cleared", () => {
    expect(setAt({ lines: [{ name: "a" }, { name: "b" }] }, ["lines", 0, "name"], "")).toEqual({ lines: [{}, { name: "b" }] })
  })
})

describe("offeredDraft", () => {
  const previous = { seller: { name: "Seller" }, payment: { method: "transfer", iban: "DE1" } }
  const open = (offer: Draft) => offeredDraft("2026-12-25", previous, offer)
  it("fills in the seller and their account", () => expect(open({ number: "2" })).toMatchObject({ number: "2", ...previous }))
  it("does not give the seller's account to a payee", () => {
    expect(open({ payee: { name: "Factor" } })).toMatchObject({ seller: previous.seller, payment: { method: "transfer" } })
    expect(open({ payee: { name: "Factor" } }).payment).not.toHaveProperty("iban")
  })
  it("keeps the payment of the offer", () => {
    const payment = { method: "transfer", iban: "DE2" }
    expect(open({ payee: { name: "Factor" }, payment }).payment).toEqual(payment)
  })
})

describe("newDraft", () => {
  const seller = { name: "Seller" }
  const next = (payment: unknown) => newDraft("2026-12-25", { number: "1", seller, buyer: { name: "First customer" }, payment })
  it("keeps the seller and their account, but no reference", () => {
    const draft = next({ method: "transfer", iban: "DE1", bic: "B", accountName: "Seller", reference: "Invoice 1" })
    expect(draft).toMatchObject({ seller, payment: { method: "transfer", iban: "DE1", bic: "B", accountName: "Seller" } })
    expect(draft.payment).not.toHaveProperty("reference")
  })
  it("keeps every account of the seller", () => {
    const payment = { method: "transfer", accountId: "00123", bic: "MARKDEF1100", furtherAccounts: [{ accountId: "00234" }] }
    expect(next(payment).payment).toEqual(payment)
    const iban = { method: "transfer", iban: "DE1", furtherAccounts: [{ iban: "DE2" }] }
    expect(next(iban).payment).toEqual(iban)
  })
  it("does not pay the payee of the previous invoice", () => {
    const payment = { method: "transfer", code: "30", accountId: "00123", accountName: "Factor", furtherAccounts: [{ iban: "DE2" }] }
    const draft = newDraft("2026-12-25", { seller, payee: { name: "Factor" }, payment })
    expect(draft.payment).toEqual({ method: "transfer" })
    expect(draft).not.toHaveProperty("payee")
  })
  const account = { iban: "DE1", accountId: "001", bic: "B", accountName: "Factor", furtherAccounts: [{ iban: "DE2" }] }
  it.each<[string, object, object]>([
    ["no method", { ...account, code: "30", creditorId: "C1" }, { method: "transfer" }],
    ["a transfer", { ...account, method: "transfer", creditorId: "C1" }, { method: "transfer" }],
    ["a direct debit", { ...account, method: "sepa-direct-debit", code: "49", mandateId: "M", creditorId: "C1", debtorIban: "DE3" }, { method: "sepa-direct-debit", code: "49" }],
    ["another method", { ...account, method: "other", code: "10", creditorId: "C1" }, { method: "other", code: "10" }],
    ["a card", { ...account, method: "card", code: "54", cardNumber: "4711" }, { method: "transfer" }],
  ])("keeps nothing of a previous payee: %s", (_, payment, expected) => {
    expect(newDraft("2026-12-25", { seller, payee: { name: "Factor" }, payment }).payment).toEqual(expected)
  })
  it("keeps the creditor identifier that is named as the seller's", () => {
    const payment = { method: "sepa-direct-debit", creditorId: "C1", creditorIdOwner: "seller" }
    expect(newDraft("2026-12-25", { seller, payee: { name: "Factor" }, payment }).payment).toEqual({ method: "sepa-direct-debit", creditorId: "C1" })
  })
  it("keeps the seller's account if the method is missing", () => expect(next({ iban: "DE1" }).payment).toEqual({ method: "transfer", iban: "DE1" }))
  it("replaces the card of the previous customer by a transfer", () => {
    expect(next({ method: "card", code: "54", cardNumber: "4711", cardholder: "x" }).payment).toEqual({ method: "transfer" })
  })
  it("does not take the creditor identifier of a payee for the seller's", () => {
    expect(next({ method: "sepa-direct-debit", creditorId: "C1", creditorIdOwner: "payee" }).payment).toEqual({ method: "sepa-direct-debit" })
  })
  it("keeps nothing of the previous customer's direct debit", () => {
    const draft = next({ method: "sepa-direct-debit", mandateId: "M1", creditorId: "C1", debtorIban: "DE2", reference: "Invoice 1" })
    expect(draft.payment).toEqual({ method: "sepa-direct-debit", creditorId: "C1" })
    expect(JSON.stringify(draft)).not.toContain("First customer")
  })
})

describe("extras", () => {
  it("lists payment fields that the form hides for the chosen method", () => {
    const paths = (payment: unknown) => extras({ payment }).map((e) => e.path.join("."))
    expect(paths({ method: "transfer", iban: "x", bic: "x", accountName: "x", code: "30", debtorIban: "x" })).toEqual(["payment.code", "payment.debtorIban"])
    expect(paths({ method: "sepa-direct-debit", mandateId: "x", creditorId: "x", debtorIban: "x", reference: "x" })).toEqual(["payment.reference"])
    expect(paths({ method: "other", code: "10", text: "x" })).toEqual(["payment.text"])
  })
  it("finds nothing in a new invoice", () => expect(extras(newDraft("2026-12-25"))).toEqual([]))
  it("finds what the form does not show", () => {
    const draft = {
      ...newDraft("2026-12-25"),
      currency: "CHF",
      notes: ["shown", "second"],
      allowances: [{ reason: "Rabatt", amount: "10.00" }],
      lines: [{ name: "a", period: { start: "2026-12-01" } }],
      seller: { name: "x", legalInfo: "HRB" },
    }
    expect(extras(draft).map((e) => e.path)).toEqual(expect.arrayContaining([["currency"], ["notes", 1], ["allowances"], ["lines", 0, "period"], ["seller", "legalInfo"]]))
    expect(extras(draft)).toHaveLength(5)
  })
})

it("withGroups accepts an empty draft", () => {
  expect(withGroups({})).toMatchObject({ seller: { address: {}, contact: {} }, payment: {}, lines: [] })
})
