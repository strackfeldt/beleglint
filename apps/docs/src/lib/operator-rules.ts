// What operator.ts must contain before the site can go online. scripts/check-operator.ts tests this.

export interface Operator {
  readonly name: string
  readonly representedBy: string | null
  readonly address: { readonly street: string; readonly city: string; readonly country: { readonly en: string; readonly de: string } } | null
  readonly email: string
  readonly phone: string | null
  readonly contactForm: string | null
  readonly register: string | null
  readonly vatId: string | null
}

export const testValues: Operator = {
  name: "TEST BUILD, not a real name",
  representedBy: "TEST BUILD, nobody",
  address: { street: "TEST BUILD, no street", city: "TEST BUILD, no city", country: { en: "TEST BUILD, no country", de: "TEST BUILD, kein Land" } },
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
  const { address, representedBy, phone, contactForm, register, vatId, ...required } = operator
  const always = {
    ...required,
    ...(address === null ? {} : { street: address?.street, city: address?.city, "country.en": address?.country?.en, "country.de": address?.country?.de }),
  }
  const optional = { representedBy, phone, contactForm, register, vatId }
  const missing = [
    ...Object.entries(always).filter(([, value]) => typeof value !== "string" || isPlaceholder(value)),
    ...Object.entries(optional).filter(([, value]) => value !== null && (typeof value !== "string" || isPlaceholder(value))),
  ].map(([field]) => field)
  const isMissing = (field: string) => missing.includes(field)
  return [
    ...missing.map((field) => `${field} is not filled in`),
    ...(!isMissing("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(operator.email) ? ["email is not an e-mail address"] : []),
    ...(address !== null && phone === null && contactForm === null ? ["phone or contactForm is needed besides email, once there is an address"] : []),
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
