# @beleglint/rules

## 0.2.1

### Patch Changes

- 39b922c: **XRechnung 3.0 counts from 1 February 2024.** That is when it came into force; its variant for the Clean Vehicles Directive (CVD) counts from 1 January 2026. The rules had the date on which KoSIT last published them, so the report called invoices from before September 2026 older than the rules. The same rules are used as before.

## 0.2.0

### Minor Changes

- af89830: **All ZUGFeRD and Factur-X profiles.** Invoices in the profiles MINIMUM, BASIC WL, BASIC and EXTENDED are now checked with the official schemas and rules of ZUGFeRD 2.6 / Factur-X 1.10, as XML or inside a PDF. Before, they were rejected with `NoMatchingRuleSet`. beleglint picks the profile from the invoice; to choose it yourself, use `zugferd-minimum`, `zugferd-basic-wl`, `zugferd-basic` or `zugferd-extended`. Results for XRechnung and EN 16931 invoices stay the same.
  
  - An invoice whose specification identifier is divided by a comment or processing instruction is no longer checked with the rules for only a part of it. Before, `urn:cen.eu:en16931:2017<!-- -->#something` counted as EN 16931.
  - If the identifier has spaces around it, the error now says so.
  - If you serve the rule files yourself, for a browser or a Worker, deploy `beleglint` and `@beleglint/rules` of the same release. beleglint 0.5.0 can read the new rules, but does not see the new profiles.
  - TypeScript: `RuleSet["origin"]` has the new kind `"publisher"`. In `manifest.json` itself, these rule sets are in the new list `publisherRuleSets`; `validator.manifest()` returns all of them in `ruleSets`.

## 0.1.0

### Minor Changes

- 42026d8: First release: EN 16931 / XRechnung validation (CII, UBL, ZUGFeRD / Factur-X PDF) without Java.
