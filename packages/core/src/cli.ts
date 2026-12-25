#!/usr/bin/env node
// The `beleglint` command. Not part of the JS API. Loads the validator only once there is something
// to check, so that --help and --version answer at once.
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { buffer } from "node:stream/consumers"
import { parseArgs } from "node:util"
import type { BeleglintValidator } from "./index.ts"
import type { CustomRuleSet, Report, Severity, ValidateOptions } from "./types.ts"

const help = `Check e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules.

Usage: beleglint [options] <file or directory>...

Takes XML and PDF files. Directories are searched for .xml and .pdf files,
including subdirectories. Use - to read one invoice from standard input.

Options:
  --json                      Print the full reports as JSON
  --rule-set <id[@version]>   Use this rule set instead of choosing by invoice
  --date <YYYY-MM-DD>         Use the rules in force on this day (default: issue date)
  --peppol <file or dir>      Also check Peppol BIS Billing 3, with the rules
                              PEPPOL-EN16931-UBL.sch of OpenPeppol from here
  --download                  With --peppol <dir>: get the rules from OpenPeppol
                              first and save them there
  -h, --help                  Show this help
  -v, --version               Show the version

Exit codes:
  0  All invoices are valid
  1  At least one invoice is invalid or could not be checked fully
  2  Wrong usage, or a file could not be read or checked at all

Documentation: https://beleglint.vercel.app/docs/cli
`

type Status = "valid" | "invalid" | "incomplete" | "error"

/** One entry of `files` in the JSON output, documented in apps/docs/content/docs/cli.mdx. */
type Result = { readonly file: string } & (
  | { readonly status: Exclude<Status, "error">; readonly report: Report }
  | { readonly status: "error"; readonly error: { readonly name: string; readonly message: string } }
)

const labels: Record<Status, string> = { valid: "valid", invalid: "invalid", incomplete: "not fully checked", error: "could not be checked" }

// Node's own check covers NO_COLOR and TERM=dumb.
const color = process.stdout.isTTY && process.stdout.hasColors()
const paint = (code: number) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
const [bold, dim, red, green, yellow] = [paint(1), paint(2), paint(31), paint(32), paint(33)]
const statusColor: Record<Status, (text: string) => string> = { valid: green, invalid: red, incomplete: yellow, error: red }
const severityColor: Record<Severity, (text: string) => string> = { error: red, warning: yellow, information: dim }

/** Invoices and file names are untrusted: keep them on one line, without terminal control or bidi characters. */
const clean = (text: string) => text.replace(/[\t\n\r\u2028\u2029]\s*/g, " ").replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "")

const failure = (file: string, e: unknown): Result => {
  const { _tag, code, name, message } = (e instanceof Error ? e : new Error(String(e))) as NodeJS.ErrnoException & { _tag?: string }
  // Node ends file errors with the system call and the path, which is printed already.
  if (code && !_tag) return { file, status: "error", error: { name: "ReadError", message: message.replace(/, \w+(?: '.*')?$/s, "") } }
  return { file, status: "error", error: { name: _tag?.replace("beleglint/", "") ?? name, message } }
}

/** The files to check. Whatever cannot be listed is passed on as a result, so nothing is left out silently. */
async function* expand(path: string): AsyncGenerator<string | Result> {
  try {
    if (path === "-" || !(await stat(path)).isDirectory()) return yield path
    let found = false
    for await (const file of search(path)) {
      found = true
      yield file
    }
    if (!found) yield { file: path, status: "error", error: { name: "ReadError", message: "no .xml or .pdf files in this directory" } }
  } catch (e) {
    yield failure(path, e)
  }
}

/** Reading a named pipe could wait forever. Whoever names one on the command line means it. */
const isSpecial = (path: string) =>
  stat(path).then(
    (s) => !s.isFile() && !s.isDirectory(),
    () => false, // reported when it is read
  )

async function* search(dir: string): AsyncGenerator<string | Result> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (e) {
    return yield failure(dir, e)
  }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* search(path)
    else if (/\.(xml|pdf)$/i.test(entry.name)) yield (await isSpecial(path)) ? { file: path, status: "error", error: { name: "ReadError", message: "not a regular file" } } : path
  }
}

const check = async (validator: BeleglintValidator, file: string, options: ValidateOptions): Promise<Result> => {
  try {
    const report = await validator.validate(file === "-" ? await buffer(process.stdin) : await readFile(file), options)
    return { file, status: report.valid ? "valid" : report.complete ? "invalid" : "incomplete", report }
  } catch (e) {
    return failure(file, e)
  }
}

const format = (result: Result): string => {
  const lines = [`${bold(result.file === "-" ? "standard input" : clean(result.file))}: ${statusColor[result.status](labels[result.status])}`]
  if (result.status === "error") return [...lines, `  ${clean(result.error.message)}`, ""].join("\n")

  const { ruleSet, findings, steps, problems } = result.report
  if (ruleSet) lines.push(dim(`  Rules: ${ruleSet.id}@${ruleSet.version}`))
  for (const f of findings) {
    const place = f.location ?? (f.line === undefined ? undefined : `line ${f.line}`)
    lines.push("", `  ${severityColor[f.severity](f.severity)} ${bold(clean(f.ruleId))}${place ? ` at ${clean(place)}` : ""}`)
    lines.push(`    ${clean(f.message.replace(/^\[[^\]]+\]\s*-?\s*/, ""))}`) // most messages repeat the rule ID
    // The rule reference has a page for every business rule beleglint ships, but none for schema errors and the user's rules.
    if (steps.some((s) => s.name === f.step && s.kind === "schematron" && !s.file.startsWith("peppol/"))) lines.push(dim(`    https://beleglint.vercel.app/rules/${f.ruleId}`))
  }
  const skipped = steps.filter((s) => s.status === "skipped")
  if (skipped.length + problems.length) lines.push("")
  for (const s of skipped) lines.push(yellow(`  ${clean(s.name)} did not run${s.reason ? `: ${clean(s.reason)}` : ""}`))
  for (const p of problems) lines.push(yellow(`  Could not evaluate ${clean(p.ruleId ?? p.expr)}: ${clean(p.error)}`))
  return [...lines, ""].join("\n")
}

