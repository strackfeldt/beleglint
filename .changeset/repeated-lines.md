---
"beleglint": patch
---

**Small files can no longer keep the validator busy for long.** A 4 KB PDF whose payment terms had 20,000 lines about a cash discount (`#SKONTO#…`) took 22 seconds, and larger ones hours. It now takes a fraction of a second. The same goes for invoices with many thousands of attachments, document references or payment means. Results do not change. Update if you check invoices from others.
