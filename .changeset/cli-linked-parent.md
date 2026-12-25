---
"beleglint": patch
---

**The command checks the right directory after a symbolic link.** `beleglint link/../invoices` now searches the directory that the system means by this path. If `link` led elsewhere, it could check the files of another directory instead.
