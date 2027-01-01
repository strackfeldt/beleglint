// Where rule data comes from, as plain Promise code without Effect: both entries (and both copies of
// Effect they may run on) share these. rule-files.ts adapts a source to the Effect service.
import { checkedLater, fun, recordOf, requireOptions, textOrBytes, wrongArgument } from "./arguments.ts"
import type { Manifest } from "./types.ts"

/**
 * Loads rule files, laid out like the @beleglint/rules package. Implement it to read them from your
 * own storage; a rejected promise fails validation with a `RuleFileError`.
 */
export interface RuleSource {
  /** The content of `manifest.json` (parsed JSON; its shape is checked). */
  readonly manifest: () => Promise<Manifest>
  /** A rule file by its path below `data/`, as used in the manifest. */
  readonly file: (path: string, signal?: AbortSignal) => Promise<Uint8Array>
}

export interface FromUrlOptions {
  /** Used instead of the global `fetch`, e.g. a Cloudflare static-assets binding. */
  readonly fetch?: (url: URL, init: { readonly signal?: AbortSignal }) => Promise<globalThis.Response>
}

/** Build a source from a function that reads files relative to the package root. */
export const fromReader = (read: (path: string, signal?: AbortSignal) => Promise<Uint8Array>): RuleSource => {
  const get = async (path: string, signal?: AbortSignal) => {
    try {
      return await read(path, signal)
    } catch (e) {
      throw new Error(`could not load ${path}: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
  return {
    manifest: async () => {
      const bytes = await get("manifest.json")
      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as Manifest
      } catch {
        throw new Error("manifest.json is not JSON")
      }
    },
    file: (path, signal) => get(`data/${path}`, signal),
  }
}

/** Rule files served over HTTP(S): `${baseUrl}/manifest.json` and `${baseUrl}/data/<path>`. */
export const fromUrl = (baseUrl: string | URL, options: FromUrlOptions = {}): RuleSource => {
  requireOptions("rulesFromUrl", options, { fetch: fun })
  if (typeof baseUrl !== "string" && Object.prototype.toString.call(baseUrl) !== "[object URL]") wrongArgument("rulesFromUrl", baseUrl, "the address as a string or URL")
  const base = new URL(String(baseUrl).replace(/\/?$/, "/"))
  return fromReader(async (path, signal) => {
    const url = new URL(path, base)
    const init = signal ? { signal } : {}
    const res = await (options.fetch ? options.fetch(url, init) : fetch(url, init))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  })
}

const FILES = "an object with the content of each rule file as text or a Uint8Array"
const anyRecord = recordOf("", checkedLater)
const contents = recordOf("", textOrBytes)

/** Rule files kept in memory: `files` maps data paths to content. */
export const fromMemory = (manifest: Manifest, files: Readonly<Record<string, string | Uint8Array>>): RuleSource => {
  if (!anyRecord.test(manifest)) wrongArgument("rulesFromMemory", manifest, "the manifest as an object")
  if (!anyRecord.test(files)) wrongArgument("rulesFromMemory", files, FILES)
  const wrong = contents.wrongIn!(files)
  if (wrong.length) wrongArgument("rulesFromMemory", wrong[0], FILES)
  return {
    manifest: async () => manifest,
    file: async (path) => {
      const f = files[path]
      if (f === undefined) throw new Error(`no such rule file: ${path}`)
      return typeof f === "string" ? new TextEncoder().encode(f) : f
    },
  }
}
