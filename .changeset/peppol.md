---
"beleglint": minor
---

**Peppol BIS Billing 3.** Check Peppol invoices and credit notes in UBL with the rules of OpenPeppol, versions 3.0.22 and 3.1.0; the invoice date decides. The rules are not part of beleglint: get them from OpenPeppol once with `npx beleglint --peppol peppol-rules --download` and then check with `npx beleglint --peppol peppol-rules invoice.xml`. In code, use `createValidator({ customRuleSets: await loadPeppolRules() })` with `loadPeppolRules` from `beleglint/peppol`, `await readPeppolRules("peppol-rules")` with the directory you saved them in (Node only), or `await peppolRules(files)` with the content of the files. Nothing is downloaded unless you ask for it, and results for other invoices stay the same. Not covered: Peppol in CII, self-billing and PINT.
