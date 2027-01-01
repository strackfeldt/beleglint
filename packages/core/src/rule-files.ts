// The Effect service that loads rule data, on top of a plain RuleSource.
import { Context, Effect, Layer } from "effect"
import { defaultRuleSource } from "#default-rules"
import { fun, having, wrongArgument } from "./arguments.ts"
import { RuleFileError } from "./errors.ts"
import { decodeManifest, type Manifest } from "./model.ts"
import * as Source from "./rule-source.ts"
import type { RuleSource } from "./rule-source.ts"

export interface Interface {
  /** The manifest describing the available rule sets. */
  readonly manifest: Effect.Effect<Manifest, RuleFileError>
  /** A rule file by its path relative to the data root (as used in the manifest). */
  readonly file: (path: string) => Effect.Effect<Uint8Array, RuleFileError>
}

export class Service extends Context.Service<Service, Interface>()("beleglint/RuleFiles") {}

const fail = (path: string) => (e: unknown) => new RuleFileError({ message: e instanceof Error ? e.message : String(e), path })

const ruleSource = having("", { manifest: fun, file: fun })

/** Adapt a Promise-based source; the manifest is checked against its schema. */
export const fromSource = (source: RuleSource): Interface => {
  if (!ruleSource.test(source)) wrongArgument("RuleFiles.fromSource", source, "an object with the functions manifest and file")
  return {
    manifest: Effect.tryPromise({ try: () => source.manifest(), catch: fail("manifest.json") }).pipe(
      Effect.flatMap((raw) => Effect.try({ try: () => decodeManifest(raw), catch: fail("manifest.json") })),
    ),
    file: (path) => Effect.tryPromise({ try: (signal) => source.file(path, signal), catch: fail(path) }),
  }
}

/** Rule files served over HTTP(S): `${baseUrl}/manifest.json` and `${baseUrl}/data/<path>`. */
export const fromUrl = (baseUrl: string | URL, options?: Source.FromUrlOptions): Interface => fromSource(Source.fromUrl(baseUrl, options))

/** Rule files kept in memory: `files` maps data paths to content. */
export const fromMemory = (manifest: Manifest, files: Readonly<Record<string, string | Uint8Array>>): Interface =>
  fromSource(Source.fromMemory(manifest, files))

/** The installed @beleglint/rules package (Node.js only). */
export const fromPackage = (): Interface => fromSource(defaultRuleSource())

export const layer = (impl: Interface) => Layer.succeed(Service, impl)

export * as RuleFiles from "./rule-files.ts"
