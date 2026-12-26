---
"beleglint": patch
---

**Issue dates that do not exist no longer choose the rules.** With an issue date like 29 February 2027, the rules of today are used, as if the date were missing, and `document.issueDate` is left out. `ruleSet.reason` now also says which date counted if you ask for a rule set without a version.
