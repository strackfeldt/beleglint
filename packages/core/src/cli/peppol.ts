// The option --peppol. The rules are the user's files; they are downloaded only with --download.
import { createReadStream } from "node:fs"
import { lstat, mkdir, readdir, stat } from "node:fs/promises"
import { resolve, sep } from "node:path"
import { isVersion, loadPeppolFiles, MAX_BYTES, peppolRules, PEPPOL_VERSIONS, type LoadPeppolRulesOptions, type PeppolVersion } from "../peppol-rules.ts"
import type { CustomRuleSet } from "../types.ts"
import { child, clean, writeTarget } from "./output.ts"

/** A problem with the options, reported like any other wrong usage. */
export class UsageError extends Error {}

const missing = (e: NodeJS.ErrnoException) => {
  if (e.code !== "ENOENT") throw e
  return undefined
}

/** The content of a file, or undefined if it is too large. No more than that is read, whatever the file is. */
const readRules = async (path: string): Promise<Buffer | undefined> => {
  const parts: Buffer[] = []
  for await (const part of createReadStream(path, { end: MAX_BYTES })) parts.push(part as Buffer) // up to and including that byte
  const all = Buffer.concat(parts)
  return all.length > MAX_BYTES ? undefined : all
}

/** `path` is a symbolic link to something that does not exist. With a separator at the end, only the target would be looked at. */
const isDangling = async (given: string, path = given.replace(sep === "/" ? /(?<=.)\/+$/ : /(?<=.)[\\/]+$/, "")) => !(await stat(path).catch(missing)) && (await lstat(path).catch(missing)) !== undefined

/** Saves OpenPeppol's rules in a directory and says so. Nothing is written before all of them are there with the right checksum. */
export const savePeppolRules = async (dir: string, versions: ReadonlyArray<PeppolVersion> = PEPPOL_VERSIONS, options: LoadPeppolRulesOptions = {}): Promise<string> => {
  if (await isDangling(dir)) throw new UsageError(`"${dir}" is a link that leads nowhere. Delete it, or use another directory`)
  if ((await stat(dir).catch(missing))?.isDirectory() === false) throw new UsageError(`--download needs a directory, and "${dir}" is a file`)
  const wanted: Array<{ path: string; version: PeppolVersion }> = []
  for (const version of versions) {
    const path = child(dir, `PEPPOL-EN16931-UBL-${version.version}.sch`)
    if (await isDangling(path)) throw new UsageError(`"${path}" is a link that leads nowhere. Delete it, or use another directory`)
    const info = await stat(path).catch(missing)
    const found = info?.isFile() ? await readRules(path) : undefined
    if (!info) wanted.push({ path, version })
    else if (!found || !(await isVersion(version, found))) throw new UsageError(`"${path}" is there already, but was changed. Delete it, or use another directory`)
  }
  if (wanted.length === 0) return `The Peppol rules in ${clean(resolve(dir))} are complete, so nothing was downloaded\n`
  const files = await loadPeppolFiles(wanted.map(({ version }) => version), options)
  await mkdir(dir, { recursive: true })
  for (const [i, { path }] of wanted.entries()) await writeTarget(path, new TextDecoder().decode(files[i]), false)
  return `Saved the Peppol rules ${wanted.map(({ version }) => version.version).join(" and ")} of OpenPeppol in ${clean(resolve(dir))}\n`
}

/** The rules in a file or directory. */
export const peppolRuleSets = async (path: string): Promise<CustomRuleSet[]> => {
  const info = await stat(path).catch(missing)
  if (!info) throw new UsageError(`"${path}" does not exist. Add --download to get the rules from OpenPeppol and save them there`)
  const names = info.isDirectory() ? (await readdir(path)).filter((f) => /^PEPPOL-EN16931-UBL\b.*\.sch$/i.test(f)).sort().map((f) => child(path, f)) : [path]
  if (names.length === 0) throw new UsageError(`no PEPPOL-EN16931-UBL.sch in "${path}". Add --download to get the rules from OpenPeppol and save them there`)
  const files: Buffer[] = []
  for (const name of names) {
    // A pipe might never end.
    if (!(await stat(name)).isFile()) throw new UsageError(`"${name}" is not a regular file`)
    const file = await readRules(name)
    if (!file) throw new UsageError(`"${name}" is too large to be the Peppol rules`)
    files.push(file)
  }
  return peppolRules(files)
}
