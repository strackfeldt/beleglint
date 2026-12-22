# beleglint

## 0.3.0

### Minor Changes

- 2e73cc0: - **Create invoices.** `createInvoice` from `beleglint/create` writes XRechnung 3.0 as UBL or CII from a plain object, calculates the totals exactly, and checks the result with the official rules. Errors name the input field, for example `lines[0].unit`. `calculateTotals` returns only the totals. Also available as an Effect from `beleglint/effect`.
- 7929651: - **Much smaller install.** The main entry no longer installs `effect`; the few parts it uses are bundled. `effect` is now an optional peer dependency (4.2.1 or later). If you import `beleglint/effect`, install `effect` yourself.
  - **Cloudflare Workers.** The package has a build for Workers, chosen automatically. Earlier versions failed to load there. See `examples/cloudflare-worker`.
  - **Web Workers built with Next.js (Turbopack)** no longer fail with "window is not defined".
  - `rulesFromUrl` takes a `fetch` option, for example for a static-assets binding.
  - **Changed:** `rulesFromUrl` and `rulesFromMemory` from the main entry return a `RuleSource`, a plain object with two functions that return promises, instead of an Effect service. Passing the result to `createValidator` works as before. For the Effect API use `RuleFiles` from `beleglint/effect`, which gained `fromSource` and `fromPackage`.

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
