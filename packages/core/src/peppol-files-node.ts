// Node, Bun, Deno: the rules of OpenPeppol from files the user has.
import { requireName } from "./arguments.ts"
import { PathError, readFiles } from "./peppol-directory.ts"
import { peppolRules } from "./peppol-rules.ts"
import { publicError, RuleFileError } from "./public-errors.ts"
import type { CustomRuleSet } from "./types.ts"

/**
 * Reads the rules from a directory with OpenPeppol's files, as `npx beleglint --peppol <directory> --download` saves
 * them, or from one file, and returns them like `peppolRules`. Downloads nothing. Only in Node.js, Bun and Deno.
 *
 * Rejects with a `RuleFileError` that names the file or directory if there are no rules or they cannot be used.
 */
export const readPeppolRules = async (path: string): Promise<CustomRuleSet[]> => {
  requireName("readPeppolRules", path, "the path of a directory or file")
  let at = path
  try {
    const files = await readFiles(path)
    // One by one first, so that the error can name the file.
    for (const file of files) {
      at = file.path
      await peppolRules(file.content)
    }
    at = path
    return await peppolRules(files.map((f) => f.content))
  } catch (e) {
    if (e instanceof PathError) throw publicError("RuleFileError", e.message, { path: e.path })
    const { message, code, path: unreadable = at } = e as NodeJS.ErrnoException
    // What Node says about a file names it already.
    if (e instanceof RuleFileError || code === undefined) throw publicError("RuleFileError", `"${at}": ${message}`, { path: at })
    throw publicError("RuleFileError", message, { path: unreadable })
  }
}
