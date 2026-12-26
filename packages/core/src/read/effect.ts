import { Effect } from "effect"
import { InputError } from "../errors.ts"
import type { Input } from "../types.ts"
import { read } from "./read.ts"
import type { ReadOptions, ReadResult } from "./types.ts"

/** Like `readInvoice` of beleglint/read. */
export const readInvoice = (input: Input, options: ReadOptions = {}): Effect.Effect<ReadResult, InputError> =>
  Effect.promise(() => read(input, options)).pipe(Effect.flatMap((result) => (result.ok ? Effect.succeed(result.value) : Effect.fail(new InputError({ message: result.error, ...(result.advice ? { advice: result.advice } : {}) })))))
