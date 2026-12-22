// The error classes as the Promise API exposes them: usable with `instanceof` and `_tag`, without
// Effect in their types. Users catch these errors; they do not construct them.
import * as Errors from "./errors.ts"

interface Tagged<Tag extends string> extends Error {
  readonly _tag: `beleglint/${Tag}`
}
type ErrorClass<E> = abstract new (...args: never) => E

/** The input is neither well-formed XML nor a PDF with an embedded invoice. */
export interface InputError extends Tagged<"InputError"> {}
export const InputError: ErrorClass<InputError> = Errors.InputError

/** No rule set matches the document (unknown specification identifier / syntax). */
export interface NoMatchingRuleSet extends Tagged<"NoMatchingRuleSet"> {
  readonly specificationId?: string
  readonly profile?: string
}
export const NoMatchingRuleSet: ErrorClass<NoMatchingRuleSet> = Errors.NoMatchingRuleSet

/** A rule set requested by id/version does not exist. */
export interface RuleSetNotFound extends Tagged<"RuleSetNotFound"> {
  readonly requested: string
}
export const RuleSetNotFound: ErrorClass<RuleSetNotFound> = Errors.RuleSetNotFound

/** A rule file could not be loaded. */
export interface RuleFileError extends Tagged<"RuleFileError"> {
  readonly path: string
}
export const RuleFileError: ErrorClass<RuleFileError> = Errors.RuleFileError

/** A rule set could not be compiled (unsupported Schematron, broken XSD, changed native function). */
export interface RuleSetCompileError extends Tagged<"RuleSetCompileError"> {
  readonly ruleSet: string
}
export const RuleSetCompileError: ErrorClass<RuleSetCompileError> = Errors.RuleSetCompileError

export type ValidationError = InputError | NoMatchingRuleSet | RuleSetNotFound | RuleFileError | RuleSetCompileError
