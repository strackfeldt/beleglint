#!/usr/bin/env node
// The `beleglint` command. Not part of the JS API. Loads the validator only once there is something
// to check, so that --help and --version answer at once.
import { readdir, readFile, stat } from "node:fs/promises"
import { buffer } from "node:stream/consumers"
import { parseArgs } from "node:util"
import { clean, colorsFor, errorOf, jsonOf, maxTagsError, optionError, print, usageError } from "./cli/output.ts"
import { child } from "./paths.ts"
import type { BeleglintValidator } from "./index.ts"
import { isDate } from "./dates.ts"
import type { CustomRuleSet, Report, Severity, ValidateOptions } from "./types.ts"

const help = `Check e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules.

Usage: beleglint [options] <file or directory>...
       beleglint read|create|convert [options] <file>

Commands ("beleglint <command> --help" shows their options):
  read      Read an invoice into JSON
  create    Create an invoice from JSON, as XML or ZUGFeRD PDF
  convert   Convert an invoice to UBL, CII or a ZUGFeRD PDF
A file or directory with the name of a command is checked as ./read

Takes XML and PDF files. Directories are searched for .xml and .pdf files,
including subdirectories. Use - to read one invoice from standard input.

Options:
  --json                      Print the full reports as JSON
  --rule-set <id[@version]>   Use this rule set instead of choosing by invoice
  --date <YYYY-MM-DD>         Use the rules in force on this day (default: issue date)
  --max-tags <number>         Check invoices with more tags and attributes than
                              usual (default: 1500000)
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

Documentation: https://beleglint.tstr.app/docs/cli
`

type Status = "valid" | "invalid" | "incomplete" | "error"

/** One entry of `files` in the JSON output, documented in apps/docs/content/docs/cli.mdx. */
type Result = { readonly file: string } & (
  | { readonly status: Exclude<Status, "error">; readonly report: Report }
  | { readonly status: "error"; readonly error: { readonly name: string; readonly message: string } }
)

const labels: Record<Status, string> = { valid: "valid", invalid: "invalid", incomplete: "not fully checked", error: "could not be checked" }

const { bold, dim, red, green, yellow } = colorsFor(process.stdout)
const statusColor: Record<Status, (text: string) => string> = { valid: green, invalid: red, incomplete: yellow, error: red }
const severityColor: Record<Severity, (text: string) => string> = { error: red, warning: yellow, information: dim }

const failure = (file: string, e: unknown): Result => ({ file, status: "error", error: errorOf(e) })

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
    const path = child(dir, entry.name)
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

function* format(result: Result): Generator<string> {
  yield `${bold(result.file === "-" ? "standard input" : clean(result.file))}: ${statusColor[result.status](labels[result.status])}\n`
  if (result.status === "error") return yield `  ${clean(result.error.message)}\n`

  const { ruleSet, findings, omittedFindings, steps, problems, omittedProblems } = result.report
  if (ruleSet) yield `${dim(`  Rules: ${ruleSet.id}@${ruleSet.version}`)}\n`
  // Usual for invoices from before the rules that beleglint has, and mostly harmless, so it is no warning.
  if (ruleSet?.notInForce) {
    const { date, validFrom, validUntil } = ruleSet.notInForce
    yield `  beleglint has no rules for ${date} and used those in force ${date < validFrom ? `from ${validFrom}` : `before ${validUntil}`}\n`
  }
  if (ruleSet && /^peppol-.*-(modified|unverified)$/.test(`${ruleSet.id}-${ruleSet.version}`)) yield `${yellow(`  Not checked with the official rules: ${clean(ruleSet.title)}`)}\n`
  for (const f of findings) {
    const place = f.location ?? (f.line === undefined ? undefined : `line ${f.line}`)
    yield `\n  ${severityColor[f.severity](f.severity)} ${bold(clean(f.ruleId))}${place ? ` at ${clean(place)}` : ""}\n`
    yield `    ${clean(f.message.replace(/^\[[^\]]+\]\s*-?\s*/, ""))}\n` // most messages repeat the rule ID
    // The rule reference has a page for every business rule beleglint ships, but none for schema errors and the user's rules.
    if (steps.some((s) => s.name === f.step && s.kind === "schematron" && !s.file.startsWith("peppol/"))) yield `${dim(`    https://beleglint.tstr.app/rules/${f.ruleId}`)}\n`
  }
  const skipped = steps.filter((s) => s.status === "skipped")
  if (omittedFindings) yield `\n${yellow(`  ${omittedFindings} more findings are not listed`)}\n`
  if (skipped.length + problems.length) yield "\n"
  for (const s of skipped) yield `${yellow(`  ${clean(s.name)} did not run${s.reason ? `: ${clean(s.reason)}` : ""}`)}\n`
  for (const p of problems) yield `${yellow(`  Could not evaluate ${clean(p.ruleId ?? p.expr)}: ${clean(p.error)}`)}\n`
  if (omittedProblems) yield `${yellow(`  ${omittedProblems} more could not be evaluated`)}\n`
}

