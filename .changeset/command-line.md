---
"beleglint": minor
---

**Command line.** `npx beleglint invoice.xml` checks XML and PDF files, directories and standard input. It prints each finding, with a link to the rule if it is a business rule, or the full reports with `--json`. The exit code is 0 if all invoices are valid, 1 if one is invalid or not fully checked, and 2 if a file could not be checked at all.
