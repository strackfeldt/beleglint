// Effect-native API: provide `Validator.layer()` with a `RuleFiles` layer and use `Validator.Service`.
import "./eager.ts"
export { Validator } from "./validator.ts"
export { RuleFiles } from "./rule-files.ts"
export * from "./errors.ts"
export type { Advice } from "./advice.ts"
export * as Model from "./model.ts"
export type { Input } from "./input.ts"
// Low-level functions for parsing documents and compiling or running rules directly.
export { compileSchematron, SchematronCompileError, type CompiledSchematron } from "./schematron/compile.ts"
export { runSchematron, type SchematronFinding, type SchematronResult, type RunHooks } from "./schematron/run.ts"
export { compileRuleSet, runRuleSet, filesOf, type CompiledRuleSet } from "./engine.ts"
export { inspect, selectRuleSet, pickVersion, ruleSetKey, PROFILES } from "./select.ts"
export { parseInput, parseInputAsync, decodeXml } from "./input.ts"
export { extractInvoiceFromPdf, listAttachments, isPdf, type Attachment } from "./pdf/extract.ts"
// Creating invoices. The types are those of beleglint/create.
export { createInvoice } from "./create/effect.ts"
export { calculateTotals } from "./create/build.ts"
export { formatPath, InvoiceInputError, InvoiceRejectedError } from "./create/errors.ts"
export type { CoreInvoiceInput, CreatedInvoice, InvoiceInput, InvoiceIssue, InvoiceTotals, PeppolInvoiceInput } from "./create/types.ts"
// Reading invoices. The types are those of beleglint/read.
export { readInvoice } from "./read/effect.ts"
export type { ReadResult, ReceivedInvoice, StatedTotals, UnmappedContent } from "./read/types.ts"
