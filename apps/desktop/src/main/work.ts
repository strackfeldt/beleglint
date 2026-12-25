// What the engine process does. Apart from engine.ts so that tests can run it without Electron.
import { createValidator, InputError, NoMatchingRuleSet, RuleSetNotFound, type RuleSet, type ValidateOptions } from "beleglint"
import { createInvoice, InvoiceInputError, InvoiceRejectedError, type InvoiceInput, type Profile } from "beleglint/create"
import type { CheckError, CheckResult, CreateResult, Draft, Syntax } from "../shared/types.ts"

const validator = createValidator()

const describe = (e: unknown): CheckError => {
  if (e instanceof NoMatchingRuleSet)
    return { kind: "NoMatchingRuleSet", ...(e.specificationId ? { specificationId: e.specificationId } : {}), ...(e.profile ? { profile: e.profile } : {}) }
  if (e instanceof RuleSetNotFound) return { kind: "RuleSetNotFound", requested: e.requested }
  return { kind: e instanceof InputError ? "InputError" : "other", message: e instanceof Error ? e.message : String(e) }
}

export const work = {
  validate: (input: string | Uint8Array, options: ValidateOptions): Promise<CheckResult> =>
    validator.validate(input, options).then(
      (report) => ({ ok: true, report }),
      (e) => ({ ok: false, error: describe(e) }),
    ),
  create: async (draft: Draft, syntax: Syntax, profile: Profile = "xrechnung"): Promise<CreateResult> => {
    try {
      // createInvoice checks the shape itself, so an incomplete draft is fine here.
      const { xml, totals, issues } = await createInvoice(draft as unknown as InvoiceInput, { syntax, profile, validator })
      return { status: "created", xml, totals, issues }
    } catch (e) {
      if (e instanceof InvoiceInputError || e instanceof InvoiceRejectedError) return { status: "rejected", message: e.message, issues: e.issues }
      return { status: "failed", message: e instanceof Error ? e.message : String(e) }
    }
  },
  ruleSets: (): Promise<ReadonlyArray<RuleSet>> => validator.ruleSets(),
}

export type Work = typeof work
