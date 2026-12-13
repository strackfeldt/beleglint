---
"beleglint": patch
---

CII-SR-282 now checks `BuyerTaxRepresentativeTradeParty`, like KoSIT's XSLT build, instead of the published EN 16931 Schematron's `SellerTaxRepresentativeTradeParty/ID`. Upstream rule files stay unmodified; corrections are listed in `src/schematron/errata.ts`.
