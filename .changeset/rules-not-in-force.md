---
"beleglint": minor
"@beleglint/desktop": minor
"@beleglint/server": minor
---

**See when there are no rules for the date.** If beleglint has no version of the rules for the date of an invoice, it uses the latest one that had started by then, or else the earliest. The new field `ruleSet.notInForce` of the report now says so, with the date and when the rules used apply. The command line and the desktop app show it, and the answers of the server have the field. This is normal for older invoices and changes neither `valid` nor the exit code.
