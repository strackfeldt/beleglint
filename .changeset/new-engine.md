---
"beleglint": minor
---

**New engine.** It runs the same official rules and gives the same reports. The XPath engine and libxml2 used so far are now loaded only for the invoices that need them; your own rules still run on that XPath engine. The installed package is 1 MB larger because it contains the rules in a compiled form.
