---
"beleglint": minor
"@beleglint/rules": minor
---

**All ZUGFeRD and Factur-X profiles.** Invoices in the profiles MINIMUM, BASIC WL, BASIC and EXTENDED are now checked with the official schemas and rules of ZUGFeRD 2.6 / Factur-X 1.10, as XML or inside a PDF. Before, they were rejected with `NoMatchingRuleSet`. beleglint picks the profile from the invoice; to choose it yourself, use `zugferd-minimum`, `zugferd-basic-wl`, `zugferd-basic` or `zugferd-extended`. Results for XRechnung and EN 16931 invoices stay the same.
