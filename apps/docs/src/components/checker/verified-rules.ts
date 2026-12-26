import type { Manifest, RuleSet, RuleSource } from "beleglint"

/** Message of the error for a manifest that is newer than this code. */
export const OUTDATED = "this page is older than the rules"

type Fields<T> = Readonly<Record<keyof T, true>>
type Step<Kind> = Extract<RuleSet["steps"][number], { readonly kind: Kind }>
const ruleSetFields: Fields<RuleSet> = {
  id: true, version: true, title: true, syntax: true, match: true, spec: true, validFrom: true, validUntil: true, releasedAt: true,
  steps: true, severityOverrides: true, origin: true, kositComparable: true,
}
const matchFields: Fields<RuleSet["match"]> = { xpath: true, namespaces: true }
const stepFields: { readonly [K in RuleSet["steps"][number]["kind"]]: Fields<Step<K>> } = {
  xsd: { kind: true, name: true, schema: true, files: true },
  schematron: { kind: true, name: true, file: true, includes: true, phase: true },
}
const onlyHas = (value: object, fields: object | undefined) => fields !== undefined && Object.keys(value).every((key) => Object.hasOwn(fields, key))

/**
 * A page that is still open gets the manifest of a newer deployment. beleglint ignores fields it does not know,
 * but they could change what a rule set checks.
 * The file has the rule sets of the ZUGFeRD publishers in a list of their own; the type only knows the joined list.
 */
const isUnderstood = ({ ruleSets, publisherRuleSets = [] }: Manifest & { readonly publisherRuleSets?: Manifest["ruleSets"] }) =>
  Array.isArray(publisherRuleSets) &&
  [...ruleSets, ...publisherRuleSets].every((r: RuleSet) => onlyHas(r, ruleSetFields) && onlyHas(r.match, matchFields) && r.steps.every((step) => onlyHas(step, Object.hasOwn(stepFields, step.kind) ? stepFields[step.kind] : undefined)))

/** Browsers only offer checksums on pages with a secure connection (HTTPS or localhost). */
export const canVerify = () => globalThis.crypto?.subtle !== undefined

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("")

/**
 * Passes on only rule files with the checksum from the manifest. A page that is open during a deployment, or a
 * cache, can get another version of a file or a different file. Other rules would run without an error and could
 * call an invalid invoice valid.
 *
 * `reload` gets a file that does not match once more, past the browser's cache.
 */
export const verifiedRules = (source: RuleSource, reload: RuleSource["file"]): RuleSource => {
  let manifest: Promise<Manifest> | undefined
  const load = () => {
    const loading = (manifest ??= source.manifest().then((m) => {
      if (!isUnderstood(m)) throw new Error(OUTDATED)
      return m
    }))
    loading.catch(() => manifest === loading && (manifest = undefined))
    return loading
  }
  return {
    manifest: load,
    file: async (path, signal) => {
      const [{ files }, bytes] = await Promise.all([load(), source.file(path, signal)])
      const expected = files.find((f) => f.path === path)?.sha256
      const matches = async (b: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", new Uint8Array(b))) === expected
      if (await matches(bytes)) return bytes
      const again = await reload(path, signal)
      if (await matches(again)) return again
      throw new Error(`${path} is not the version that belongs to these rules`)
    },
  }
}
