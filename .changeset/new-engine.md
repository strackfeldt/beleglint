---
"beleglint": minor
---

**New engine.** It runs the same official rules, and its results match the KoSIT validator's on all invoices we compare. The XPath engine and libxml2 used so far are now loaded only for the invoices that need them; your own rules still run on that XPath engine. An `encoding` in an `<?xml-stylesheet?>` line is no longer taken for the invoice's encoding. The installed package is 1 MB larger because it contains the rules in a compiled form.
