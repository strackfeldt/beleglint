---
"beleglint": patch
---

**Limits for PDFs.** From a ZUGFeRD or Factur-X PDF, beleglint now unpacks at most 100 MB for one file and 200 MB in all, and it limits attached files, objects and the work of reading them. A PDF beyond a limit is an `InputError` that says which one. Update if you check PDFs from others. These limits are for the PDF itself: the invoice in it can still take many seconds and more than 1 GB of memory to check. An invoice that is cut off inside its PDF is now reported as such.
