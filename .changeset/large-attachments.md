---
"beleglint": patch
---

**Invoices with large attachments are validated.** An attachment of more than about 7 MB could end in the error "XML limit exceeded", although the invoice was fine. Now the XML may have 250 MB, or 100 MB in a PDF, and a larger invoice is an `InputError` that names the limit. Messages about a wrong attachment no longer repeat all of it.
