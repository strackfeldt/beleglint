// Corrections to upstream Schematron asserts, applied at compile time. beleglint's goal is
// KoSIT's result, and KoSIT runs its own XSLT builds of the rules; where those differ from the
// published .sch, the XSLT wins. Each entry names the exact upstream test it replaces: if
// upstream changes that test, compiling fails, so the entry gets reviewed instead of silently
// patching a different expression.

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

export const ERRATA: ReadonlyArray<Erratum> = [
  {
    file: /\/EN16931-CII-validation(-preprocessed)?\.sch$/,
    id: "CII-SR-282",
    upstream: "not(ram:SellerTaxRepresentativeTradeParty/ram:ID)",
    test: "not(ram:BuyerTaxRepresentativeTradeParty)",
    reason:
      "EN 16931 CII 1.3.16/1.3.17 test SellerTaxRepresentativeTradeParty/ID, but the message and KoSIT's XSLT " +
      "(EN16931-CII-validation.xsl) check BuyerTaxRepresentativeTradeParty.",
  },
]
