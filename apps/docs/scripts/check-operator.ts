// The site must not go online with a legal notice that is incomplete or shows test values.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { chooseOperator, problemsOf, testValues, type Operator } from "../src/lib/operator-rules.ts"
import { pageAddress, shortenReferrer } from "../src/lib/page-address.ts"

// Made up. These tests never look at the real details in lib/operator.ts, so filling them in changes nothing here.
const unfinished: Operator = {
  name: "TODO: name",
  representedBy: "TODO: representative, or null",
  address: { street: "TODO: street and number", city: "TODO: postcode and city", country: { en: "TODO: country", de: "TODO: Land" } },
  email: "TODO: e-mail address",
  phone: "TODO: phone number, or null",
  contactForm: "TODO: address of a contact form, or null",
  register: "TODO: register entry, or null",
  vatId: "TODO: VAT ID, or null",
}
const address = { street: "Musterstraße 1", city: "12345 Musterstadt", country: { en: "Germany", de: "Deutschland" } }
const complete: Operator = {
  name: "Erika Mustermann",
  representedBy: null,
  address,
  email: "kontakt@musterstadt-rechnungen.de",
  phone: "+49 123 456789",
  contactForm: null,
  register: null,
  vatId: null,
}
const production = { NODE_ENV: "production" }
const test = { ...production, OPERATOR_TEST_VALUES: "1" }

assert.deepEqual(chooseOperator(complete, production), { operator: complete, isTestBuild: false })
assert.deepEqual(chooseOperator(complete, { ...production, VERCEL: "1", VERCEL_ENV: "production" }), { operator: complete, isTestBuild: false })
assert.deepEqual(chooseOperator({ ...complete, phone: null, contactForm: "https://musterstadt-rechnungen.de/kontakt" }, production).isTestBuild, false)
// Without an address, name and e-mail address are enough.
assert.deepEqual(problemsOf({ ...complete, address: null, phone: null }), [])

const incomplete: Record<string, Partial<Record<keyof Operator, unknown>>> = {
  "nothing filled in": unfinished,
  "one TODO": { name: "TODO: name" },
  "TODO in German only": { address: { ...address, country: { en: "Germany", de: "TODO: Land" } } },
  "TODO in English only": { address: { ...address, country: { en: "TODO: country", de: "Deutschland" } } },
  "TODO in an optional field": { vatId: "TODO: VAT ID, or null" },
  "empty optional field": { register: "" },
  "test values": testValues,
  "one test value": { address: { ...address, street: testValues.address!.street } },
  "an example address": { email: "info@example.com" },
  "not an e-mail address": { email: "kontakt" },
  "no second way to get in touch": { phone: null, contactForm: null },
  "not a phone number": { phone: "on request" },
  "not the address of a form": { phone: null, contactForm: "/contact" },
  ...Object.fromEntries((["name", "email"] as const).flatMap((field) => ["", " ", null, undefined].map((value) => [`${field} is ${JSON.stringify(value)}`, { [field]: value }]))),
  ...Object.fromEntries((["street", "city"] as const).flatMap((field) => ["", " ", null, undefined].map((value) => [`${field} is ${JSON.stringify(value)}`, { address: { ...address, [field]: value } }]))),
  "address is undefined": { address: undefined },
  "country is empty in German": { address: { ...address, country: { en: "Germany", de: "" } } },
  "country is empty in English": { address: { ...address, country: { en: " ", de: "Deutschland" } } },
}
for (const [name, change] of Object.entries(incomplete)) {
  const operator = { ...complete, ...change } as Operator
  for (const env of [production, { ...production, VERCEL: "1" }, { ...production, VERCEL: "1", VERCEL_ENV: "production" }, { ...production, OPERATOR_TEST_VALUES: "0" }])
    assert.throws(() => chooseOperator(operator, env), /not complete/, name)
}
// Every test value is recognised, so none can be copied into the real details.
for (const [field, value] of Object.entries(testValues)) assert.ok(problemsOf({ ...complete, [field]: value }).length > 0, field)

// Test values: only away from Vercel, and marked. They never mix with real details.
assert.deepEqual(chooseOperator(complete, test), { operator: testValues, isTestBuild: true })
for (const env of [{ VERCEL: "1" }, { VERCEL_ENV: "production" }, { VERCEL_ENV: "preview" }, { VERCEL: "1", VERCEL_ENV: "production" }])
  for (const operator of [unfinished, complete]) assert.throws(() => chooseOperator(operator, { ...test, ...env }), /must not be set on Vercel/)

// The command that Vercel runs switches test values off by itself: a project can hide the variables above.
const { buildCommand } = JSON.parse(readFileSync(join(import.meta.dirname, "../vercel.json"), "utf8")) as { buildCommand: string }
assert.match(buildCommand, /^OPERATOR_TEST_VALUES= pnpm /)
assert.throws(() => chooseOperator(unfinished, { ...production, OPERATOR_TEST_VALUES: "" }), /not complete/)

// `next dev` works before the details are there.
assert.equal(chooseOperator(unfinished, { NODE_ENV: "development" }).operator, unfinished)

assert.equal(pageAddress("https://site.test/de/docs?q=a&b=c#d"), "https://site.test/de/docs")
assert.equal(pageAddress("https://site.test/#checker"), "https://site.test/")
assert.equal(pageAddress("https://site.test/docs"), "https://site.test/docs")
const page = { referrer: "https://other.test/search?q=secret#a" }
shortenReferrer(page)
assert.equal(page.referrer, "https://other.test/search")
console.log("Legal notice: ok")
