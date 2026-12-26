---
"beleglint": minor
---

**ZUGFeRD PDFs on the command line.** `beleglint create --syntax pdf` makes a ZUGFeRD / Factur-X PDF from JSON, and `beleglint convert --to pdf` makes one from an existing invoice. With `--language de` or `en`, the pages are drawn. With `--pages invoice.pdf`, the invoice is put into a PDF you already have. A CII invoice goes into the PDF unchanged, and the files the PDF is made from are never replaced. An option used with the wrong command now says where it belongs.
