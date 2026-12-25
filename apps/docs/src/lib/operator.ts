// Who runs this website, for the legal notice and the privacy policy. German law (§ 5 DDG, Art. 13 GDPR)
// requires these details. This repository is public, and so is everything entered here.
//
// Replace every "TODO". Where the text says "or null", null leaves the line out.
// `next build` fails while something is missing. To build without the real details, for example in a test, set
// OPERATOR_TEST_VALUES=1: every page then says that it is a test build, and Vercel refuses it.
import { chooseOperator, type Operator } from "./operator-rules.ts"

const details: Operator = {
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

export const { operator, isTestBuild } = chooseOperator(details, process.env)
