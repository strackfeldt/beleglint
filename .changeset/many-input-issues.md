---
"beleglint": patch
---

**An invoice with very many mistakes no longer uses up the memory.** `createInvoice` lists the first 10,000 problems, and `omittedIssues` on `InvoiceInputError` says how many more there are.
