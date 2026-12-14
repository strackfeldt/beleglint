// Corrections to upstream Schematron asserts, applied at compile time. beleglint's goal is
// KoSIT's result, and KoSIT runs its own XSLT builds of the rules; where those differ from the
// published .sch, the XSLT wins. Each entry names the exact upstream test it replaces: if
// upstream changes that test, compiling fails, so the entry gets reviewed instead of silently
// patching a different expression.

import { SchematronCompileError } from "./errors.ts"

export interface Erratum {
  /** Matches the main Schematron file path of a rule-set step. */
  readonly file: RegExp
  readonly id: string
  /** The upstream test, verbatim. */
  readonly upstream: string
  /** The test to evaluate instead. */
  readonly test: string
  readonly reason: string
}

const cii = /\/EN16931-CII-validation(-preprocessed)?\.sch$/

// KoSIT filters on VAT category before casting the indicator (#5). Separate predicates
// keep unrelated charges out of the cast while preserving errors on matching charges.
export const orderChargePredicates = (path: string, id: string, test: string): string => {
  if ((id !== "BR-Z-08" && id !== "BR-O-08") || !cii.test(path)) return test
  const category = `ram:CategoryTradeTax/ram:CategoryCode='${id[3]}'`
  for (const value of ["true()", "false()"]) {
    const indicator = `(ram:ChargeIndicator/udt:Indicator cast as xs:boolean)=${value}`
    const predicate = `[${indicator} and ${category}]`
    const expected = id === "BR-Z-08" ? 2 : 1
    if (test.split(predicate).length - 1 !== expected)
      throw new SchematronCompileError(`unexpected charge predicate in ${id}: expected ${expected} occurrences of ${predicate}`)
    test = test.replaceAll(predicate, `[${category}][${indicator}]`)
  }
  return test
}

export const ERRATA: ReadonlyArray<Erratum> = [
  {
    file: cii,
    id: "CII-SR-282",
    upstream: "not(ram:SellerTaxRepresentativeTradeParty/ram:ID)",
    test: "not(ram:BuyerTaxRepresentativeTradeParty)",
    reason:
      "EN 16931 CII 1.3.16/1.3.17 test SellerTaxRepresentativeTradeParty/ID, but the message and KoSIT's XSLT " +
      "(EN16931-CII-validation.xsl) check BuyerTaxRepresentativeTradeParty.",
  },
]
