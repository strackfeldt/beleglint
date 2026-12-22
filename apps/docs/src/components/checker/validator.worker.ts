// Validation runs here, off the main thread. Rule files are fetched lazily from /rules/ — only
// the files of the rule set a document needs — and compiled rule sets stay cached in the worker.
import { createValidator, rulesFromUrl, type Report, type RuleSet, type ValidateOptions } from "beleglint"

export type Request =
  | { readonly id: number; readonly kind: "validate"; readonly bytes: Uint8Array; readonly options: ValidateOptions }
  | { readonly id: number; readonly kind: "ruleSets" }

export type Response =
  | { readonly id: number; readonly ok: true; readonly report: Report }
  | { readonly id: number; readonly ok: true; readonly ruleSets: ReadonlyArray<RuleSet>; readonly syncedAt: string }
  | { readonly id: number; readonly ok: false; readonly error: string }

/** Sent once, when requests can be received. */
export interface Ready {
  readonly ready: true
}

const validator = createValidator({ rules: rulesFromUrl(new URL("/rules/", self.location.origin).href) })

const describeError = (e: unknown): string => {
  if (e && typeof e === "object") {
    const o = e as { _tag?: string; message?: string; reason?: string; requested?: string; specificationId?: string; profile?: string }
    if (o._tag?.endsWith("NoMatchingRuleSet"))
      return `No rule set matches this document${o.specificationId ? ` (specification identifier “${o.specificationId}”${o.profile ? `, ${o.profile}` : ""})` : ""}. Choose one manually.`
    if (o._tag?.endsWith("RuleSetNotFound")) return `Unknown rule set “${o.requested}”.`
    if (o.message || o.reason) return String(o.message ?? o.reason)
  }
  return String(e)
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
