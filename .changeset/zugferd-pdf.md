---
"beleglint": minor
---

**Create ZUGFeRD and Factur-X PDFs.** `embedInvoice` from the new entry `beleglint/pdf` puts a CII invoice into your PDF and makes it PDF/A-3b. `createInvoicePdf` draws a plain, readable PDF from the invoice in German or English if you have none. A PDF that cannot become PDF/A-3, for example because a font is not embedded, is rejected with the reasons instead of getting the label. An `outputProfile` that cannot be used is an `OutputProfileError`. Works in Node, browsers and Cloudflare Workers.
