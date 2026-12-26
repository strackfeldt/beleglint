---
"beleglint": minor
---

**Create Peppol invoices.** `createInvoice` has a new profile, `"peppol"`, which writes Peppol BIS Billing 3 invoices and credit notes in UBL. The result is checked with OpenPeppol's rules, including the national ones, before you get it. These rules are not part of beleglint, so you pass a validator that has them; without them, nothing is returned as checked. On the command line, use `beleglint create` or `beleglint convert` with `--profile peppol --peppol <file or dir>`.
