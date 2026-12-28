<img src="assets/icon.svg" width="64" height="64" alt="">

# beleglint

**English** · [Deutsch](README.de.md)

Check, read and create e-invoices: in your browser, on your computer or in your own software. For XRechnung, ZUGFeRD,
Factur-X and other EN 16931 invoices.

The TypeScript library validates and reads them, and creates XRechnung invoices that pass the official KoSIT validator,
also as ZUGFeRD PDFs, and Peppol invoices. beleglint gives the same result as the official KoSIT validator on all of the more than 5,000 test invoices for EN 16931 and XRechnung.
Runs in Node, browsers and Cloudflare Workers. No Java. MIT.

**[Try it in your browser](https://beleglint.com)** · [Documentation](https://beleglint.com/docs) ·
[npm package](packages/core#readme) · [How it compares](packages/core/README.md#how-it-compares) · [Examples](examples)

Check a file from the command line with `npx beleglint invoice.xml` ([options](https://beleglint.com/docs/cli)), or use it in code:

```sh
npm install beleglint
```

```ts
import { validate } from "beleglint"

const report = await validate(xmlOrPdfBytes)
report.valid        // true if every step ran and there were no errors
report.ruleSet      // e.g. { id: "xrechnung-cii", version: "2.6.0+kosit.2026-08-31", reason: "…" }
report.findings     // [{ ruleId: "BR-CO-16", severity: "error", message, location, step }]
```

From any other language, check invoices with the free [API](https://beleglint.com/docs/api) or a [server](https://beleglint.com/docs/server) of your own.

To create an invoice, use `createInvoice` from [`beleglint/create`](https://beleglint.com/docs/create).

beleglint runs the official rule files for EN 16931, XRechnung and the ZUGFeRD / Factur-X profiles with its own
engine. Before a change ships, the results for EN 16931 and XRechnung are compared with the KoSIT validator. KoSIT
has no rules for the ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED; these are compared with the compiled
rules that the publishers of ZUGFeRD deliver.
[How the comparison works, and what is not checked](https://beleglint.com/docs/conformance)

> beleglint is not the official KoSIT validator and is not affiliated with KoSIT, CEN or FeRD.

To work on beleglint itself, see [CONTRIBUTING.md](CONTRIBUTING.md). The code is
[MIT](LICENSE); the rule files keep their [upstream licences](packages/rules#contents-and-licences).
