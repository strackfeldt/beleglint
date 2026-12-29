import { Effect } from "effect"
import { NoMatchingRuleSet, type ValidationError } from "../errors.ts"
import { Validator } from "../validator.ts"
import { requireOptions } from "../arguments.ts"
import { build, CREATE_OPTIONS, NO_LIMIT } from "./build.ts"
import { InvoiceInputError, InvoiceRejectedError } from "./errors.ts"
import { PEPPOL_BILLING } from "../unsupported.ts"
import type { CreatedInvoice, InputFor, Profile, ProfileOption, SyntaxOption } from "./types.ts"

/** Expected errors go to the error channel; anything else is a defect. */
const attempt = <A>(f: () => A): Effect.Effect<A, InvoiceInputError | InvoiceRejectedError> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(f())
    } catch (error) {
      if (error instanceof InvoiceInputError || error instanceof InvoiceRejectedError) return Effect.fail(error)
      throw error
    }
  })

/** Like `createInvoice` of beleglint/create, with the `Validator` service checking the result. */
export const createInvoice = <P extends Profile = "xrechnung">(
  input: InputFor<P>,
  options: SyntaxOption<P> & ProfileOption<P>,
): Effect.Effect<CreatedInvoice, InvoiceInputError | InvoiceRejectedError | ValidationError, Validator.Service> =>
  Effect.gen(function* () {
    const built = yield* attempt(() => {
      requireOptions<SyntaxOption & ProfileOption>("createInvoice", options as SyntaxOption & ProfileOption, { syntax: CREATE_OPTIONS.syntax, profile: CREATE_OPTIONS.profile })
      return build(input, options)
    })
    const validator = yield* Validator.Service
    const report = yield* validator.validate(built.xml, NO_LIMIT)
    const reason = built.unchecked(report)
    if (reason) return yield* new NoMatchingRuleSet({ message: reason.message, specificationId: PEPPOL_BILLING, ...(reason.advice ? { advice: reason.advice } : {}) })
    return yield* attempt(() => built.finish(report))
  })
