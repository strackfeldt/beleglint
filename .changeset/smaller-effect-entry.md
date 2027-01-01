---
"beleglint": minor
---

**`beleglint/effect` no longer exports parts of the engine.** Checking, creating and reading invoices stay as they are, and so do `RuleFiles`, `calculateTotals`, `formatPath`, `extractInvoiceFromPdf`, `listAttachments` and the errors. The types of the main entry, such as `Report` and `RuleSet`, are now exported here, too.

Gone are `compileSchematron`, `runSchematron`, `compileRuleSet`, `runRuleSet`, `filesOf`, `inspect`, `selectRuleSet`, `pickVersion`, `ruleSetKey`, `parseInput`, `parseInputAsync`, `decodeXml`, `isPdf`, `PROFILES`, `SchematronCompileError` and `Model`, with their types. They could change with every version. For your own Schematron rules, use `customRuleSet`; for the type `Model.Report`, use `Report`. [The guide](https://beleglint.com/docs/effect#what-is-not-exported) says what replaces each of them.
