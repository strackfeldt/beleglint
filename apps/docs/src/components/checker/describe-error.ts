import { InputError, NoMatchingRuleSet, RuleFileError, RuleSetCompileError, RuleSetNotFound } from "beleglint"
import type { CheckError } from "./validator.worker.ts"
import { OUTDATED } from "./verified-rules.ts"

export const describeError = (e: unknown): CheckError => {
  // Next.js throws this when a part of the validator that is only loaded for some files does not arrive.
  if (e instanceof Error && e.name === "ChunkLoadError") return { kind: "start" }
  if (e instanceof NoMatchingRuleSet)
    return { kind: "NoMatchingRuleSet", ...(e.specificationId ? { specificationId: short(e.specificationId) } : {}), ...(e.profile ? { profile: e.profile } : {}) }
  if (e instanceof RuleSetNotFound) return { kind: "RuleSetNotFound", requested: e.requested }
  if (e instanceof RuleFileError && e.message === OUTDATED) return { kind: "outdated" }
  // Rules that do not compile were not delivered correctly, for example by a proxy that answers with a page of its own.
  const rules = e instanceof RuleFileError || e instanceof RuleSetCompileError
  return { kind: e instanceof InputError ? "InputError" : rules ? "rules" : "other", message: short(e instanceof Error ? e.message : String(e)) }
}

/** A long text from a file, cut to what a person would read. */
export const short = (s: string) => (s.length > 2000 ? `${s.slice(0, 2000)}…` : s)
