# beleglint

## 0.10.0

### Minor Changes

- 344af06: **`beleglint/effect` no longer exports parts of the engine.** Checking, creating and reading invoices stay as they are, and so do `RuleFiles`, `calculateTotals`, `formatPath` and the errors. The types of the main entry, such as `Report` and `RuleSet`, are now exported here, too.
  
  `extractInvoiceFromPdf` and `listAttachments`, which get the files out of a PDF, are now in `beleglint/read`, with the type `Attachment`. They work as before and do not need `effect`: only change the import.
  
  Gone are `compileSchematron`, `runSchematron`, `compileRuleSet`, `runRuleSet`, `filesOf`, `inspect`, `selectRuleSet`, `pickVersion`, `ruleSetKey`, `parseInput`, `parseInputAsync`, `decodeXml`, `isPdf`, `PROFILES`, `SchematronCompileError` and `Model`, with their types. They could change with every version. For your own Schematron rules, use `customRuleSet`; for the type `Model.Report`, use `Report`. [The guide](https://beleglint.com/docs/effect#what-is-not-exported) says what replaces each of them.
- 5ad951e: **Mistakes in your code no longer look like bad invoices, and are no longer ignored.** They are a `TypeError` that says what to change, in every function that takes an invoice, a PDF or options. In the Effect API, they are defects.
  
  - **Input:** `validate(undefined)`, or with a `Blob`, a Promise you forgot to await or anything else than text or bytes, was an `InputError` that blamed the invoice. The same goes for `readInvoice`, and in `beleglint/pdf` for the `PdfInputError`.
  - **Options:** `validate(xml, { rulset: "…" })` and `{ ruleSet: "" }` chose the rules automatically without a word, and `createInvoice(invoice, { syntax: "ubl", profil: "peppol" })` wrote an XRechnung. Unknown and wrong options are now refused, also by `createValidator`, `readInvoice`, `calculateTotals`, `rulesFromUrl`, `beleglint/pdf` and `beleglint/peppol`. Options that an object inherits are checked, too.
  - **Rule files:** `rulesFromMemory` needs each file as text or a `Uint8Array`, `rulesFromUrl` an address as a string or `URL`, and `RuleFiles.fromSource` both functions.
  - **`customRuleSet`:** unknown, missing and wrong fields are refused, such as a severity that does not exist.
  
  What you may have to change: leave out options that beleglint does not have, and write `invoices.map((x) => validate(x))` instead of `invoices.map(validate)`, which passed the index as options. `cacheCapacity` must be at least 1; 0 meant the default. Pass an array of numbers or a `SharedArrayBuffer` as `new Uint8Array(…)`. `undefined` still means that an option is not given.

### Patch Changes

- 83c5baf: **Custom rules no longer pass a wrong document if schema errors are only warnings.** With `severityOverrides: { XSD: "warning" }` and Schematron rules that run despite schema errors, a document that the rule set is not for, such as `<foo/>` or a CII invoice with rules for UBL, was still `valid`. It now rejects with `NoMatchingRuleSet`, as without a schema.

## 0.9.0

### Minor Changes

- 797c01b: **Custom rules no longer pass documents they are not for.** With a custom rule set for UBL invoices, `validate("<foo/>", { ruleSet: "acme" })` called the document valid, and any CII invoice too. It now rejects with `NoMatchingRuleSet` if the document has another `syntax` than the rule set, unless its `match` names the document. A rule set with an XML Schema still reports the errors of the schema instead, and one with only a schema works as before. Official rule sets chosen by hand no longer pass a single UBL element such as `<cbc:ID>` either. If the syntax is right but none of the rules is for anything in the invoice, the report says so in the new field `ruleSet.noRuleApplied`. If you used one rule set for several syntaxes, add one for each.

## 0.8.2

### Patch Changes

- 7e15a16: **Many VAT breakdowns no longer make an invoice slow, whatever their category.** 0.7.0 did this for the standard rate. In UBL, a file with thousands of breakdowns that are exempt, zero-rated or reverse charge still took minutes, and so did thousands of tax categories in one line or of allowances. Such files are wrong, but someone could send them to block a server. Now the time grows with the size of the file. The results are the same.

## 0.8.1

### Patch Changes

- 42d9912: **The website is now at beleglint.com.** Links to the documentation and to the explanations of rules lead to https://beleglint.com.

## 0.8.0

### Minor Changes

- df3e42d: **Create Peppol invoices.** `createInvoice` has a new profile, `"peppol"`, which writes Peppol BIS Billing 3 invoices and credit notes in UBL. The result is checked with OpenPeppol's rules, including the national ones, before you get it. These rules are not part of beleglint, so you pass a validator that has them; without them, nothing is returned as checked. On the command line, use `beleglint create` or `beleglint convert` with `--profile peppol --peppol <file or dir>`.
- 572301d: **Early payment discounts (Skonto), and the ZUGFeRD profile EXTENDED.** Give `createInvoice` a percentage with a number of days or a last day in the new field `paymentDiscounts`. XRechnung gets the `#SKONTO#` line that it prescribes. The new profile `"extended"` writes ZUGFeRD EXTENDED, where the recipient's software can read the discount from fields. In plain EN 16931 and Peppol it is a line of the payment terms. If the amount you give does not match the percentage, you get an error. The command line has `--profile extended` for `create` and `convert`.
  
  `readInvoice` returns discounts in the same field, from EXTENDED and from `#SKONTO#` lines, so `convert` keeps them. These lines are no longer in `paymentTerms`; if your program looks for them there, use `paymentDiscounts`.
  
  `createInvoicePdf` now says the discounts of EXTENDED invoices in words, such as "2 % discount for payment by 5 Jan 2027 (7.14 EUR)", instead of listing their fields under "Further information". If the last day of a discount is also given as a due date, it stands with the discount, and "Due date" shows when the full amount is due.
- 37bd64a: **Order and delivery note per line, in ZUGFeRD EXTENDED.** With `profile: "extended"`, each line can name its own order (`orderReference`) and its delivery note (`deliveryNoteReference`), with their dates and the line in the delivery note. The invoice can have a `deliveryNoteReference`, too. If the invoice and a line name different orders or delivery notes, you get an error, and so you do in the other profiles, which have no fields for this.
  
  `readInvoice` returns them from the same fields instead of `unmapped`. `beleglint convert` keeps them in EXTENDED and lists them as differences in any other result.
  
  Pages drawn by `createInvoicePdf` show them at each line, in every layout.
- d23e004: **Layouts with logo and colour for PDFs.** `createInvoicePdf` takes a `design`: a business letter with the address in the window of the envelope, or a band of colour with the amount and the date it is due. Add your logo as PNG or JPEG, an accent colour and a footer text. Without `design`, the pages look as before. For a preview, `createDraftPdf` draws the same pages with "Draft" across them and without the invoice inside.
- 39b922c: **See when there are no rules for the date.** If beleglint has no version of the rules for the date of an invoice, it uses the latest one that had started by then, or else the earliest. The new field `ruleSet.notInForce` of the report now says so, with the date and when the rules used apply. The command line and the desktop app show it, and the answers of the server have the field. This is normal for older invoices and changes neither `valid` nor the exit code.
- 39b922c: **A wrong `date` is an error.** `validate(xml, { date: "31.12.2026" })` used some version of the rules without a word, and the invoice could count as valid. Now anything but an existing day as `YYYY-MM-DD` is a `TypeError`, also in the Effect API, where it is a defect. The command line already refused such dates.

### Patch Changes

- Updated dependencies [39b922c]
  - @beleglint/rules@0.2.1

## 0.7.0

### Minor Changes

- fadb3ca: **ZUGFeRD PDFs on the command line.** `beleglint create --syntax pdf` makes a ZUGFeRD / Factur-X PDF from JSON, and `beleglint convert --to pdf` makes one from an existing invoice. With `--language de` or `en`, the pages are drawn. With `--pages invoice.pdf`, the invoice is put into a PDF you already have. A CII invoice goes into the PDF unchanged, and the files the PDF is made from are never replaced. An option used with the wrong command now says where it belongs.
- 98e9178: **Error messages in your own words.** Some messages advise an option or function of this package, such as `maxTags`, which means nothing to the users of your program. Such an `InputError`, `NoMatchingRuleSet` or `PdfInputError` now also has `advice`, with the message without that part (`problem`) and a `code` for what would help. The messages stay the same.
- d2e9093: **Peppol BIS Billing 3.** Check Peppol invoices and credit notes in UBL with the rules of OpenPeppol, versions 3.0.22 and 3.1.0; the invoice date decides. The rules are not part of beleglint: get them from OpenPeppol once with `npx beleglint --peppol peppol-rules --download` and then check with `npx beleglint --peppol peppol-rules invoice.xml`. In code, use `createValidator({ customRuleSets: await loadPeppolRules() })` with `loadPeppolRules` from `beleglint/peppol`, `await readPeppolRules("peppol-rules")` with the directory you saved them in (Node only), or `await peppolRules(files)` with the content of the files. Nothing is downloaded unless you ask for it, and results for other invoices stay the same. Not covered: Peppol in CII, self-billing and PINT.
- 98e9178: **All codes for `typeCode`.** `beleglint/create` now exports `INVOICE_CODES` and `CREDIT_NOTE_CODES`, for example for a list to choose from.
- b70bae5: **Create ZUGFeRD and Factur-X PDFs.** `embedInvoice` from the new entry `beleglint/pdf` puts a CII invoice into your PDF and makes it PDF/A-3b. `createInvoicePdf` draws a plain, readable PDF from the invoice in German or English if you have none. A PDF that cannot become PDF/A-3, for example because a font is not embedded, is rejected with the reasons instead of getting the label. An `outputProfile` that cannot be used is an `OutputProfileError`. Works in Node, browsers and Cloudflare Workers.

### Patch Changes

- d2e9093: **Clearer errors for specifications without rules.** For invoices in XRechnung 4.0, a newer EN 16931 or Peppol, `NoMatchingRuleSet` now says which specification it is and what you can do.
- 2144fac: **Custom rules that check nothing are an error.** If a custom rule set had no `<assert>` or `<report>` that could run, for example because `<pattern>` was misspelled, every invoice counted as valid. Now it is a `RuleSetCompileError`, also if only some of the rules are in the wrong place. Files that others include still need no rules of their own.
- 0f5dd89: **The first validation is faster.** The first invoice that a process checks, as on every run of the command line or a cold start of a serverless function, takes around 10 % less time if it follows plain EN 16931. XRechnung takes as long as before. The results are the same.
- 2144fac: **Issue dates that do not exist no longer choose the rules.** With an issue date like 29 February 2027, the rules of today are used, as if the date were missing, and `document.issueDate` is left out. `ruleSet.reason` now also says which date counted if you ask for a rule set without a version.
- 305ab55: **An invoice with very many mistakes no longer uses up the memory.** `createInvoice` lists the first 10,000 problems, and `omittedIssues` on `InvoiceInputError` says how many more there are.
- **Many different VAT rates no longer make an invoice slow.** An invoice with 10,000 lines and as many rates is validated in about a second. Before, it took more than a minute. The results are the same.
- 65fe696: **New address of the website.** Links to the documentation and to the explanations of rules now lead to https://beleglint.tstr.app. The old address keeps working.
- b352371: **Names of attached files with signs such as €.** Names that a PDF stores in its own one-byte encoding are now read correctly. Before, `€`, dashes, typographic quotation marks and some letters such as `Š` were wrong or missing.
- fadb3ca: **Lines with several prices.** ZUGFeRD EXTENDED can state further prices of a line for information. `readInvoice` now reads the one that applies. Before, the price was missing and all of them were in `unmapped`; now only the others are there.

## 0.6.0

### Minor Changes

- 8469cbc: **Read, create and convert on the command line.** `beleglint read <file>` prints an invoice as JSON, `beleglint create --syntax ubl <input.json>` writes one from JSON, and `beleglint convert --to cii <file>` turns UBL into CII or back. A conversion lists everything that would be lost and then writes nothing, unless you allow it. Existing files are only replaced with `--force`. `beleglint <file>` checks invoices as before; a file or directory named `read`, `create` or `convert` is now checked as `./read`.
- add69a9: **Unusual values are checked like by the KoSIT validator.** In rare cases, beleglint accepted an invoice that the official validator rejects, or the other way around:
  
  - Numbers with more than about 15 digits are now calculated and compared exactly. Before, `19.0000000000000001` counted as `19`, and a difference of a cent in very large amounts could go unnoticed, while correct totals from about 10 trillion on were rejected. The report is no longer incomplete for integers above 2<sup>53</sup>.
  - Only spaces, tabs and line breaks count as white space, as XML says. A field with nothing but a no-break space was treated as empty.
  - Emoji and other rare characters count as one character, and texts with them are sorted and searched correctly. Digits and letters that are new in Unicode are treated like by the official validator, whatever browser or version of Node you use.
  - Files with XML 1.1 worked before and are no longer supported. Any version other than 1.0 is rejected with a clear message, however they are encoded and also if they are passed as text.
  - Files whose bytes do not fit the encoding that they declare are rejected, and UTF-16 is also read without a byte order mark.
  - Names of elements, attributes and processing instructions follow the official validator, also in extensions with Czech, Greek or Cyrillic names.
  - XML that is passed as text is read correctly if it declares another encoding than UTF-8.
  - If the match of a custom rule set cannot be evaluated, the report is no longer complete and says so. Before, another rule set was used without a word.
  - The XML Schema check of the official rule sets now treats white space around dates, unusual web addresses, and invalid characters in embedded files like the official validator.
  - Rules that look at more than about 100,000 values at once no longer fail.
- c7615c8: **Read invoices.** `readInvoice` from `beleglint/read` turns a UBL or CII invoice or a ZUGFeRD/Factur-X PDF into a plain object with all fields of `createInvoice`, plus the totals and VAT breakdown as the document states them. It also reads invoices that are invalid or incomplete, and lists everything that has no place in the object. What the document does not say clearly is not guessed. After a conversion with `createInvoice`, `compareInvoices` shows whether both documents state the same invoice. It loads no rules and works in Node, browsers and Cloudflare Workers.
- 07927f2: **Limits for unusual invoices.** beleglint now limits the number of tags and attributes, the length of names, how deep elements are nested, and the size of a report. XML far beyond that used up all memory or took minutes. Update if you check invoices from others. A file within the limits can still take many seconds and more than 1 GB of memory, so check files from strangers [in a separate process with limits for memory and time](https://beleglint.vercel.app/docs/errors#files-from-strangers). Real invoices still work without a change, also with 10,000 lines and many details.
  
  - An invoice may have up to 1.5 million tags and attributes, as XML or in a PDF. For larger ones, raise the limit with the option `maxTags` of `validate` and `readInvoice`, or with `--max-tags` on the command line. A `maxTags` that is not a whole number is a `TypeError`.
  - Names may have 10,000 characters, elements may be nested 256 deep and have 50,000 attributes each. An invoice beyond a limit is an `InputError` that says which one.
  - A report has at most 100,000 findings with 50 million characters in all. The new field `omittedFindings` says how many are left out. `valid`, `complete` and `counts` follow from all of them. In the same way, `problems` has at most 10,000 entries, and the new field `omittedProblems` has the number of the others.
  - Unusually long values, names and paths are shortened in messages and locations, with "…" in their place. Findings of ordinary invoices do not change.
  - An empty or blank CDATA section between elements, such as `<![CDATA[]]>`, is accepted, as by the KoSIT validator. Before, the invoice was rejected by mistake. With text beside it, the mistake is reported once, no longer twice.
- af89830: **All ZUGFeRD and Factur-X profiles.** Invoices in the profiles MINIMUM, BASIC WL, BASIC and EXTENDED are now checked with the official schemas and rules of ZUGFeRD 2.6 / Factur-X 1.10, as XML or inside a PDF. Before, they were rejected with `NoMatchingRuleSet`. beleglint picks the profile from the invoice; to choose it yourself, use `zugferd-minimum`, `zugferd-basic-wl`, `zugferd-basic` or `zugferd-extended`. Results for XRechnung and EN 16931 invoices stay the same.
  
  - An invoice whose specification identifier is divided by a comment or processing instruction is no longer checked with the rules for only a part of it. Before, `urn:cen.eu:en16931:2017<!-- -->#something` counted as EN 16931.
  - If the identifier has spaces around it, the error now says so.
  - If you serve the rule files yourself, for a browser or a Worker, deploy `beleglint` and `@beleglint/rules` of the same release. beleglint 0.5.0 can read the new rules, but does not see the new profiles.
  - TypeScript: `RuleSet["origin"]` has the new kind `"publisher"`. In `manifest.json` itself, these rule sets are in the new list `publisherRuleSets`; `validator.manifest()` returns all of them in `ruleSets`.

### Patch Changes

- add69a9: **A custom rule set cannot replace an official one any more.** If a custom rule set had the same id and version as an official one, a validator could check other invoices with the custom rules as well, or your invoices with the official ones, depending on which came first. Both now stay apart: your rule set applies to the invoices it matches and when you ask for its id, the official one to all others.
- 07927f2: **Invoices with large attachments are validated.** An attachment of more than about 7 MB could end in the error "XML limit exceeded", although the invoice was fine. Now the XML may have 250 MB, or 100 MB in a PDF, and a larger invoice is an `InputError` that names the limit. Messages about a wrong attachment no longer repeat all of it.
- 7d1c2c2: **Large invoices need less memory.** Invoices with more than 8 MB of XML are now validated two to three times as fast, with around half the memory.
- 4f377ca: **The right invoice in a ZUGFeRD PDF is found.** beleglint now recognises an invoice by its root element, whatever its namespace prefix, encoding, or the length of the comments before it. Some valid PDFs, among them official ZUGFeRD samples, were rejected before, or another attachment was checked instead. If `factur-x.xml`, `xrechnung.xml` or `ZUGFeRD-invoice.xml` is in the PDF but is not an invoice, beleglint now says so with an `InputError` and does not check another file in its place. The same goes for a PDF with two different files of that name, and for one with several different invoices of which none has such a name. Files that the PDF contains but does not list as attachments are only used if it lists none.
- 9d95667: **Limits for PDFs.** From a ZUGFeRD or Factur-X PDF, beleglint now unpacks at most 100 MB for one file and 200 MB in all, and it limits attached files, objects and the work of reading them. A PDF beyond a limit is an `InputError` that says which one. Update if you check PDFs from others. These limits are for the PDF itself: the invoice in it can still take many seconds and more than 1 GB of memory to check. An invoice that is cut off inside its PDF is now reported as such.
- 080b3a9: **Invoices with very many discount lines, attachments, document references or payment means are validated much faster.** A 4 KB PDF whose payment terms had 20,000 lines about a cash discount (`#SKONTO#…`) took 22 seconds, and now takes a fraction of a second. An invoice with 20,000 attachments took 18 seconds, and now takes less than one. Results do not change.
- f681ad5: **Texts of nothing but line breaks no longer use up the memory.** A PDF of 4 KB could end the process with "JavaScript heap out of memory", because its XML had millions of line breaks in one text. The memory now depends on the size of the XML, not on what characters are in it. The same goes for texts of white space, for accented letters, for other encodings than UTF-8, and for namespaces that are not valid addresses. `beleglint read` also writes such texts, however long they become as JSON. If the payment terms have more than a million lines, the report is incomplete and names the rule that was not checked.
- 0616573: **XML that mentions a PDF.** An XML invoice with the text "%PDF-" near its beginning, for example in a note, is no longer mistaken for a PDF and rejected.
- Updated dependencies [af89830]
  - @beleglint/rules@0.2.0

## 0.5.0

### Minor Changes

- e709a25: **Create more kinds of invoices.** `createInvoice` now also writes plain EN 16931 with `profile: "en16931"`, which is the XML of the ZUGFeRD/Factur-X profile EN 16931 (COMFORT), too. Fields that only XRechnung requires, such as the buyer reference and the seller's contact, are optional there, also in the types. XRechnung stays the default.
  
  `createInvoice` now has a field for every term of EN 16931, in UBL and CII:
  
  - Prices and VAT: gross price and price discount, the VAT total in a second currency, the tax point date, and the VAT categories `L`, `M` and `B`
  - Payment: cards, several bank accounts, accounts without an IBAN, more codes for transfers (`TRANSFER_CODES`), a payee, and the seller's tax representative
  - Items: standard numbers such as a GTIN, classifications, attributes and country of origin
  - References: sales order, despatch and receiving advice, tender, invoiced object, accounting reference and delivery location
  - Attachments as a link or only a reference, notes with a subject code, and reason codes without a text
  
  Plain EN 16931 also accepts every invoice type code of the standard.
  
  Existing calls give the same XML, with one exception: in UBL, a note such as `#REG#text` is now an error, because it would be read as a subject code. Write `{ text, subjectCode: "REG" }` instead.
  
  For TypeScript, creating invoices needs no changes. Code that reads the input types may need some, because more can be written now:
  
  - `notes` can hold objects, and `attachments` can hold an `AttachmentReference` without `filename`, `mimeType` and `content`.
  - `reason` of an allowance or charge and `exemptionReason` of category `E` can be missing if there is a code.
  - A `transfer` has either `iban` or `accountId`, and more values for `code`. `Payment` also has the method `card`.
  - `CreateOptions` is a type instead of an interface; interfaces can still extend it.

### Patch Changes

- 1872f1a: **The command checks the right directory after a symbolic link.** `beleglint link/../invoices` now searches the directory that the system means by this path. If `link` led elsewhere, it could check the files of another directory instead.
- ee17eb5: **Recovers after a failed download of the rules.** If the list of rule sets (`manifest.json`) could not be loaded once, for example because the network was down, a validator rejected every later invoice until it was created again. It now tries again with the next invoice.

## 0.4.1

### Patch Changes

- 17286b4: The README is in English only and links to the new German documentation at https://beleglint.vercel.app/de/docs.

## 0.4.0

### Minor Changes

- 40be1b1: **Command line.** `npx beleglint invoice.xml` checks XML and PDF files, directories and standard input. It prints each finding, with a link to the rule if it is a business rule, or the full reports with `--json`. The exit code is 0 if all invoices are valid, 1 if one is invalid or not fully checked, and 2 if a file could not be checked at all.
- 40be1b1: **New engine.** It runs the same official rules, and its results match the KoSIT validator's on all invoices we compare. The XPath engine and libxml2 used so far are now loaded only for the invoices that need them; your own rules still run on that XPath engine. An `encoding` in an `<?xml-stylesheet?>` line is no longer taken for the invoice's encoding. The installed package is 1 MB larger because it contains the rules in a compiled form.

### Patch Changes

- eaef1f6: Describe the package by what people search for on npm, and add a comparison with other validators and a German summary to the README.

## 0.3.0

### Minor Changes

- 2e73cc0: - **Create invoices.** `createInvoice` from `beleglint/create` writes XRechnung 3.0 as UBL or CII from a plain object, calculates the totals exactly, and checks the result with the official rules. Errors name the input field, for example `lines[0].unit`. `calculateTotals` returns only the totals. Also available as an Effect from `beleglint/effect`.
- 7929651: - **Much smaller install.** The main entry no longer installs `effect`; the few parts it uses are bundled. `effect` is now an optional peer dependency (4.2.1 or later). If you import `beleglint/effect`, install `effect` yourself.
  - **Cloudflare Workers.** The package has a build for Workers, chosen automatically. Earlier versions failed to load there. See `examples/cloudflare-worker`.
  - **Web Workers built with Next.js (Turbopack)** no longer fail with "window is not defined".
  - `rulesFromUrl` takes a `fetch` option, for example for a static-assets binding.
  - **Changed:** `rulesFromUrl` and `rulesFromMemory` from the main entry return a `RuleSource`, a plain object with two functions that return promises, instead of an Effect service. Passing the result to `createValidator` works as before. For the Effect API use `RuleFiles` from `beleglint/effect`, which gained `fromSource` and `fromPackage`.

## 0.2.1

### Patch Changes

- 15b6502: Match KoSIT when a CII header charge or allowance in another VAT category lacks a charge indicator. BR-Z-08 and BR-O-08 now complete without a spurious processing error.
- 746ad8e: Add a quick start, sample validation output, browser setup and search keywords to the npm package.

## 0.2.0

### Minor Changes

- e4052f7: Parse invoices and Schematron files with Effect's XML decoder. This removes `slimdom` from runtime dependencies. The XPath and XSD engines are unchanged.
  
  The low-level `parseInput` and `parseInputAsync` helpers now return a lightweight document for read-only navigation. Code that uses `slimdom` mutation or serialization methods must parse the original XML separately. XML with a `DOCTYPE` or more than 1,024 levels of nesting is rejected.

### Patch Changes

- ad12a6e: CII-SR-282 now checks `BuyerTaxRepresentativeTradeParty`, like KoSIT's XSLT build, instead of the published EN 16931 Schematron's `SellerTaxRepresentativeTradeParty/ID`. Upstream rule files stay unmodified; corrections are listed in `src/schematron/errata.ts`.

## 0.1.0

### Minor Changes

- 42026d8: First release: EN 16931 / XRechnung validation (CII, UBL, ZUGFeRD / Factur-X PDF) without Java.

### Patch Changes

- Updated dependencies [42026d8]
  - @beleglint/rules@0.1.0
