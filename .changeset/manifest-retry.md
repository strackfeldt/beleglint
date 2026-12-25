---
"beleglint": patch
---

**Recovers after a failed download of the rules.** If the list of rule sets (`manifest.json`) could not be loaded once, for example because the network was down, a validator rejected every later invoice until it was created again. It now tries again with the next invoice.
