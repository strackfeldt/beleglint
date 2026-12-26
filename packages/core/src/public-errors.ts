// The error classes as the Promise API exposes them: usable with `instanceof` and `_tag`, without
// Effect. Users catch these errors; they do not construct them.
import type { Advice } from "./advice.ts"
import type { Failure, FailureKind } from "./core.ts"

interface Tagged<Tag extends string> extends Error {
  readonly _tag: `beleglint/${Tag}`
}
type ErrorClass<E> = abstract new (...args: never) => E

const errorClass = <E extends Tagged<FailureKind>>(kind: FailureKind) => {
  const tag = `beleglint/${kind}`
  class TaggedError extends Error {
    readonly _tag = tag
    constructor(message: string, fields: object) {
      super(message)
      Object.assign(this, fields)
    }
    toJSON() {
      const { _tag, message, ...fields } = this
      return { _tag, message: this.message, ...fields }
    }
  }
  Object.defineProperty(TaggedError, "name", { value: kind })
  Object.defineProperty(TaggedError.prototype, "name", { value: tag, configurable: true, writable: true })
  return TaggedError as unknown as ErrorClass<E>
}

/** The input is neither well-formed XML nor a PDF with an embedded invoice, or the PDF takes up too much memory. */
export interface InputError extends Tagged<"InputError"> {
  /** If the message says what to do with this package. */
  readonly advice?: Advice
}
export const InputError = errorClass<InputError>("InputError")

/** No rule set matches the document (unknown specification identifier / syntax). */
export interface NoMatchingRuleSet extends Tagged<"NoMatchingRuleSet"> {
  readonly specificationId?: string
  readonly profile?: string
  /** If the message says what to do with this package. */
  readonly advice?: Advice
}
export const NoMatchingRuleSet = errorClass<NoMatchingRuleSet>("NoMatchingRuleSet")

/** A rule set requested by id/version does not exist. */
export interface RuleSetNotFound extends Tagged<"RuleSetNotFound"> {
  readonly requested: string
}
export const RuleSetNotFound = errorClass<RuleSetNotFound>("RuleSetNotFound")

/** A rule file could not be loaded. */
export interface RuleFileError extends Tagged<"RuleFileError"> {
  readonly path: string
}
export const RuleFileError = errorClass<RuleFileError>("RuleFileError")

/** A rule set could not be compiled (unsupported Schematron, broken XSD, changed native function). */
export interface RuleSetCompileError extends Tagged<"RuleSetCompileError"> {
  readonly ruleSet: string
}
export const RuleSetCompileError = errorClass<RuleSetCompileError>("RuleSetCompileError")

export type ValidationError = InputError | NoMatchingRuleSet | RuleSetNotFound | RuleFileError | RuleSetCompileError

const classes = { InputError, NoMatchingRuleSet, RuleSetNotFound, RuleFileError, RuleSetCompileError }

export const publicError = (error: FailureKind, message: string, fields: Failure["fields"]): ValidationError =>
  new (classes[error] as unknown as new (message: string, fields: object) => ValidationError)(message, fields)

export const toPublicError = ({ error, message, fields }: Failure): ValidationError => publicError(error, message, fields)
