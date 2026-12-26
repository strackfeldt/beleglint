import { Effect } from "effect"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import * as Beleglint from "../src/effect.ts"
import { validate } from "../src/index.ts"
import { createInvoicePdf, embedInvoice } from "../src/pdf.ts"
import { readInvoice } from "../src/read.ts"
import { PEPPOL_BILLING } from "../src/unsupported.ts"
import { makePdf } from "./helpers/pdf.ts"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const ubl = fixture("en16931.ubl.xml")
const cii = fixture("xrechnung.cii.xml")
const withId = (id: string) => ubl.replace(/(<cbc:CustomizationID>)[^<]*/, `$1${id}`)
const fail = (result: Promise<unknown>) => result.then(() => expect.unreachable("it did not fail"), (e: unknown) => e as Error & { advice?: { code: string; problem: string } })
const inEffect = (xml: string, options = {}) =>
  Effect.runPromise(Effect.flip(Effect.flatMap(Beleglint.Validator.Service, (v) => v.validate(xml, options))).pipe(Effect.provide(Beleglint.Validator.layer()), Effect.provide(Beleglint.RuleFiles.layer(Beleglint.RuleFiles.fromPackage())))) as Promise<Awaited<ReturnType<typeof fail>>>

describe("the advice in the message of an error", () => {
  const large = { maxTags: 10 }
  const noted = (text: string) => cii.replace(/(<ram:SellerTradeParty>[^]*?<ram:Name>)[^<]*/, `$1${text}`)
  it.each([
    ["raise-max-tags", "the invoice is too large: it has more than 10 tags and attributes.", () => fail(validate(ubl, large))],
    ["raise-max-tags", "the invoice is too large: it has more than 10 tags and attributes.", () => inEffect(ubl, large)],
    ["raise-max-tags", "the invoice is too large (factur-x.xml): it has more than 10 tags and attributes.", async () => fail(readInvoice(await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(cii) }]), large))],
    ["raise-max-tags", "the invoice is too large: it has more than 10 tags and attributes.", () => Effect.runPromise(Effect.flip(Beleglint.readInvoice(ubl, large)))],
    ["raise-max-tags", "The invoice could not be read: the invoice is too large: it has more than 10 tags and attributes.", async () => fail(embedInvoice(await makePdf([]), cii, large))],
    ["peppol-rules", "no rule set matches this document's syntax and specification identifier. This is a Peppol BIS Billing 3 invoice.", () => fail(validate(withId(PEPPOL_BILLING)))],
    ["peppol-rules", "no rule set matches this document's syntax and specification identifier. This is a Peppol BIS Billing 3 invoice.", () => inEffect(withId(PEPPOL_BILLING))],
    ["other-fonts", "The invoice has characters that the PDF cannot show: 中 (U+4E2D).", () => fail(createInvoicePdf(noted("中"), { language: "de" }))],
    ["own-pdf", "A text of the invoice has more than 5,000,000 characters.", () => fail(createInvoicePdf(noted("x".repeat(5_000_001)), { language: "de" }))],
  ])("%s: %s", async (code, problem, error) => {
    const { message, advice } = await error()
    expect(advice).toEqual({ code, problem })
    // The message itself has more: what to do.
    expect(message.startsWith(`${problem} `)).toBe(true)
  })

  it("is also in the JSON of the error, and only there if the message has any", async () => {
    expect(JSON.parse(JSON.stringify(await fail(validate(ubl, large))))).toMatchObject({ _tag: "beleglint/InputError", advice: { code: "raise-max-tags" } })
    for (const e of [await fail(validate("<a")), await fail(validate(withId("urn:example"))), await fail(readInvoice("<a/>")), await fail(embedInvoice(new Uint8Array(9), cii)), await inEffect("<a")]) expect(e).not.toHaveProperty("advice")
  })
})
