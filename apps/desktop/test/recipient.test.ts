// Nobody's account may end up on an invoice that pays somebody else.
import { describe, expect, it } from "vitest"
import { change, newDraft, offeredDraft } from "../src/shared/draft.ts"
import { accountNumbers, canPutBack, dropsDetails, isSameRecipient, putBack } from "../src/shared/recipient.ts"
import type { Draft } from "../src/shared/types.ts"

const today = "2026-12-25"
const seller = {
  name: "Seller A",
  vatId: "DE111111111",
  taxNumber: "29/815/08154",
  registrationId: { value: "HRB 1" },
  identifiers: [{ value: "4000001123452", scheme: "0088" }],
  address: { city: "Berlin", country: "DE" },
  electronicAddress: { scheme: "EM", value: "a@example.com" },
  contact: { name: "Contact A", phone: "1", email: "a@example.com" },
}
const other = { name: "Seller B", vatId: "DE222222222" }

/** Every field that says where the money goes, in each way an assistant can write it. */
const payments: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["iban", { method: "transfer", iban: "SECRET" }],
  ["iban without a method", { iban: "SECRET" }],
  ["accountId", { method: "transfer", code: "30", accountId: "SECRET" }],
  ["accountId without a method", { accountId: "SECRET" }],
  ["bic", { method: "transfer", bic: "SECRET" }],
  ["accountName", { method: "transfer", accountName: "SECRET" }],
  ["furtherAccounts", { method: "transfer", furtherAccounts: [{ iban: "SECRET" }, { accountId: "SECRET" }] }],
  ["furtherAccounts without a method", { furtherAccounts: [{ iban: "SECRET" }] }],
  ["creditorId", { method: "sepa-direct-debit", creditorId: "SECRET" }],
  ["creditorId of the payee", { method: "sepa-direct-debit", creditorId: "SECRET", creditorIdOwner: "payee" }],
]
const payees: ReadonlyArray<readonly [string, unknown]> = [
  ["a payee", { name: "Factor" }],
  ["an empty payee", {}],
]
const restarted = (draft: Draft): Draft => JSON.parse(JSON.stringify(draft)) as Draft

/** How a draft becomes the next one. */
const steps: ReadonlyArray<readonly [string, (draft: Draft) => Draft]> = [
  ["new invoice", (draft) => newDraft(today, draft)],
  ["offer", (draft) => offeredDraft(today, draft, { number: "2" })],
  ["offer of the same seller", (draft) => offeredDraft(today, draft, { seller: { name: "Seller A" } })],
  ["removed payee", (draft) => change(draft, ["payee"], undefined).draft],
  ["removed payee, then a new invoice", (draft) => newDraft(today, change(draft, ["payee"], undefined).draft)],
  ["removed payee, then an offer", (draft) => offeredDraft(today, change(draft, ["payee"], undefined).draft, { number: "2" })],
]

describe.each(payments)("payment details: %s", (_, payment) => {
  for (const [name, step] of steps)
    for (const restart of [false, true]) {
      const next = (draft: Draft) => (restart ? restarted(step(restarted(draft))) : step(draft))
      it.each(payees)(`${name}${restart ? " after a restart" : ""}: go with %s`, (_, payee) => {
        const draft = next({ seller, payee, payment })
        expect(JSON.stringify(draft)).not.toContain("SECRET")
        expect(draft.payment).toHaveProperty("method")
        expect(draft).not.toHaveProperty("payee")
      })
    }

  it.each<[string, Draft]>([
    ["another seller", { seller: other }],
    ["another name", { seller: { ...seller, name: "Seller B" } }],
    ["another VAT ID", { seller: { ...seller, vatId: "DE222222222" } }],
    ["another tax number", { seller: { name: "Seller A", taxNumber: "1/2/3" } }],
    ["another registration ID", { seller: { name: "Seller A", registrationId: { value: "HRB 2" } } }],
    ["another identifier", { seller: { name: "Seller A", identifiers: [{ value: "4000001987658", scheme: "0088" }] } }],
    ["the identifier in another scheme", { seller: { identifiers: [{ value: "4000001123452", scheme: "0002" }] } }],
    ["a seller nobody can identify", { seller: { address: { city: "Köln" } } }],
    ["a payee", { payee: { name: "Factor" } }],
    ["an empty payee", { payee: {} }],
    ["the same seller and a payee", { seller, payee: { name: "Factor" } }],
  ])("an offer with %s does not get them", (_, offer) => {
    for (const previous of [{ seller, payment }, restarted({ seller, payment })]) expect(JSON.stringify(offeredDraft(today, previous, offer))).not.toContain("SECRET")
  })

  it("an offer that brings only a part is not completed", () => {
    for (const offered of [{ method: "transfer", bic: "B" }, { method: "transfer" }, { reference: "x" }, { method: "sepa-direct-debit", mandateId: "M" }])
      for (const offer of [{ seller: other }, { payee: {} }, { seller }, {}]) expect(offeredDraft(today, { seller, payment }, { ...offer, payment: offered }).payment).toEqual(offered)
  })

  it("stay with the same seller", () => {
    if (payment.creditorIdOwner === "payee") return
    const kept = { method: "transfer", ...payment }
    const same = [{}, { seller: {} }, { seller }, { seller: { name: " Seller  A" } }, { seller: { vatId: "DE 111 111 111" } }, { seller: { name: "Seller A", identifiers: seller.identifiers } }]
    for (const previous of [{ seller, payment }, restarted({ seller, payment })]) {
      expect(newDraft(today, previous).payment).toEqual(kept)
      for (const offer of same) expect(offeredDraft(today, previous, offer).payment).toEqual(kept)
    }
  })

  it("can be put back after the payee was removed, and are the seller's then", () => {
    const { draft, removed } = change({ seller, payee: { name: "Factor" }, payment }, ["payee"], undefined)
    expect(removed).toBeDefined()
    const { creditorIdOwner: _, ...kept }: Record<string, unknown> = { method: "transfer", ...payment }
    const back = putBack(draft, removed!)
    expect(back.payment).toEqual(kept)
    expect(newDraft(today, restarted(back)).payment).toEqual(kept)
  })
})

