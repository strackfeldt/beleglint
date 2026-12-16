# beleglint

## 0.2.1

### Patch Changes

- 15b6502: Match KoSIT when a CII header charge or allowance in another VAT category lacks a charge indicator. BR-Z-08 and BR-O-08 now complete without a spurious processing error.
- 746ad8e: Add a quick start, sample validation output, browser setup and search keywords to the npm package.

## 0.2.0

### Minor Changes

- e4052f7: Parse invoices and Schematron files with Effect's XML decoder. This removes `slimdom` from runtime dependencies. The XPath and XSD engines are unchanged.
  
  The low-level `parseInput` and `parseInputAsync` helpers now return a lightweight document for read-only navigation. Code that uses `slimdom` mutation or serialization methods must parse the original XML separately. XML with a `DOCTYPE` or more than 1,024 levels of nesting is rejected.

### Patch Changes

- ad12a6e: CII-SR-282 now checks `BuyerTaxRepresentativeTradeParty`, like KoSIT's XSLT build, instead of the published EN 16931 Schematron's `SellerTaxRepresentativeTradeParty/ID`. Upstream rule files stay unmodified; corrections are listed in `src/schematron/errata.ts`.

## 0.1.0

### Minor Changes

- 42026d8: First release: EN 16931 / XRechnung validation (CII, UBL, ZUGFeRD / Factur-X PDF) without Java.

### Patch Changes

- Updated dependencies [42026d8]
  - @beleglint/rules@0.1.0
