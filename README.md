<img src="assets/icon.svg" width="64" height="64" alt="">

# beleglint

Validate XRechnung, ZUGFeRD, Factur-X and other EN 16931 e-invoices in TypeScript, and create XRechnung
invoices. beleglint gives the same result as the official KoSIT validator on all 1,293 test invoices.
Runs in Node, browsers and Cloudflare Workers. No Java. MIT.

E-Rechnungen prüfen und erstellen, ohne Java: [Kurzfassung auf Deutsch](packages/core/README.md#auf-deutsch)

**[Try it in your browser](https://beleglint.vercel.app)** · [Documentation](https://beleglint.vercel.app/docs) ·
[npm package](packages/core#readme) · [How it compares](packages/core/README.md#how-it-compares) · [Cloudflare Workers example](examples/cloudflare-worker)

Check a file from the command line with `npx beleglint invoice.xml` ([options](https://beleglint.vercel.app/docs/cli)), or use it in code:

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

To create an invoice, use `createInvoice` from [`beleglint/create`](https://beleglint.vercel.app/docs/create).

beleglint runs the **official** EN 16931 and XRechnung Schematron rules and XML Schemas, the same
files the KoSIT validator uses, with its own engine. Every change is compared with the KoSIT
validator before it ships. Where KoSIT's build of a rule differs from the published file, beleglint
follows KoSIT; the files stay unmodified and the few corrections are listed in
[`errata.ts`](packages/core/src/schematron/errata.ts).

> beleglint is not the official KoSIT validator and is not affiliated with KoSIT, CEN or FeRD.

## Packages

| Path | npm | What |
| --- | --- | --- |
| `packages/core` | `beleglint` | engine, APIs (MIT) |
| `packages/rules` | `@beleglint/rules` | pinned upstream rule files + manifest (upstream licences) |
| `packages/conformance` | — | comparison with KoSIT, generators, fuzzing |
| `apps/docs` | — | the website: invoice checker, documentation and rule reference |
| `examples/cloudflare-worker` | — | beleglint in a Worker, tested in CI |

## Conformance

`packages/conformance` runs beleglint and KoSIT validator 1.6.3 on the XRechnung test suite,
the EN 16931 examples, every sample retargeted to every KoSIT scenario, generated invoices,
coverage-guided mutants and random invoices written by `createInvoice` (which KoSIT must accept).
It compares per document: chosen scenario, XSD validity, per-step set of fired rules with their
level, and accept/reject. CI posts the numbers as a comment on every pull request.

Known limitations:

- Large invoices are slow: version 0.3.0 needs about 7 seconds for 1,000 lines in UBL and 40 seconds
  in CII.
- Invoice XML and Schematron files must be namespace-well-formed and at most 1,024 elements
  deep. The parser rejects `DOCTYPE` declarations because it cannot apply DTD defaults.
- `parseInput` and `parseInputAsync` from `beleglint/effect` return a document for read-only
  navigation. Use a separate DOM library if you need to edit or serialize the XML.
- `xs:integer` values above 2^53 inside rule expressions are not supported (reported as an
  engine problem; the report is then marked incomplete).
- ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED need the FeRD Schematron, which is not
  shipped yet; EN 16931 / XRECHNUNG profiles are covered.

## Development

```sh
pnpm install
pnpm --filter beleglint test
pnpm --filter beleglint build                            # needed by the apps and the example
pnpm --filter beleglint test:package                     # install the packed package like a user
pnpm --filter @beleglint/docs dev                        # documentation on localhost:3000
node packages/rules/scripts/sync.ts --corpus             # test corpus
cd packages/conformance && node --conditions=source src/cli.ts   # needs Java 21 for KoSIT
```
