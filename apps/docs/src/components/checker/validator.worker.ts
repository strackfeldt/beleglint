// Validation runs here, off the main thread. Rule files are fetched lazily from /rules/ — only
// the files of the rule set a document needs — and compiled rule sets stay cached in the worker.
import { createValidator, InputError, NoMatchingRuleSet, RuleFileError, RuleSetCompileError, RuleSetNotFound, rulesFromUrl, type Report, type RuleSet, type ValidateOptions } from "beleglint"
import { bySeverity } from "./severity"
import { canVerify, OUTDATED, verifiedRules } from "./verified-rules"

export type Request =
  | { readonly id: number; readonly kind: "validate"; readonly bytes: Uint8Array; readonly options: ValidateOptions; readonly maxFindings?: number }
  | { readonly id: number; readonly kind: "ruleSets" }

export type Response =
  | { readonly id: number; readonly ok: true; readonly report: Report }
  | { readonly id: number; readonly ok: true; readonly ruleSets: ReadonlyArray<RuleSet>; readonly syncedAt: string }
  | { readonly id: number; readonly ok: false; readonly error: CheckError }

/** Why nothing could be checked; text.ts has the words for it. */
export type CheckError =
  /** The worker never started. */
  | { readonly kind: "start" }
  /** It started, but has crashed since. */
  | { readonly kind: "crash" }
  /** It was stopped before it answered. */
  | { readonly kind: "cancelled" }
  /** The rules cannot be verified without a secure connection. */
  | { readonly kind: "insecure" }
  /** The rules are from a newer deployment than this page. */
  | { readonly kind: "outdated" }
  | { readonly kind: "NoMatchingRuleSet"; readonly specificationId?: string; readonly profile?: string }
  | { readonly kind: "RuleSetNotFound"; readonly requested: string }
  | { readonly kind: "InputError" | "rules" | "other"; readonly message: string }

/** Sent once, when requests can be received. */
export interface Ready {
  readonly ready: true
}

/** A rule file that takes longer counts as not loaded; otherwise a stalled connection would look like a slow check. */
const LOAD_LIMIT_MS = 60_000

const rulesWith = (cache: RequestCache) =>
  rulesFromUrl(new URL("/rules/", self.location.origin).href, {
    fetch: (url, init) => fetch(url, { ...init, cache, signal: AbortSignal.any([AbortSignal.timeout(LOAD_LIMIT_MS), ...(init?.signal ? [init.signal] : [])]) }),
  })

const validator = createValidator({
  // vercel.json lets browsers keep rule files for a while. The manifest is always asked for: an old one would
  // not match the files of a new deployment, and trying again would not help.
  rules: verifiedRules({ manifest: rulesWith("no-cache").manifest, file: rulesWith("default").file }, rulesWith("reload").file),
})

const describeError = (e: unknown): CheckError => {
  if (e instanceof NoMatchingRuleSet)
    return { kind: "NoMatchingRuleSet", ...(e.specificationId ? { specificationId: short(e.specificationId) } : {}), ...(e.profile ? { profile: e.profile } : {}) }
  if (e instanceof RuleSetNotFound) return { kind: "RuleSetNotFound", requested: e.requested }
  if (e instanceof RuleFileError && e.message === OUTDATED) return { kind: "outdated" }
  // Rules that do not compile were not delivered correctly, for example by a proxy that answers with a page of its own.
  const rules = e instanceof RuleFileError || e instanceof RuleSetCompileError
  return { kind: e instanceof InputError ? "InputError" : rules ? "rules" : "other", message: short(e instanceof Error ? e.message : String(e)) }
}

/** A long text from a file, cut to what a person would read. */
const short = (s: string) => (s.length > 2000 ? `${s.slice(0, 2000)}…` : s)

/** Keeps the most severe findings, so that hundreds of reports fit into memory. `counts` still has all of them. */
const trim = (report: Report, max: number): Report => ({
  ...report,
  problems: report.problems.slice(0, max),
  findings: report.findings
    .toSorted(bySeverity)
    .slice(0, max)
    .map((f) => ({ ...f, message: short(f.message), ...(f.location ? { location: short(f.location) } : {}) })),
  document: {
    ...report.document,
    ...(report.document.specificationId ? { specificationId: short(report.document.specificationId) } : {}),
    ...(report.document.attachment ? { attachment: short(report.document.attachment) } : {}),
  },
})

self.onmessage = async (ev: MessageEvent<Request>) => {
  const req = ev.data
  if (!canVerify()) return post({ id: req.id, ok: false, error: { kind: "insecure" } })
  try {
    if (req.kind === "ruleSets") {
      const [ruleSets, manifest] = await Promise.all([validator.ruleSets(), validator.manifest()])
      post({ id: req.id, ok: true, ruleSets, syncedAt: manifest.syncedAt })
    } else {
      const report = await validator.validate(req.bytes, req.options)
      post({ id: req.id, ok: true, report: req.maxFindings === undefined ? report : trim(report, req.maxFindings) })
    }
  } catch (e) {
    post({ id: req.id, ok: false, error: describeError(e) })
  }
}

const post = (r: Response | Ready) => (self as unknown as Worker).postMessage(r)
// Bundlers may load this code after the worker has started; messages sent before now are lost.
post({ ready: true })