describe("another seller", () => {
  it.each<[string, object]>([
    ["creditor identifier", { method: "sepa-direct-debit", code: "49", creditorId: "C", creditorIdOwner: "seller" }],
    ["way to be paid", { method: "other", code: "10" }],
  ])("starts without the %s of the seller before, and so does a payee", (_, payment) => {
    for (const offer of [{ seller: other }, { payee: { name: "Factor" } }, { payee: {} }])
      for (const payee of [{}, { payee: { name: "Factor" } }]) expect(offeredDraft(today, { seller, payment, ...payee }, offer).payment).toEqual({ method: "transfer" })
  })
  it.each<[string, object, object]>([
    ["identifiers", { identifiers: [{ value: "A-123" }] }, { identifiers: [{ value: "A123" }] }],
    ["identifiers in capitals", { identifiers: [{ value: "a1" }] }, { identifiers: [{ value: "A1" }] }],
    ["registration IDs", { registrationId: { value: "1.23" } }, { registrationId: { value: "12.3" } }],
    ["tax numbers", { taxNumber: "1/23" }, { taxNumber: "12/3" }],
    ["schemes", { identifiers: [{ value: "1:2", scheme: "a" }] }, { identifiers: [{ value: "2", scheme: "a:1" }] }],
  ])("is recognised by similar %s", (_, before, after) => {
    const name = { name: "Seller A" }
    expect(isSameRecipient({ seller: { ...name, ...before } }, { seller: { ...name, ...after } })).toBe(false)
    expect(isSameRecipient({ seller: { ...name, ...before } }, { seller: { ...name, ...before } })).toBe(true)
  })
  it("gets nothing of the seller before", () => {
    const draft = offeredDraft(today, { seller, payment: { method: "transfer", iban: "DE1" }, taxRepresentative: { name: "R" } }, { seller: other })
    expect(draft.seller).toEqual(other)
    expect(draft).not.toHaveProperty("taxRepresentative")
  })
  it("is anyone of whom something is not known yet", () => {
    expect(isSameRecipient({ seller: { name: "Seller A" } }, { seller })).toBe(false)
    expect(isSameRecipient({}, { seller })).toBe(false)
  })
})

describe("removing the payee", () => {
  const payment = { method: "transfer", iban: "DE1", accountName: "Factor", furtherAccounts: [{ iban: "DE2" }, { accountId: "3" }], reference: "RE-1" }
  const { draft, removed } = change({ seller, payee: { name: "Factor" }, payment }, ["payee"], undefined)

  it("leaves what is not about the account", () => expect(draft.payment).toEqual({ method: "transfer", reference: "RE-1" }))
  it("names the accounts it removed", () => expect(accountNumbers(removed!)).toEqual(["DE1", "DE2", "3"]))
  it("also works by removing the last field of the payee", () => {
    const { draft } = change({ payee: { name: "Factor" }, payment }, ["payee", "name"], "")
    expect(draft).toEqual({ payment: { method: "transfer", reference: "RE-1" } })
  })
  it("keeps the details while there still is a payee", () => {
    expect(change({ payee: { name: "Factor", identifier: { value: "1" } }, payment }, ["payee", "identifier"], undefined)).toEqual({ draft: { payee: { name: "Factor" }, payment } })
  })
  it("never puts old details beside new ones", () => {
    for (const [field, value] of [["iban", "DE9"], ["bic", "B"], ["accountName", "Seller A"], ["accountId", "9"]] as const) {
      const typed = change(draft, ["payment", field], value).draft
      expect(canPutBack(typed, removed!)).toBe(false)
      expect(putBack(typed, removed!)).toBe(typed)
      expect(canPutBack(change(typed, ["payment", field], "").draft, removed!)).toBe(true)
    }
    expect(canPutBack(change(draft, ["payment"], { method: "sepa-direct-debit" }).draft, removed!)).toBe(false)
  })
  it("has nothing to put back without details", () => {
    expect(change({ payee: {}, payment: { method: "other", code: "10" } }, ["payee"], undefined)).toEqual({ draft: { payment: { method: "other", code: "10" } } })
  })
  it("keeps the creditor identifier that is named as the seller's", () => {
    const debit = { method: "sepa-direct-debit", creditorId: "C", creditorIdOwner: "seller" }
    expect(change({ payee: {}, payment: debit }, ["payee"], undefined)).toEqual({ draft: { payment: debit } })
    expect(newDraft(today, { payee: {}, payment: debit }).payment).toEqual({ method: "sepa-direct-debit", creditorId: "C" })
  })
  it("tells when a new invoice starts without the details", () => {
    expect(dropsDetails({ payee: {}, payment })).toBe(true)
    expect(dropsDetails({ payment })).toBe(false)
    expect(dropsDetails({ payee: {}, payment: { method: "transfer" } })).toBe(false)
  })
})
