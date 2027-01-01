---
"beleglint": minor
---

**Mistakes in your code no longer look like bad invoices, and are no longer ignored.** They are a `TypeError` that says what to change, in every function that takes an invoice, a PDF or options. In the Effect API, they are defects.

- **Input:** `validate(undefined)`, or with a `Blob`, a Promise you forgot to await or anything else than text or bytes, was an `InputError` that blamed the invoice. The same goes for `readInvoice`, and in `beleglint/pdf` for the `PdfInputError`.
- **Options:** `validate(xml, { rulset: "…" })` and `{ ruleSet: "" }` chose the rules automatically without a word, and `createInvoice(invoice, { syntax: "ubl", profil: "peppol" })` wrote an XRechnung. Unknown and wrong options are now refused, also by `createValidator`, `readInvoice`, `calculateTotals`, `rulesFromUrl`, `beleglint/pdf` and `beleglint/peppol`. Options that an object inherits are checked, too.
- **Rule files:** `rulesFromMemory` needs each file as text or a `Uint8Array`, `rulesFromUrl` an address as a string or `URL`, and `RuleFiles.fromSource` both functions.
- **`customRuleSet`:** unknown, missing and wrong fields are refused, such as a severity that does not exist.

What you may have to change: leave out options that beleglint does not have, and write `invoices.map((x) => validate(x))` instead of `invoices.map(validate)`, which passed the index as options. `cacheCapacity` must be at least 1; 0 meant the default. Pass an array of numbers or a `SharedArrayBuffer` as `new Uint8Array(…)`. `undefined` still means that an option is not given.
