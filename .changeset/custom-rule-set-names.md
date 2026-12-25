---
"beleglint": patch
---

**A custom rule set cannot replace an official one any more.** If a custom rule set had the same id and version as an official one, a validator could check other invoices with the custom rules as well, or your invoices with the official ones, depending on which came first. Both now stay apart: your rule set applies to the invoices it matches and when you ask for its id, the official one to all others.
