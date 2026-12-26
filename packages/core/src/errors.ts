import { Schema } from "effect"
import type { Advice } from "./advice.ts"

/** See `Advice`. */
const advice = Schema.optionalKey(Schema.Struct({ code: Schema.Literals(["raise-max-tags", "peppol-rules", "own-pdf", "other-fonts"] satisfies Advice["code"][]), problem: Schema.String }))

/** The input is neither well-formed XML nor a PDF with an embedded invoice, or the PDF takes up too much memory. */
export class InputError extends Schema.TaggedError<InputError>()("beleglint/InputError", {
  message: Schema.String,
  advice,
}) {}

/** No rule set matches the document (unknown specification identifier / syntax). */
export class NoMatchingRuleSet extends Schema.TaggedError<NoMatchingRuleSet>()("beleglint/NoMatchingRuleSet", {
  message: Schema.String,
  specificationId: Schema.optionalKey(Schema.String),
  profile: Schema.optionalKey(Schema.String),
  advice,
}) {}

/** A rule set requested by id/version does not exist. */
export class RuleSetNotFound extends Schema.TaggedError<RuleSetNotFound>()("beleglint/RuleSetNotFound", {
  message: Schema.String,
  requested: Schema.String,
}) {}

/** A rule file could not be loaded. */
export class RuleFileError extends Schema.TaggedError<RuleFileError>()("beleglint/RuleFileError", {
  message: Schema.String,
  path: Schema.String,
}) {}

/** A rule set could not be compiled (unsupported Schematron, broken XSD, changed native function). */
export class RuleSetCompileError extends Schema.TaggedError<RuleSetCompileError>()("beleglint/RuleSetCompileError", {
  message: Schema.String,
  ruleSet: Schema.String,
}) {}

export type ValidationError = InputError | NoMatchingRuleSet | RuleSetNotFound | RuleFileError | RuleSetCompileError
