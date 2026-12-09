// Node-only rule file sources.
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { RuleFileError } from "./errors.ts"
import { decodeManifest, type Interface } from "./rule-files.ts"

/** Rule files from a directory laid out like @beleglint/rules (manifest.json + data/). */
export const fromDirectory = (dir: string): Interface => {
  const read = (rel: string) =>
    Effect.tryPromise({
      try: async () => new Uint8Array(await readFile(join(dir, rel))),
      catch: (e) => new RuleFileError({ message: `could not read ${rel}: ${String(e)}`, path: rel }),
    })
  return {
    manifest: read("manifest.json").pipe(
      Effect.flatMap((b) =>
        Effect.try({
          try: () => JSON.parse(new TextDecoder().decode(b)) as unknown,
          catch: () => new RuleFileError({ message: "manifest.json is not JSON", path: "manifest.json" }),
        }),
      ),
      Effect.flatMap((raw) => decodeManifest(raw, "manifest.json")),
    ),
    file: (path) => read(`data/${path}`),
  }
}

/** The installed @beleglint/rules package. */
export const fromRulesPackage = (): Interface =>
  fromDirectory(dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json"))))
