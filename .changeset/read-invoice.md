---
"beleglint": minor
---

**Read invoices.** `readInvoice` from `beleglint/read` turns a UBL or CII invoice or a ZUGFeRD/Factur-X PDF into a plain object with the fields of `createInvoice`, plus the totals and VAT breakdown as the document states them. It also reads invoices that are invalid or incomplete, and lists everything that has no place in the object. What the document does not say clearly is not guessed. After a conversion with `createInvoice`, `compareInvoices` shows whether both documents state the same invoice. It loads no rules and works in Node, browsers and Cloudflare Workers.
