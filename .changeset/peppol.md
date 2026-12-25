---
"beleglint": minor
---

**Peppol BIS Billing 3.** Check Peppol invoices and credit notes in UBL with the rules of OpenPeppol, versions 3.0.22 and 3.1.0. OpenPeppol does not allow others to redistribute them, so you get them once with `npx beleglint --peppol peppol-rules --download` and then check with `npx beleglint --peppol peppol-rules invoice.xml`. In code, pass `loadPeppolRules()` or `peppolRules(files)` from `beleglint/peppol` to `createValidator`. Nothing is downloaded unless you ask for it, and results for other invoices stay the same.
