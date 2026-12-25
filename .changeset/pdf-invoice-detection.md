---
"beleglint": patch
---

**The right invoice in a ZUGFeRD PDF is found.** beleglint now recognises an invoice by its root element, whatever its namespace prefix, encoding, or the length of the comments before it. Some valid PDFs, among them official ZUGFeRD samples, were rejected before, or another attachment was checked instead. If `factur-x.xml`, `xrechnung.xml` or `ZUGFeRD-invoice.xml` is in the PDF but is not an invoice, beleglint now says so with an `InputError` and does not check another file in its place. The same goes for a PDF with two different files of that name, and for one with several different invoices of which none has such a name. Files that the PDF contains but does not list as attachments are only used if it lists none.
