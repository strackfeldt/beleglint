# beleglint

Validate **XRechnung, ZUGFeRD, Factur-X** and other EN 16931 e-invoices in TypeScript, with the same result as the official KoSIT validator, and create XRechnung invoices that pass it. No Java, no upload.

- **1,293 of 1,293 test invoices match KoSIT.** beleglint and the [KoSIT validator](https://github.com/itplr-kosit/validator) choose the same rules, report the same findings with the same severity, and accept or reject the same invoices. Every change is compared again, and one difference fails the build. [How it works](https://beleglint.vercel.app/docs/conformance)
- **Official rules.** It runs the published EN 16931 and XRechnung Schematron files and XML Schemas, not a rewrite of them.
- **Node, browsers and Cloudflare Workers.** Types included, 6.8 MB installed.

**[Documentation](https://beleglint.vercel.app/docs)** · [Try it in your browser](https://beleglint.vercel.app) · [Rule reference](https://beleglint.vercel.app/rules) · [Changelog](https://github.com/strackfeldt/beleglint/blob/main/packages/core/CHANGELOG.md) · [Issues](https://github.com/strackfeldt/beleglint/issues) · [Deutsch](#auf-deutsch)

## Command line

Check files or whole directories, without installing anything first:

```sh
npx beleglint invoice.xml
```

```text
invoice.xml: invalid
  Rules: en16931-ubl-invoice@1.3.16+kosit.2026-08-31

  error BR-CO-16 at /ubl:Invoice[1]/cac:LegalMonetaryTotal[1]
    Amount due for payment (BT-115) = Invoice total amount with VAT (BT-112) -Paid amount (BT-113) +Rounding amount (BT-114).
    https://beleglint.vercel.app/rules/BR-CO-16
```

It exits with 0 if all invoices are valid, 1 if one is invalid or not fully checked, and 2 if a file could not be checked at all. `--json` prints the full reports. [All options and a GitHub Actions example](https://beleglint.vercel.app/docs/cli)

## Quick start

```sh
npm install beleglint
```

Save the [sample invoice](https://raw.githubusercontent.com/strackfeldt/beleglint/main/packages/core/test/fixtures/en16931.ubl.xml) as `invoice.xml`, or use your own XML or ZUGFeRD PDF. Save this as `check.mjs` and run `node check.mjs invoice.xml`:

```js
import { readFile } from "node:fs/promises"
import { validate } from "beleglint"

const report = await validate(await readFile(process.argv[2]))

console.log(report.valid ? "Valid" : report.complete ? "Invalid" : "Not fully checked")
for (const { severity, ruleId, location, message } of report.findings) {
  console.log(severity, ruleId, location ?? "", message)
}
```

Change `cbc:PayableAmount` in the sample to `9999.99` and run it again. The amount due no longer matches the totals:

```text
Invalid
error BR-CO-16 /ubl:Invoice[1]/cac:LegalMonetaryTotal[1] [BR-CO-16]-Amount due for payment (BT-115) = Invoice total amount with VAT (BT-112) -Paid amount (BT-113) +Rounding amount (BT-114).
```

## What it checks

| Checked | Not checked |
| --- | --- |
| XRechnung 3.0 in UBL and CII, including the extension | ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED |
| EN 16931 invoices and credit notes | Whether a PDF is valid PDF/A-3 (use [veraPDF](https://verapdf.org)) |
| The XML in ZUGFeRD / Factur-X PDFs, profiles EN 16931 and XRECHNUNG | Whether the PDF pages show the same amounts as the XML |
| Your own Schematron rules, with `customRuleSet` | |

**Large invoices are slow.** Most invoices take less than 0.1 seconds, but version 0.3.0 needs about 7 seconds for 1,000 lines in UBL and 40 seconds in CII. `createInvoice` checks its result and takes as long.

## How it compares

Four npm packages that check XRechnung without Java, compared with KoSIT validator 1.6.3 on 22 December 2026:

| | beleglint 0.3.0 | [@attestwire/en16931](https://www.npmjs.com/package/@attestwire/en16931) 1.23.2 | [@sweberdev/summand](https://www.npmjs.com/package/@sweberdev/summand) 2.0.1 | [xrechnung-validator](https://www.npmjs.com/package/xrechnung-validator) 0.1.1 |
| --- | --- | --- | --- | --- |
| Accepts or rejects like KoSIT | 1,099 of 1,099 | 1,093 | 1,090 | 1,048 ¹ |
| Reports the same rules as KoSIT ² | 1,050 of 1,050 | 745 | 822 | 1,048 |
| Runs the official Schematron rules | yes | own implementation | yes, without the Peppol rules in XRechnung | yes |
| Time for an official sample (median) | 49 ms | 1 ms | 4 ms | 49 ms |
| Time for 1,000 lines, UBL / CII | 7.4 s / 40 s | 0.06 s / 0.07 s | 0.3 s / 0.2 s | 3 s / 21 s |
| Reads ZUGFeRD PDFs | yes | yes | yes | no |
| Runs in browsers | yes | yes | yes | no |
| Command line | yes | yes | yes | yes |

The 1,099 invoices are 114 official samples and 985 variants made to test beleglint, which favours beleglint. On the official samples, all four accept and reject like KoSIT.

¹ On 49 others it throws an error. KoSIT's own rule engine stops with an error on these, too, and rejects them.<br>
² On the 1,050 invoices where KoSIT's rules ran without an error. Extra checks that a package adds under its own IDs are not counted as differences.

## Read the report

| `complete` | `valid` | Meaning |
| --- | --- | --- |
| `true` | `true` | Accept. `findings` may still contain warnings. |
| `true` | `false` | Reject. At least one finding has severity `error`. |
| `false` | `false` | Not fully checked, usually because XML Schema errors kept the business rules from running. See `steps` and `problems`. |

The specification identifier and issue date of the invoice decide which rules apply; `report.ruleSet` says which and why. To choose yourself, pass `{ ruleSet: "xrechnung-cii" }`, or pin a version with `{ ruleSet: "en16931-cii@1.3.17" }`.

An invalid invoice does not throw. `validate` rejects only if there is nothing to check, for example with `InputError` (not XML, or a PDF without an invoice) or `NoMatchingRuleSet` (unknown specification or profile). All error classes are exported.

## Create an invoice

`beleglint/create` writes XRechnung 3.0 as UBL or CII from a plain object. It calculates the totals and checks the result with the official rules before you get it:

```js
import { createInvoice } from "beleglint/create"

const { xml, totals } = await createInvoice(
  {
    number: "RE-2026-0042",
    issueDate: "2026-12-22",
    dueDate: "2027-01-05",
    buyerReference: "04011000-12345-34", // for German authorities the Leitweg-ID
    seller: {
      name: "Muster GmbH",
      vatId: "DE123456789",
      address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" },
      electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
      contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
    },
    buyer: {
      name: "Beispiel AG",
      address: { postalCode: "20095", city: "Hamburg", country: "DE" },
      electronicAddress: { scheme: "EM", value: "einkauf@example.com" },
    },
    delivery: { date: "2026-12-18" },
    payment: { method: "transfer", iban: "DE02120300000000202051" },
    lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
  },
  { syntax: "ubl" }, // or "cii"
)

console.log(totals.net, totals.vat, totals.due) // 1140.00 216.60 1356.60
```

If something is missing or wrong, it throws and names the input field, for example `lines[0].unit: Missing unit code (BT-130) […] [BR-23]`. Amounts are calculated exactly, never with floating point. Pass the totals of your own system as `expectedTotals` to have any difference rejected, even one cent.

It writes XML, not ZUGFeRD PDFs. [Guide with all fields](https://beleglint.vercel.app/docs/create)

## Browsers

Copy the rule files to your public folder and load them from there. Reuse the validator: it keeps compiled rules.

```sh
mkdir -p public/rules
cp -r node_modules/@beleglint/rules/manifest.json node_modules/@beleglint/rules/data public/rules/
```

```js
import { createValidator, rulesFromUrl } from "beleglint"

const validator = createValidator({ rules: rulesFromUrl(new URL("/rules/", self.location.origin)) })

export const checkFile = async (file) => validator.validate(await file.arrayBuffer())
```

Run it in a Web Worker so that it does not block the page.

## Cloudflare Workers

Copy the rule files as above and bind `./public` as static assets:

```js
const validator = createValidator({
  rules: rulesFromUrl("https://assets.local/rules/", { fetch: (url) => env.ASSETS.fetch(url) }),
})
```

See the [complete example](https://github.com/strackfeldt/beleglint/tree/main/examples/cloudflare-worker). Other edge runtimes are not tested.

## Effect

`beleglint/effect` offers the validator as an [Effect](https://effect.website) service with typed errors. It uses your copy of `effect`, an optional peer dependency (4.2.1 or later). The main entry does not need it.

## Auf Deutsch

beleglint prüft E-Rechnungen (XRechnung, ZUGFeRD, Factur-X und andere nach EN 16931) in TypeScript, ohne Java und ohne Upload. Es führt die offiziellen Schematron-Regeln aus und kommt bei allen 1.293 Testrechnungen zum selben Ergebnis wie der KoSIT-Validator. Mit `beleglint/create` erstellst du XRechnungen als UBL oder CII, die vor der Ausgabe geprüft werden.

Eine Rechnung ohne Programmieren prüfen: [beleglint.vercel.app](https://beleglint.vercel.app). Die Datei bleibt in deinem Browser. Was eine Fehlermeldung wie BR-DE-15 bedeutet, steht in der [Regelübersicht](https://beleglint.vercel.app/rules) (auf Englisch, XRechnung-Regeln mit deutschem Originaltext).

## Licence

The engine is [MIT](https://github.com/strackfeldt/beleglint/blob/main/LICENSE). The rule files keep their [upstream licences](https://github.com/strackfeldt/beleglint/tree/main/packages/rules#contents-and-licences) (EUPL-1.2, Apache-2.0).

beleglint is an independent project, not affiliated with KoSIT, CEN or FeRD.
