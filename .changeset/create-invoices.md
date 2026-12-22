---
"beleglint": minor
---

- **Create invoices.** `createInvoice` from `beleglint/create` writes XRechnung 3.0 as UBL or CII from a plain object, calculates the totals exactly, and checks the result with the official rules. Errors name the input field, for example `lines[0].unit`. `calculateTotals` returns only the totals. Also available as an Effect from `beleglint/effect`.
