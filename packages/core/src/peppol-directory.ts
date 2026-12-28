// The files with OpenPeppol's rules in a directory of the user, for the command line and readPeppolRules. Only in Node.
import { createReadStream } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import { child } from "./paths.ts"
import { MAX_BYTES } from "./peppol-rules.ts"

/** Something is wrong with a file or directory itself. `isMissing`: there are no rules at all, so getting them would help. */
export class PathError extends Error {
  readonly path: string
  readonly isMissing: boolean
  constructor(path: string, message: string, isMissing = false) {
    super(message)
    this.path = path
    this.isMissing = isMissing
  }
}

export const missing = (e: NodeJS.ErrnoException) => {
  if (e.code !== "ENOENT") throw e
  return undefined
}

/** The content of a file, or undefined if it is too large. No more than that is read, whatever the file is. */
export const readRules = async (path: string): Promise<Buffer | undefined> => {
  const parts: Buffer[] = []
  for await (const part of createReadStream(path, { end: MAX_BYTES })) parts.push(part as Buffer) // up to and including that byte
  const all = Buffer.concat(parts)
  return all.length > MAX_BYTES ? undefined : all
}

interface File {
  readonly path: string
  readonly content: Buffer
}

/** The rule files in a directory, or the one that `path` is. */
export const readFiles = async (path: string): Promise<File[]> => {
  const info = await stat(path).catch(missing)
  if (!info) throw new PathError(path, `"${path}" does not exist`, true)
  const names = info.isDirectory() ? (await readdir(path)).filter((f) => /^PEPPOL-EN16931-UBL\b.*\.sch$/i.test(f)).sort().map((f) => child(path, f)) : [path]
  if (names.length === 0) throw new PathError(path, `no PEPPOL-EN16931-UBL.sch in "${path}"`, true)
  const files: File[] = []
  for (const name of names) {
    // A pipe might never end.
    if (!(await stat(name)).isFile()) throw new PathError(name, `"${name}" is not a regular file`)
    const content = await readRules(name)
    if (!content) throw new PathError(name, `"${name}" is too large to be the Peppol rules`)
    files.push({ path: name, content })
  }
  return files
}
