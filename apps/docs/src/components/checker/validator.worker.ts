// Validation runs here, off the main thread. Rule files are fetched lazily from /rules/ — only
// the files of the rule set a document needs — and compiled rule sets stay cached in the worker.
import { createValidator, InputError, NoMatchingRuleSet, RuleSetNotFound, rulesFromUrl, type Report, type RuleSet, type ValidateOptions } from "beleglint"

export type Request =
  | { readonly id: number; readonly kind: "validate"; readonly bytes: Uint8Array; readonly options: ValidateOptions }
  | { readonly id: number; readonly kind: "ruleSets" }

export type Response =
  | { readonly id: number; readonly ok: true; readonly report: Report }
  | { readonly id: number; readonly ok: true; readonly ruleSets: ReadonlyArray<RuleSet>; readonly syncedAt: string }
  | { readonly id: number; readonly ok: false; readonly error: CheckError }

/** Why nothing could be checked; text.ts has the words for it. */
export type CheckError =
  | { readonly kind: "start" }
  | { readonly kind: "NoMatchingRuleSet"; readonly specificationId?: string; readonly profile?: string }
  | { readonly kind: "RuleSetNotFound"; readonly requested: string }
  | { readonly kind: "InputError" | "other"; readonly message: string }

/** Sent once, when requests can be received. */
export interface Ready {
  readonly ready: true
}

const validator = createValidator({ rules: rulesFromUrl(new URL("/rules/", self.location.origin).href) })

const describeError = (e: unknown): CheckError => {
  if (e instanceof NoMatchingRuleSet)
    return { kind: "NoMatchingRuleSet", ...(e.specificationId ? { specificationId: e.specificationId } : {}), ...(e.profile ? { profile: e.profile } : {}) }
  if (e instanceof RuleSetNotFound) return { kind: "RuleSetNotFound", requested: e.requested }
  return { kind: e instanceof InputError ? "InputError" : "other", message: e instanceof Error ? e.message : String(e) }
}

self.onmessage = async (ev: MessageEvent<Request>) => {
  const req = ev.data
  try {
    if (req.kind === "ruleSets") {
      const [ruleSets, manifest] = await Promise.all([validator.ruleSets(), validator.manifest()])
      post({ id: req.id, ok: true, ruleSets, syncedAt: manifest.syncedAt })
    } else post({ id: req.id, ok: true, report: await validator.validate(req.bytes, req.options) })
  } catch (e) {
    post({ id: req.id, ok: false, error: describeError(e) })
  }
}

const post = (r: Response | Ready) => (self as unknown as Worker).postMessage(r)
// Bundlers may load this code after the worker has started; messages sent before now are lost.
post({ ready: true })
