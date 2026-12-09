// Where rule data comes from: the @beleglint/rules package on disk (Node), a URL (browser, lazy
// per file), or memory (tests, custom rule sets).
import { Context, Effect, Layer, Schema } from "effect"
import { RuleFileError } from "./errors.ts"
import { Manifest } from "./model.ts"

export interface Interface {
  /** The manifest describing the available rule sets. */
  readonly manifest: Effect.Effect<Manifest, RuleFileError>
  /** A rule file by its path relative to the data root (as used in the manifest). */
  readonly file: (path: string) => Effect.Effect<Uint8Array, RuleFileError>
}

export class Service extends Context.Service<Service, Interface>()("beleglint/RuleFiles") {}

export const decodeManifest = (raw: unknown, where: string) =>
  Schema.decodeUnknownEffect(Manifest)(raw).pipe(
    Effect.mapError((e) => new RuleFileError({ message: `invalid manifest: ${e.message}`, path: where })),
  )

/** Rule files served over HTTP(S): `${baseUrl}/manifest.json` and `${baseUrl}/data/<path>`. */
export const fromUrl = (baseUrl: string | URL): Interface => {
  const base = new URL(String(baseUrl).replace(/\/?$/, "/"))
  const get = (rel: string) =>
    Effect.tryPromise({
      try: async (signal) => {
        const res = await fetch(new URL(rel, base), { signal })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return new Uint8Array(await res.arrayBuffer())
      },
      catch: (e) => new RuleFileError({ message: `could not load ${rel}: ${String(e)}`, path: rel }),
    })
  return {
    manifest: get("manifest.json").pipe(
      Effect.flatMap((b) =>
        Effect.try({
          try: () => JSON.parse(new TextDecoder().decode(b)) as unknown,
          catch: () => new RuleFileError({ message: "manifest.json is not JSON", path: "manifest.json" }),
        }),
      ),
      Effect.flatMap((raw) => decodeManifest(raw, "manifest.json")),
    ),
    file: (path) => get(`data/${path}`),
  }
}

/** Rule files kept in memory: `files` maps data paths to content. */
export const fromMemory = (manifest: Manifest, files: Readonly<Record<string, string | Uint8Array>>): Interface => ({
  manifest: Effect.succeed(manifest),
  file: (path) => {
    const f = files[path]
    return f === undefined
      ? Effect.fail(new RuleFileError({ message: `no such rule file: ${path}`, path }))
      : Effect.succeed(typeof f === "string" ? new TextEncoder().encode(f) : f)
  },
})

export const layer = (impl: Interface) => Layer.succeed(Service, impl)

export * as RuleFiles from "./rule-files.ts"