/** One of `files` in the JSON output, with what is before it. */
function* entry(result: Result, isFirst: boolean): Generator<string> {
  yield isFirst ? '{\n  "files": [\n    ' : ",\n    "
  yield* jsonOf(result, undefined, "    ")
}

const main = async (): Promise<number> => {
  // Only as the first word: everything else is a file, as it was before there were commands.
  const [command, ...rest] = process.argv.slice(2)
  if (command === "read" || command === "create" || command === "convert") return (await import("./cli/commands.ts")).runCommand(command, rest)
  let args
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        json: { type: "boolean" },
        "rule-set": { type: "string" },
        date: { type: "string" },
        "max-tags": { type: "string" },
        peppol: { type: "string" },
        download: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    })
  } catch (e) {
    return usageError(optionError(e))
  }
  const { json, "rule-set": ruleSet, date, "max-tags": maxTags, peppol, download = false, help: showHelp, version } = args.values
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
  const wrong = maxTagsError(maxTags)
  if (wrong !== undefined) return usageError(wrong)

  let customRuleSets: CustomRuleSet[] = []
  if (peppol !== undefined) {
    const { peppolRuleSets, savePeppolRules, UsageError } = await import("./cli/peppol.ts")
    try {
      if (download) process.stderr.write(await savePeppolRules(peppol))
      customRuleSets = await peppolRuleSets(peppol)
    } catch (e) {
      if (e instanceof UsageError) return usageError(e.message)
      throw new Error(`--peppol: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
  if (args.positionals.length === 0) return 0

  const validator = (await import("./index.ts")).createValidator({ customRuleSets })
  if (ruleSet !== undefined) {
    const all = await validator.ruleSets()
    if (!all.some((r) => ruleSet === r.id || ruleSet === `${r.id}@${r.version}`))
      return usageError(`unknown rule set "${ruleSet}". Available: ${all.map((r) => `${r.id}@${r.version}`).join(", ")}`)
  }
  const options = { ...(ruleSet === undefined ? {} : { ruleSet }), ...(date === undefined ? {} : { date }), ...(maxTags === undefined ? {} : { maxTags: Number(maxTags) }) }

  const summary: Record<Status, number> = { valid: 0, invalid: 0, incomplete: 0, error: 0 }
  let count = 0
  for (const path of args.positionals)
    for await (const file of expand(path)) {
      const result = typeof file === "string" ? await check(validator, file, options) : file
      summary[result.status]++
      // Each file at once, so that the reports of very many do not add up.
      if (!json && count) process.stdout.write("\n")
      await print(process.stdout, json ? entry(result, count === 0) : format(result))
      count++
    }
  if (json) await print(process.stdout, ['\n  ],\n  "summary": ', ...jsonOf(summary, undefined, "  "), "\n}\n"])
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
