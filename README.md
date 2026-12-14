<img src="assets/icon.svg" width="64" height="64" alt="">

# beleglint

Validate EN 16931 e-invoices — XRechnung and ZUGFeRD / Factur-X, in CII and UBL — in Node, edge
runtimes and the browser. No Java. MIT.

beleglint runs the **official, unmodified** EN 16931 and XRechnung Schematron rules and XML
Schemas (the same files the KoSIT validator uses) with an XPath 3.1 engine written in JavaScript.
Every rule update is compared with the official KoSIT validator before it ships. Where KoSIT's own
XSLT build of a rule differs from the published Schematron, beleglint follows KoSIT; the rule files
stay unmodified and the few corrections are listed in
[`errata.ts`](packages/core/src/schematron/errata.ts).

> beleglint is not the official KoSIT validator and is not affiliated with KoSIT, CEN or FeRD.

```ts
import { validate } from "beleglint"

const report = await validate(xmlOrPdfBytes)
report.valid        // true if no errors (and every step ran)
report.ruleSet      // e.g. { id: "xrechnung-cii", version: "2.6.0+kosit.2026-08-31", reason: "…" }
report.findings     // [{ ruleId: "BR-CO-16", severity: "error", message, location, step }]
```

- **Input:** XML (string / bytes) or a ZUGFeRD / Factur-X PDF (the embedded XML is extracted;
  PDF/A-3 conformance itself is **not** checked).
- **Rule sets** are selected like KoSIT scenarios — by specification identifier
  (CustomizationID / guideline ID) and invoice date — or chosen explicitly
  (`{ ruleSet: "en16931-cii@1.3.17" }`). Custom Schematron: `customRuleSet(...)`.
- **Effect API:** `beleglint/effect` exposes the `Validator` service, layers and the building
  blocks (Schematron compiler/runner, rule-set selection, PDF extraction).
- **Browser:** load rules from a URL with `createValidator({ rules: rulesFromUrl(base) })`.

## Packages

| Path | npm | What |
| --- | --- | --- |
| `packages/core` | `beleglint` | engine, APIs (MIT) |
| `packages/rules` | `@beleglint/rules` | pinned upstream rule files + manifest (upstream licences) |
| `packages/conformance` | — | comparison with KoSIT, generators, fuzzing |
| `apps/checker` | — | public web checker (static SPA, validation in a Web Worker) |

## Conformance

`packages/conformance` runs beleglint and KoSIT validator 1.6.3 on the XRechnung test suite,
the EN 16931 examples, every sample retargeted to every KoSIT scenario, generated invoices and
coverage-guided mutants, and compares per document: chosen scenario, XSD validity, per-step
set of fired rules with their level, and accept/reject. See the latest numbers in
`packages/conformance/results/conformance.md` (CI artefact) and the checker's footer.

Known limitations:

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
node packages/rules/scripts/sync.ts --corpus             # test corpus
cd packages/conformance && node --conditions=source src/cli.ts   # needs Java 21 for KoSIT
```
