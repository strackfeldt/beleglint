// Who runs this website, for the legal notice and the privacy policy. German law (§ 5 DDG, Art. 13 GDPR)
// requires these details. This repository is public, and so is everything entered here.
//
// Replace every "TODO". Where the text says "or null", null leaves the line out.
// `next build` fails while something is missing. To build without the real details, for example in a test, set
// OPERATOR_TEST_VALUES=1: every page then says that it is a test build, and Vercel refuses it.

export interface Operator {
  readonly name: string
  readonly representedBy: string | null
  readonly street: string
  readonly city: string
  readonly country: { readonly en: string; readonly de: string }
  readonly email: string
  readonly phone: string | null
  readonly contactForm: string | null
  readonly register: string | null
  readonly vatId: string | null
}

export const details: Operator = {
  /** First and last name, or the company with its legal form. */
  name: "TODO: name",
  /** Who represents the company, or null for a person. */
  representedBy: "TODO: representative, or null",
  /** An address where letters can be served; a P.O. box is not enough. */
  street: "TODO: street and number",
  city: "TODO: postcode and city",
  country: { en: "TODO: country", de: "TODO: Land" },
  email: "TODO: e-mail address",
  // Besides e-mail, the law asks for a second way to get a quick answer (§ 5(1) no. 2 DDG; European Court of
  // Justice, C-298/07). At least one of these two is needed.
  phone: "TODO: phone number, or null",
  /** The address of a page with a contact form that is answered quickly, starting with https://, or null. */
  contactForm: "TODO: address of a contact form, or null",
  /** Register and number, for example "Amtsgericht Musterstadt, HRB 12345", or null. */
  register: "TODO: register entry, or null",
  /** VAT ID (§ 27a UStG) or business ID (§ 139c AO), or null. Never the ordinary tax number. */
  vatId: "TODO: VAT ID, or null",
}

export const testValues: Operator = {
  name: "TEST BUILD, not a real name",
  representedBy: "TEST BUILD, nobody",
  street: "TEST BUILD, no street",
  city: "TEST BUILD, no city",
  country: { en: "TEST BUILD, no country", de: "TEST BUILD, kein Land" },
  email: "test-build@example.org",
  phone: "TEST BUILD, no phone number",
  contactForm: "https://example.org/test-build",
  register: "TEST BUILD, no register entry",
  vatId: "TEST BUILD, no VAT ID",
}

/** Not filled in, or only an example. The domains are reserved for that purpose (RFC 2606). */
const isPlaceholder = (value: string) => value.trim() === "" || /\bTODO\b|test.build|\bexample\.(org|com|net)\b|\.(example|invalid|test)\b/i.test(value)

/** What is still wrong with the details; nothing if they can be published. */
export const problemsOf = (operator: Operator): ReadonlyArray<string> => {
  const { country, representedBy, phone, contactForm, register, vatId, ...required } = operator
  const always = { ...required, "country.en": country.en, "country.de": country.de }
  const optional = { representedBy, phone, contactForm, register, vatId }
  const missing = [
    ...Object.entries(always).filter(([, value]) => typeof value !== "string" || isPlaceholder(value)),
    ...Object.entries(optional).filter(([, value]) => value !== null && (typeof value !== "string" || isPlaceholder(value))),
  ].map(([field]) => field)
  const isMissing = (field: string) => missing.includes(field)
  return [
    ...missing.map((field) => `${field} is not filled in`),
    ...(!isMissing("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(operator.email) ? ["email is not an e-mail address"] : []),
    ...(phone === null && contactForm === null ? ["phone or contactForm is needed besides email"] : []),
    ...(phone !== null && !isMissing("phone") && phone.replace(/\D/g, "").length < 5 ? ["phone is not a phone number"] : []),
    ...(contactForm !== null && !isMissing("contactForm") && !/^https:\/\/[^\s/]+\.[^\s/]+/.test(contactForm) ? ["contactForm does not start with https://"] : []),
  ]
}

type Env = Readonly<Record<string, string | undefined>>

/** The details to show. Throws if this build must not be made. */
export const chooseOperator = (real: Operator, env: Env): { readonly operator: Operator; readonly isTestBuild: boolean } => {
  if (env.OPERATOR_TEST_VALUES === "1") {
    if (env.VERCEL || env.VERCEL_ENV) throw new Error("OPERATOR_TEST_VALUES must not be set on Vercel: the site would show test values in its legal notice.")
    return { operator: testValues, isTestBuild: true }
  }
  const problems = env.NODE_ENV === "production" ? problemsOf(real) : []
  if (problems.length > 0) throw new Error(`The legal notice is not complete. Correct apps/docs/src/lib/operator.ts: ${problems.join("; ")}.`)
  return { operator: real, isTestBuild: false }
}

export const { operator, isTestBuild } = chooseOperator(details, process.env)
