---
"beleglint": patch
---

**Safer PDF processing.** beleglint now limits how much data it unpacks and how much work it does while reading ZUGFeRD and Factur-X PDFs. Validation rejects files beyond these limits with an `InputError` that says why. Update if you check PDFs from others. An invoice that is cut off inside its PDF is now reported as such.
