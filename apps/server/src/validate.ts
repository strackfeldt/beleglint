// Checking an invoice, as /v1/validate does. Also used by the hosted API (apps/api), which runs on Cloudflare:
// nothing here may need Node.
import { type Advice, type BeleglintValidator, InputError, NoMatchingRuleSet, type Report, RuleSetNotFound, type ValidateOptions } from "beleglint"
import { ApiError } from "./errors.ts"

/** What beleglint advises is for programmers: its options and functions. `advice` replaces it, for those who send requests. */
export const messagesWith =
  (advice: Readonly<Record<Advice["code"], string>>) =>
  (e: Error & { readonly advice?: Advice }): string =>
    e.advice ? e.advice.problem + advice[e.advice.code] : e.message

// A misspelt option must not be ignored: the invoice would be checked with other rules than asked for.
export const only = (given: Iterable<string>, known: ReadonlyArray<string>, what: string) => {
  const seen = new Set<string>()
  for (const name of given) {
    if (!known.includes(name)) throw new ApiError("bad-request", `Unknown ${what} ${JSON.stringify(name)}. Known: ${known.join(", ")}.`)
    if (seen.has(name)) throw new ApiError("bad-request", `The ${what} "${name}" is given twice.`)
    seen.add(name)
  }
}

const isDate = (text: string) => /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

export const validateWith =
  (validator: BeleglintValidator, messageOf: ReturnType<typeof messagesWith>) =>
  async (body: Uint8Array, query: URLSearchParams): Promise<Report> => {
    only(query.keys(), ["ruleSet", "date"], "query parameter")
    const ruleSet = query.get("ruleSet")
    const date = query.get("date")
    if (ruleSet === "") throw new ApiError("bad-request", "ruleSet is empty.")
    if (date !== null && !isDate(date)) throw new ApiError("bad-request", "date must be a date like 2026-12-31.")
    const options: ValidateOptions = { ...(ruleSet === null ? {} : { ruleSet }), ...(date === null ? {} : { date }) }
    try {
      return await validator.validate(body, options)
    } catch (e) {
      if (e instanceof InputError) throw new ApiError("not-an-invoice", messageOf(e))
      if (e instanceof RuleSetNotFound) throw new ApiError("unknown-rule-set", `${e.message}. Available: ${(await validator.ruleSets()).map((r) => `${r.id}@${r.version}`).join(", ")}`)
      if (e instanceof NoMatchingRuleSet)
        throw new ApiError("no-matching-rules", messageOf(e), { ...(e.specificationId ? { specificationId: e.specificationId } : {}), ...(e.profile ? { profile: e.profile } : {}) })
      throw e
    }
  }
