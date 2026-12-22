import { Effect } from "effect"
import type { ValidationError } from "../errors.ts"
import { Validator } from "../validator.ts"
import { build } from "./build.ts"
import { InvoiceInputError, InvoiceRejectedError } from "./errors.ts"
import type { CreatedInvoice, CreateOptions, InvoiceInput } from "./types.ts"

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
export const createInvoice = (
  input: InvoiceInput,
  options: Pick<CreateOptions, "syntax">,
): Effect.Effect<CreatedInvoice, InvoiceInputError | InvoiceRejectedError | ValidationError, Validator.Service> =>
  Effect.gen(function* () {
    const built = yield* attempt(() => build(input, options.syntax))
    const validator = yield* Validator.Service
    const report = yield* validator.validate(built.xml)
    return yield* attempt(() => built.finish(report))
  })
