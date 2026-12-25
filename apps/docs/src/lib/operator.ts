// Who runs this website, for the legal notice and the privacy policy. German law (§ 5 DDG, Art. 13 GDPR)
// requires these details. This repository is public, and so is everything entered here.
//
// Replace every "TODO". Where the text says "or null", null leaves the line out.
// `next build` fails while a TODO is left. To build without the real details, for example in a test, set
// OPERATOR_TEST_VALUES=1; that is refused on Vercel.

const details = {
  /** First and last name, or the company with its legal form. */
  name: "TODO: name",
  /** Who represents the company, or null for a person. */
  representedBy: "TODO: representative, or null" as string | null,
  /** An address where letters can be served; a P.O. box is not enough. */
  street: "TODO: street and number",
  city: "TODO: postcode and city",
  country: { en: "TODO: country", de: "TODO: Land" },
  email: "TODO: e-mail address",
  /** The law asks for a second fast way to get in touch, usually a phone number. */
  phone: "TODO: phone number, or null" as string | null,
  /** Register and number, for example "Amtsgericht Musterstadt, HRB 12345", or null. */
  register: "TODO: register entry, or null" as string | null,
  /** VAT ID (§ 27a UStG) or business ID (§ 139c AO), or null. Never the ordinary tax number. */
  vatId: "TODO: VAT ID, or null" as string | null,
}

const isOpen = (value: unknown): boolean => (typeof value === "string" ? value.includes("TODO") : typeof value === "object" && value !== null && Object.values(value).some(isOpen))
const open = Object.entries(details).flatMap(([key, value]) => (isOpen(value) ? [key] : []))

const testing = process.env.OPERATOR_TEST_VALUES === "1"
if (testing && process.env.VERCEL) throw new Error("OPERATOR_TEST_VALUES must not be set on Vercel: the site would show test values in its legal notice.")
if (open.length > 0 && process.env.NODE_ENV === "production" && !testing)
  throw new Error(`The legal notice is not complete. Fill in ${open.join(", ")} in apps/docs/src/lib/operator.ts.`)

const test: typeof details = {
  name: "Test Name",
  representedBy: "Test Representative",
  street: "Test Street 1",
  city: "00000 Test City",
  country: { en: "Test Country", de: "Testland" },
  email: "test@example.org",
  phone: "+49 000 000000",
  register: "Test Register 0",
  vatId: "DE000000000",
}

export const operator = testing ? test : details