const usageError = (message: string) => {
  process.stderr.write(`beleglint: ${clean(message)}\nRun "beleglint --help" for usage.\n`)
  return 2
}

/** A problem with the options, reported like any other wrong usage. */
class UsageError extends Error {}

/** The Peppol rules in a file or directory; with `download`, those of OpenPeppol are saved there first. */
const peppolRuleSets = async (path: string, download: boolean): Promise<CustomRuleSet[]> => {
  const { loadPeppolFile, peppolRules, PEPPOL_VERSIONS } = await import("./peppol-rules.ts")
  const info = await stat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return undefined
    throw e
  })
  if (download) {
    if (info && !info.isDirectory()) throw new UsageError(`--download needs a directory, and "${path}" is a file`)
    const files = await Promise.all(PEPPOL_VERSIONS.map(async (v) => [join(path, `PEPPOL-EN16931-UBL-${v.version}.sch`), await loadPeppolFile(v)] as const))
    await mkdir(path, { recursive: true })
    for (const [file, bytes] of files) await writeFile(file, bytes)
    process.stderr.write(`Saved the Peppol rules ${PEPPOL_VERSIONS.map((v) => v.version).join(" and ")} of OpenPeppol in ${clean(resolve(path))}\n`)
  } else if (!info) throw new UsageError(`"${path}" does not exist. Add --download to get the rules from OpenPeppol and save them there`)
  const names = info?.isDirectory() || download ? (await readdir(path)).filter((f) => /^PEPPOL-EN16931-UBL\b.*\.sch$/i.test(f)).sort().map((f) => join(path, f)) : [path]
  if (names.length === 0) throw new UsageError(`no PEPPOL-EN16931-UBL.sch in "${path}". Add --download to get the rules from OpenPeppol and save them there`)
  return peppolRules(await Promise.all(names.map((f) => readFile(f))))
}

const isDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

const main = async (): Promise<number> => {
  let args
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        json: { type: "boolean" },
        "rule-set": { type: "string" },
        date: { type: "string" },
        peppol: { type: "string" },
        download: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    })
  } catch (e) {
    return usageError((e as Error).message)
  }
  const { json, "rule-set": ruleSet, date, peppol, download = false, help: showHelp, version } = args.values
  if (showHelp) {
    process.stdout.write(help)
    return 0
  }
  if (version) {
    process.stdout.write(`${JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version}\n`)
    return 0
  }
  if (download && peppol === undefined) return usageError("--download needs --peppol <directory>")
  if (args.positionals.length === 0 && !download) return usageError("no files given")
  if (date !== undefined && !isDate(date)) return usageError(`"${date}" is not a date like 2026-12-31`)

  let customRuleSets: CustomRuleSet[] = []
  if (peppol !== undefined)
    try {
      customRuleSets = await peppolRuleSets(peppol, download)
    } catch (e) {
      if (e instanceof UsageError) return usageError(e.message)
      throw new Error(`--peppol: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  if (args.positionals.length === 0) return 0

  const validator = (await import("./index.ts")).createValidator({ customRuleSets })
  if (ruleSet !== undefined) {
    const all = await validator.ruleSets()
    if (!all.some((r) => ruleSet === r.id || ruleSet === `${r.id}@${r.version}`))
      return usageError(`unknown rule set "${ruleSet}". Available: ${all.map((r) => `${r.id}@${r.version}`).join(", ")}`)
  }
  const options = { ...(ruleSet === undefined ? {} : { ruleSet }), ...(date === undefined ? {} : { date }) }

  const files: Result[] = []
  const summary: Record<Status, number> = { valid: 0, invalid: 0, incomplete: 0, error: 0 }
  let count = 0
  for (const path of args.positionals)
    for await (const file of expand(path)) {
      const result = typeof file === "string" ? await check(validator, file, options) : file
      summary[result.status]++
      if (json) files.push(result)
      else process.stdout.write(`${count ? "\n" : ""}${format(result)}`)
      count++
    }
  if (json) process.stdout.write(`${JSON.stringify({ files, summary }, null, 2)}\n`)
  else if (count > 1) {
    const parts = (Object.keys(labels) as Status[]).filter((s) => summary[s]).map((s) => statusColor[s](`${summary[s]} ${labels[s]}`))
    process.stdout.write(`\n${bold(`${count} checked`)}: ${parts.join(", ")}\n`)
  }
  return summary.error ? 2 : summary.invalid + summary.incomplete ? 1 : 0
}

// A closed pipe (`beleglint dir | head`) ends the run. Not with 0: some files may be unchecked.
for (const stream of [process.stdout, process.stderr])
  stream.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EPIPE") process.stderr.write(`beleglint: ${e.message}\n`)
    process.exit(2)
  })

try {
  // Not process.exit(): it would cut off output that is still being written.
  process.exitCode = await main()
} catch (e) {
  process.stderr.write(`beleglint: ${clean(e instanceof Error ? e.message : String(e))}\n`)
  process.exitCode = 2
}
