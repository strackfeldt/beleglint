// The option --peppol. The rules are the user's files; they are downloaded only with --download.
import { mkdir, readdir, readFile, stat } from "node:fs/promises"
import { resolve } from "node:path"
import { isVersion, loadPeppolFile, MAX_BYTES, peppolRules, PEPPOL_VERSIONS, type LoadPeppolRulesOptions, type PeppolVersion } from "../peppol-rules.ts"
import type { CustomRuleSet } from "../types.ts"
import { child, clean, writeTarget } from "./output.ts"

/** A problem with the options, reported like any other wrong usage. */
export class UsageError extends Error {}

const missing = (e: NodeJS.ErrnoException) => {
  if (e.code !== "ENOENT") throw e
  return undefined
}

/** Saves OpenPeppol's rules in a directory and says so. Nothing is written before all of them are there with the right checksum. */
export const savePeppolRules = async (dir: string, versions: ReadonlyArray<PeppolVersion> = PEPPOL_VERSIONS, options: LoadPeppolRulesOptions = {}): Promise<string> => {
  if ((await stat(dir).catch(missing))?.isDirectory() === false) throw new UsageError(`--download needs a directory, and "${dir}" is a file`)
  const wanted: Array<{ path: string; version: PeppolVersion }> = []
  for (const version of versions) {
    const path = child(dir, `PEPPOL-EN16931-UBL-${version.version}.sch`)
    const found = await readFile(path).catch(missing)
    if (!found) wanted.push({ path, version })
    else if (!(await isVersion(version, found))) throw new UsageError(`"${path}" is there already, but was changed. Delete it, or use another directory`)
  }
  if (wanted.length === 0) return `The Peppol rules in ${clean(resolve(dir))} are complete, so nothing was downloaded\n`
  const files = await Promise.all(wanted.map(async ({ path, version }) => ({ path, text: new TextDecoder().decode(await loadPeppolFile(version, options)) })))
  await mkdir(dir, { recursive: true })
  for (const { path, text } of files) await writeTarget(path, text, false)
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
    if ((await stat(name)).size > MAX_BYTES) throw new UsageError(`"${name}" is too large to be the Peppol rules`)
    files.push(await readFile(name))
  }
  return peppolRules(files)
}
