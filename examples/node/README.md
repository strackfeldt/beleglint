# beleglint in Node.js

Two scripts, without a build step. They need Node 22.18 or later, and [beleglint built once](../README.md).

```sh
node src/create.ts            # writes invoices/RE-2026-0042.pdf, a ZUGFeRD PDF
node src/check.ts invoices    # checks and reads every XML and PDF file in a folder
```

```text
RE-2026-0042.pdf: valid
  RE-2026-0042 from Muster GmbH, 1356.60 EUR, due 2027-01-05
```

- [`src/create.ts`](src/create.ts) creates the invoice from a plain object, checks it with the official rules and draws the PDF.
- [`src/check.ts`](src/check.ts) tells invalid invoices from files that are not invoices, and takes the fields for your bookkeeping out of them.

To check uploads in a server, see the [guide for Node.js](https://beleglint.com/docs/node).
