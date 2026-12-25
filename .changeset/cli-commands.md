---
"beleglint": minor
---

**Read, create and convert on the command line.** `beleglint read <file>` prints an invoice as JSON, `beleglint create --syntax ubl <input.json>` writes one from JSON, and `beleglint convert --to cii <file>` turns UBL into CII or back. A conversion lists everything that would be lost and then writes nothing, unless you allow it. Existing files are only replaced with `--force`. `beleglint <file>` checks invoices as before; a file or directory named `read`, `create` or `convert` is now checked as `./read`.
