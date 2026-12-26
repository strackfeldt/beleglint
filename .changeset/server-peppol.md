---
"@beleglint/server": minor
---

**Check Peppol invoices with the server.** Get the rules of OpenPeppol once with `npx beleglint --peppol peppol-rules --download`, mount the directory and name it in `BELEGLINT_PEPPOL_RULES`. `/v1/validate` then also checks Peppol BIS Billing 3 invoices in UBL. The server never downloads rules itself, and does not start if it cannot use those it was given. Errors no longer name options of the npm package, but what helps with the server.
