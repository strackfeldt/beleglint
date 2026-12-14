# beleglint

Validate **XRechnung, ZUGFeRD and Factur-X** invoices in Node.js, browsers and edge runtimes.
Get the rule ID, severity and XML location for each finding. Validation runs locally without Java or an invoice upload.

[Sample invoice](https://raw.githubusercontent.com/strackfeldt/beleglint/main/packages/core/test/fixtures/en16931.ubl.xml) · [How validation works](https://github.com/strackfeldt/beleglint#conformance) · [Changelog](https://github.com/strackfeldt/beleglint/blob/main/packages/core/CHANGELOG.md) · [Report an issue](https://github.com/strackfeldt/beleglint/issues)

## Validate your first invoice

```sh
npm install beleglint
```

Save the [sample UBL invoice](https://raw.githubusercontent.com/strackfeldt/beleglint/main/packages/core/test/fixtures/en16931.ubl.xml) as `invoice.xml`, or use your own file. Save this as `check.mjs` and run `node check.mjs invoice.xml`.

```js
import { readFile } from "node:fs/promises"
import { validate } from "beleglint"

const invoice = await readFile(process.argv[2])
const report = await validate(invoice)

console.log(report.valid ? "Valid" : report.complete ? "Invalid" : "Incomplete")
for (const { severity, ruleId, location, message } of report.findings) {
  console.log(severity, ruleId, location ?? "", message)
}
for (const problem of report.problems) console.error(problem.error)
if (!report.valid) process.exitCode = 1
```

Try changing the value of `cbc:PayableAmount` in the sample to `9999.99`. The amount due no longer matches the invoice totals. The check points to the affected XML element.

```text
Invalid
error BR-CO-16 /ubl:Invoice[1]/cac:LegalMonetaryTotal[1] [BR-CO-16]-Amount due for payment (BT-115) = Invoice total amount with VAT (BT-112) -Paid amount (BT-113) +Rounding amount (BT-114).
```

## What gets checked

| Input | Coverage |
| --- | --- |
| UBL invoice or credit note | XML Schema and Schematron business rules for EN 16931 and XRechnung |
| UN/CEFACT Cross Industry Invoice (CII) | XML Schema and Schematron business rules for EN 16931 and XRechnung |
| ZUGFeRD or Factur-X PDF | Embedded invoice XML for the EN 16931 and XRECHNUNG profiles |

Pass XML as a string, `Uint8Array` or `ArrayBuffer`. For PDFs, pass the file bytes. PDF/A-3 conformance and the MINIMUM, BASIC WL, BASIC and EXTENDED profiles are outside the current checks.

## Read the report

- **`valid`** means every step ran and there were no errors. Warnings can still appear in `findings`.
- **`complete`** is false if a step was skipped or the engine encountered a problem. For example, a schema error can prevent business rules from running. Inspect `steps` and `problems` alongside `findings`.
- **`ruleSet`** identifies the rules selected from the specification identifier and invoice date. To pin a release, pass a second argument such as `{ ruleSet: "en16931-cii@1.3.17" }` for CII.

Malformed XML, an unmatched invoice profile or unavailable rule files can cause `validate()` to reject. Handle these failures with `try/catch` in your application.

## Browser and edge runtimes

Node.js reads the installed [@beleglint/rules](https://www.npmjs.com/package/@beleglint/rules) package automatically. For a browser app, serve its `manifest.json` and `data/` directory under `/rules/`. Reuse the validator so it can cache compiled rules.

```js
import { createValidator, rulesFromUrl } from "beleglint"

const validator = createValidator({
  rules: rulesFromUrl(new URL("/rules/", window.location.origin)),
})

export async function checkFile(file) {
  return validator.validate(await file.arrayBuffer())
}
```

In an edge runtime, pass an absolute rules URL or supply the files with `rulesFromMemory()`. Call `await validator.dispose()` when you finish using the validator.

## Rules and licensing

beleglint compares its results with the official KoSIT validator in [conformance tests](https://github.com/strackfeldt/beleglint#conformance). It is an independent implementation with no affiliation to KoSIT, CEN or FeRD.

The [engine is MIT licensed](https://github.com/strackfeldt/beleglint/blob/main/LICENSE). The [rule files retain their upstream licences](https://github.com/strackfeldt/beleglint/tree/main/packages/rules#contents-and-licences).
