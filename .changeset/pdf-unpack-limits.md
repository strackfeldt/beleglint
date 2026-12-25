---
"beleglint": patch
---

**A small PDF can no longer use up the memory.** Security fix: PDFs were unpacked without a limit, so a manipulated file of a few kilobytes could take up gigabytes and stop the process. Update if you check PDFs from others. beleglint now stops while unpacking and rejects the file with an `InputError` that names the limit: 100 MB for one embedded file, 200 MB for the whole PDF, and 4 million tags and attributes in its invoice.
