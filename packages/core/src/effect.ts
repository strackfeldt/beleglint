// Effect-native API: provide `Validator.layer()` with a `RuleFiles` layer and use `Validator.Service`.
export { Validator } from "./validator.ts"
export { RuleFiles } from "./rule-files.ts"
export * from "./errors.ts"
export * as Model from "./model.ts"
export type { Input } from "./input.ts"
// Pure building blocks (no Effect): compile/run a Schematron or a rule set directly.
export { compileSchematron, SchematronCompileError, type CompiledSchematron } from "./schematron/compile.ts"
export { runSchematron, type SchematronFinding, type SchematronResult, type RunHooks } from "./schematron/run.ts"
export { compileRuleSet, runRuleSet, filesOf, type CompiledRuleSet } from "./engine.ts"
export { inspect, selectRuleSet, pickVersion, ruleSetKey, PROFILES } from "./select.ts"
export { parseInput, parseInputAsync, decodeXml } from "./input.ts"
export { extractInvoiceFromPdf, listAttachments, isPdf, type Attachment } from "./pdf/extract.ts"
