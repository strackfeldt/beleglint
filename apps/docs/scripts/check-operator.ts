// The site must not go online with a legal notice that is incomplete or shows test values.
import assert from "node:assert/strict"
import { chooseOperator, details, problemsOf, testValues, type Operator } from "../src/lib/operator.ts"
import { pageAddress } from "../src/lib/page-address.ts"

// Made up. Only these tests use it.
const complete: Operator = {
  name: "Erika Mustermann",
  representedBy: null,
  street: "Musterstraße 1",
  city: "12345 Musterstadt",
  country: { en: "Germany", de: "Deutschland" },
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

const incomplete: Record<string, Partial<Record<keyof Operator, unknown>>> = {
  "nothing filled in": details,
  "one TODO": { name: "TODO: name" },
  "TODO in German only": { country: { en: "Germany", de: "TODO: Land" } },
  "TODO in English only": { country: { en: "TODO: country", de: "Deutschland" } },
  "TODO in an optional field": { vatId: "TODO: VAT ID, or null" },
  "empty optional field": { register: "" },
  "test values": testValues,
  "one test value": { street: testValues.street },
  "an example address": { email: "info@example.com" },
  "not an e-mail address": { email: "kontakt" },
  "no second way to get in touch": { phone: null, contactForm: null },
  "not a phone number": { phone: "on request" },
  "not the address of a form": { phone: null, contactForm: "/contact" },
  ...Object.fromEntries((["name", "street", "city", "email"] as const).flatMap((field) => ["", " ", null, undefined].map((value) => [`${field} is ${JSON.stringify(value)}`, { [field]: value }]))),
  "country is empty in German": { country: { en: "Germany", de: "" } },
  "country is empty in English": { country: { en: " ", de: "Deutschland" } },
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
  for (const operator of [details, complete]) assert.throws(() => chooseOperator(operator, { ...test, ...env }), /must not be set on Vercel/)

// `next dev` works before the details are there.
assert.equal(chooseOperator(details, { NODE_ENV: "development" }).operator, details)

assert.equal(pageAddress("https://site.test/de/docs?q=a&b=c#d"), "https://site.test/de/docs")
assert.equal(pageAddress("https://site.test/#checker"), "https://site.test/")
assert.equal(pageAddress("https://site.test/docs"), "https://site.test/docs")
console.log("Legal notice: ok")
