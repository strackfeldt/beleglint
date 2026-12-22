// Node, Bun, Deno: read the installed @beleglint/rules package.
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { fromReader, type RuleSource } from "./rule-source.ts"

export const defaultRuleSource = (): RuleSource => {
  const dir = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
  // Reading a file synchronously takes less time than a round trip through the thread pool.
  return fromReader(async (path) => new Uint8Array(readFileSync(join(dir, path))))
}

/** The images that scripts/images.ts puts next to the built files; there are none for the sources. */
export const defaultImage = (path: string): string | undefined => {
  try {
    return readFileSync(new URL(`./images/${imageName(path)}`, import.meta.url), "latin1")
  } catch {
    return undefined
  }
}

export const imageName = (path: string) => path.replace(/[^\w.-]/g, "_") + ".json"
