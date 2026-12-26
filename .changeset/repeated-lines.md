---
"beleglint": patch
---

**Invoices with very many discount lines, attachments, document references or payment means are validated much faster.** A 4 KB PDF whose payment terms had 20,000 lines about a cash discount (`#SKONTO#…`) took 22 seconds, and now takes a fraction of a second. An invoice with 20,000 attachments took 18 seconds, and now takes less than one. Results do not change.
