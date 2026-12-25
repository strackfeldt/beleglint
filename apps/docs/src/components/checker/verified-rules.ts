import type { Manifest, RuleSource } from "beleglint"

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("")

/**
 * Passes on only rule files with the checksum from the manifest. A page that is open during a deployment, or a
 * cache, can get another version of a file or a different file. Other rules would run without an error and could
 * call an invalid invoice valid.
 */
export const verifiedRules = (source: RuleSource): RuleSource => {
  let manifest: Promise<Manifest> | undefined
  const load = () => {
    const loading = (manifest ??= source.manifest())
    loading.catch(() => manifest === loading && (manifest = undefined))
    return loading
  }
  return {
    manifest: load,
    file: async (path, signal) => {
      const [{ files }, bytes] = await Promise.all([load(), source.file(path, signal)])
      const actual = hex(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))
      if (actual !== files.find((f) => f.path === path)?.sha256) throw new Error(`${path} is not the version that belongs to these rules`)
      return bytes
    },
  }
}
