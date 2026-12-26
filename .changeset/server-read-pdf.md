---
"@beleglint/server": minor
---

**Read invoices and create ZUGFeRD PDFs over HTTP.** The server can now do what the package can:

- `/v1/read` returns the content of a UBL, CII or ZUGFeRD invoice as JSON, with a list of everything that has no field.
- `/v1/create` also creates plain EN 16931 invoices, which need fewer fields than an XRechnung (`"profile": "en16931"`), and a ZUGFeRD PDF in German or English together with the invoice (`"zugferd": { "language": "de" }`).
- `/v1/create-pdf` turns a CII invoice of any program into a readable ZUGFeRD PDF.
- `/v1/embed` puts a CII invoice into your own PDF and makes it PDF/A-3, or says why that is not possible.

The description at `/openapi.json` has all of it, with examples for every request, answer and error.
