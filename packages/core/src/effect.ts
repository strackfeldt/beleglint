// Effect-native API: provide `Validator.layer()` with a `RuleFiles` layer and use `Validator.Service`.
// Everything exported here is public. What only the tools of this repository need is in internals.ts.
import "./eager.ts"
export { Validator } from "./validator.ts"
export { RuleFiles } from "./rule-files.ts"
export * from "./errors.ts"
// The same types as in the main entry.
export type { Advice } from "./advice.ts"
export type { CustomRuleSet, DocumentInfo, EngineProblem, Finding, Input, Manifest, Report, RuleSet, Severity, StepReport, Syntax, ValidateOptions } from "./types.ts"
// The files in a PDF, without checking or reading the invoice.
export { extractInvoiceFromPdf, listAttachments, type Attachment } from "./pdf/extract.ts"
// Creating invoices. The types are those of beleglint/create.
export { createInvoice } from "./create/effect.ts"
export { calculateTotals } from "./create/build.ts"
export { formatPath, InvoiceInputError, InvoiceRejectedError } from "./create/errors.ts"
export type { CoreInvoiceInput, CreatedInvoice, InvoiceInput, InvoiceIssue, InvoiceTotals, PeppolInvoiceInput } from "./create/types.ts"
// Reading invoices. The types are those of beleglint/read.
export { readInvoice } from "./read/effect.ts"
export type { ReadResult, ReceivedInvoice, StatedTotals, UnmappedContent } from "./read/types.ts"
