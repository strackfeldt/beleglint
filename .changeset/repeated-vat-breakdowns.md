---
"beleglint": patch
---

**Many VAT breakdowns no longer make an invoice slow, whatever their category.** 0.7.0 did this for the standard rate. In UBL, a file with thousands of breakdowns that are exempt, zero-rated or reverse charge still took minutes, and so did thousands of tax categories in one line or of allowances. Such files are wrong, but someone could send them to block a server. Now the time grows with the size of the file. The results are the same.
