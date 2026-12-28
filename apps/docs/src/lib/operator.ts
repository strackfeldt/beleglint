// Who runs this website, for the legal notice and the privacy policy. This repository is public, and so is
// everything entered here.
//
// null leaves a line out. `next build` fails if something else is missing. To build with made-up details, for example
// in a test, set OPERATOR_TEST_VALUES=1: every page then says that it is a test build, and Vercel refuses it.
import { chooseOperator, type Operator } from "./operator-rules.ts"

const details: Operator = {
  /** First and last name, or the company with its legal form. */
  name: "Timo Strackfeldt",
  /** Who represents the company, or null for a person. */
  representedBy: null,
  /**
   * { street, city, country: { en, de } }, where letters can be served; a P.O. box is not enough. With an address,
   * the legal notice refers to § 5 DDG, which also asks for a phone number or a contact form. Needed at the latest
   * before anything commercial is added to the site.
   */
  address: null,
  email: "timo@strackfeldt.com",
  phone: null,
  /** The address of a page with a contact form that is answered quickly, starting with https://, or null. */
  contactForm: null,
  /** Register and number, for example "Amtsgericht Musterstadt, HRB 12345", or null. */
  register: null,
  /** VAT ID (§ 27a UStG) or business ID (§ 139c AO), or null. Never the ordinary tax number. */
  vatId: null,
}

export const { operator, isTestBuild } = chooseOperator(details, process.env)
