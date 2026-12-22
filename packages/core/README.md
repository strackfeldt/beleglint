# beleglint

Validate **XRechnung, ZUGFeRD, Factur-X** and other EN 16931 e-invoices in TypeScript, with the official rules, and create XRechnung invoices that pass them. No Java, no upload.

- **Official rules.** It runs the published EN 16931 and XRechnung rule files, not a rewrite of them.
- **Same result as KoSIT.** Every change is compared with the official [KoSIT validator](https://github.com/itplr-kosit/validator) on more than 1,000 invoices: chosen rules, findings, severity, accept or reject. One difference fails the build.
- **Node, browsers and Cloudflare Workers.** Types included, 6.8 MB installed.

**[Documentation](https://beleglint.vercel.app/docs)** · [Try it in your browser](https://beleglint.vercel.app) · [Rule reference](https://beleglint.vercel.app/rules) · [Changelog](https://github.com/strackfeldt/beleglint/blob/main/packages/core/CHANGELOG.md) · [Issues](https://github.com/strackfeldt/beleglint/issues)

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

## Licence

The engine is [MIT](https://github.com/strackfeldt/beleglint/blob/main/LICENSE). The rule files keep their [upstream licences](https://github.com/strackfeldt/beleglint/tree/main/packages/rules#contents-and-licences) (EUPL-1.2, Apache-2.0).

beleglint is an independent project, not affiliated with KoSIT, CEN or FeRD.
