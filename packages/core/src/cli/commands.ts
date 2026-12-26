// beleglint read, create and convert. Each takes one file, writes its result to standard output or a
// file, and everything it has to say about it to standard error.
import { readFile } from "node:fs/promises"
import { buffer } from "node:stream/consumers"
import { parseArgs, type ParseArgsOptionsConfig } from "node:util"
import { createInvoice, formatPath, type CreatedInvoice, type InvoiceInput, InvoiceInputError, type InvoiceIssue, InvoiceRejectedError, type Profile } from "../create.ts"
import { NO_LIMIT } from "../create/build.ts"
import { toBase64 } from "../create/shared.ts"
import { compareInvoices, type Difference, readInvoice, type ReadResult, type UnmappedContent } from "../read.ts"
import { checkTarget, chunks, clean, colorsFor, errorOf, escape, jsonOf, maxTagsError, print, usageError, writeTarget } from "./output.ts"

const PROFILES: ReadonlyArray<string> = ["xrechnung", "en16931"] satisfies Profile[]
const SYNTAXES: ReadonlyArray<string> = ["ubl", "cii"]

const shared = {
  output: { type: "string", short: "o" },
  force: { type: "boolean" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} satisfies ParseArgsOptionsConfig

const sharedHelp = `  -o, --output <file>         Write to this file instead of standard output
      --force                 Replace the file if it exists
      --json                  Print messages as JSON (to standard error)
  -h, --help                  Show this help
`
const exitCodes = (one: string) => `
Exit codes:
  0  ${one}
  2  Wrong usage, or a file could not be read or written

Documentation: https://beleglint.vercel.app/docs/cli
`

/** What a command has to say, printed as text or with --json as one object. */
interface Outcome {
  readonly code: 0 | 1 | 2
  /** The result in pieces, if there is one to write. */
  readonly output?: Iterable<string>
  /** In the text, after the name of the file. Without one, there is nothing to say. */
  readonly title?: string
  readonly error?: { readonly name: string; readonly message: string }
  readonly issues?: ReadonlyArray<InvoiceIssue>
  readonly differences?: ReadonlyArray<Difference>
  /** BT-24 if it changed. */
  readonly specificationId?: { readonly before?: string; readonly after?: string }
  readonly unmapped?: ReadonlyArray<UnmappedContent>
}

interface Command {
  readonly help: string
  readonly options: ParseArgsOptionsConfig
  /** What is wrong with the options, if anything. */
  readonly check: (values: Values) => string | undefined
  readonly run: (input: Uint8Array, values: Values) => Promise<Outcome>
}
type Values = Readonly<Record<string, string | boolean | undefined>>

const oneOf = (name: string, value: unknown, allowed: ReadonlyArray<string>) =>
  value === undefined || allowed.includes(String(value)) ? undefined : `--${name} must be ${allowed.join(" or ")}, not "${String(value)}"`

/** JSON has no bytes, so files in an invoice are Base64. */
export function* toJson(value: unknown): Generator<string> {
  for (const piece of jsonOf(value, (v) => (v instanceof Uint8Array ? toBase64(v) : v))) yield escape(piece, (hex) => `\\u${hex}`)
  yield "\n"
}

const maxTagsHelp = `      --max-tags <number>     Read invoices with more tags and attributes than
                              usual (default: 1500000)
`
const readOptions = ({ "max-tags": maxTags }: Values) => (maxTags === undefined ? {} : { maxTags: Number(maxTags) })

// ---------------------------------------------------------------------------------------------

const read: Command = {
  help: `Read an invoice into JSON, with the fields that "beleglint create" takes.

Usage: beleglint read [options] <file>

Takes a UBL or CII invoice or a ZUGFeRD/Factur-X PDF; - is standard input. The
invoice is not checked. What has no place in "invoice" is listed in "unmapped".

Options:
${maxTagsHelp}${sharedHelp}${exitCodes(`The invoice was read completely
  1  The invoice was read and written, but "unmapped" is not empty`)}`,
  options: { "max-tags": { type: "string" } },
  check: (values) => maxTagsError(values["max-tags"]),
  run: async (input, values) => {
    const result = await readInvoice(input, readOptions(values))
    const { unmapped } = result
    const output = toJson(result)
    if (!unmapped.length) return { code: 0, output }
    return { code: 1, output, title: `read, but not everything has a place in "invoice" (${unmapped.length} in "unmapped")`, unmapped }
  },
}

// ---------------------------------------------------------------------------------------------

/** Every field of the input that is a decimal. */
export const DECIMALS = ["rate", "amount", "percent", "baseAmount", "quantity", "unitPrice", "grossPrice", "priceDiscount", "priceBaseQuantity", "vat", "prepaidAmount", "roundingAmount", "net", "gross", "due"]
/** A key with a number. No text in a string looks like one: a quote in it has a backslash. Nor does what is between two strings on different lines. The limit is far above the longest name with every letter escaped. */
const NUMBER = /(?<!\\)("(?:[^"\\\n\r\t]|\\.){1,100}")(\s*:\s*)(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g

/** JavaScript would round it, write it with an exponent, or take it for zero. */
const isInexact = (number: string) => number.length > 15 || String(Number(number)).includes("e") || (Number(number) === 0 && /^[^eE]*[1-9]/.test(number))

/** The input in JSON. Decimals that are not exact as a number are read as strings, which createInvoice takes, too. */
const parseInput = (bytes: Uint8Array): unknown => {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8" // "utf-16le": > in Windows PowerShell
  let text
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    JSON.parse(text)
  } catch (e) {
    throw Object.assign(new Error(`not JSON in UTF-8: ${(e as Error).message}`), { _tag: "beleglint/InputError" })
  }
  return JSON.parse(text.replace(NUMBER, (all, key: string, colon: string, number: string) => (isInexact(number) && DECIMALS.includes(JSON.parse(key)) ? `${key}${colon}"${number}"` : all)))
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value)

/** Files as bytes. One that is not Base64 gets a stand-in, so that the other problems are found, too. */
const withFiles = (invoice: unknown): { readonly input: unknown; readonly issues: ReadonlyArray<InvoiceIssue> } => {
  if (!isObject(invoice) || !Array.isArray(invoice.attachments)) return { input: invoice, issues: [] }
  const issues: InvoiceIssue[] = []
  const attachments = invoice.attachments.map((attachment: unknown, i) => {
    if (!isObject(attachment) || attachment.content === undefined) return attachment
    const content = typeof attachment.content === "string" ? Buffer.from(attachment.content, "base64") : undefined
    if (content?.toString("base64") === attachment.content) return { ...attachment, content }
    issues.push({ path: ["attachments", i, "content"], exact: true, source: "input", severity: "error", message: "Expected the file as Base64, with padding and without line breaks." })
    return { ...attachment, content: new Uint8Array(1) }
  })
  return { input: { ...invoice, attachments }, issues }
}

type Created = { readonly ok: true; readonly invoice: CreatedInvoice } | { readonly ok: false; readonly issues: ReadonlyArray<InvoiceIssue>; readonly error: Outcome["error"] & {}; readonly xml?: string }

/** Passes on only errors that are no fault of the invoice. */
const tryCreate = async (input: unknown, syntax: string, profile: string, validate = true): Promise<Created> => {
  try {
    // createInvoice checks the input itself.
    return { ok: true, invoice: await createInvoice(input as InvoiceInput, { syntax: syntax as "ubl" | "cii", profile: profile as Profile, validate }) }
  } catch (e) {
    if (e instanceof InvoiceInputError) return { ok: false, issues: e.issues, error: { name: e.name, message: "The invoice input has problems." } }
    if (!(e instanceof InvoiceRejectedError)) throw e
    const message = e.report.complete ? "The invoice breaks official rules." : "The invoice could not be checked completely."
    return { ok: false, issues: e.issues, error: { name: e.name, message }, xml: e.xml }
  }
}

const create: Command = {
  help: `Create an invoice from JSON and check it with the official rules.

Usage: beleglint create --syntax <ubl|cii> [options] <input.json>

Takes the input of createInvoice as JSON; - is standard input. The file of an
attachment is Base64. If anything is wrong, nothing is written.

Options:
      --syntax <ubl|cii>      Format of the invoice (required)
      --profile <name>        xrechnung (default) or en16931
${sharedHelp}${exitCodes(`The invoice was created
  1  The input has problems, or the rules reject the invoice`)}
Fields: https://beleglint.vercel.app/docs/create
`,
  options: { syntax: { type: "string" }, profile: { type: "string" } },
  check: ({ syntax, profile }) => (syntax === undefined ? "--syntax is missing; use ubl or cii" : (oneOf("syntax", syntax, SYNTAXES) ?? oneOf("profile", profile, PROFILES))),
  run: async (bytes, { syntax, profile = "xrechnung" }) => {
    const { input, issues } = withFiles(parseInput(bytes))
    const created = await tryCreate(input, String(syntax), String(profile), !issues.length)
    if (created.ok && !issues.length) return { code: 0, output: [created.invoice.xml], ...(created.invoice.issues.length ? { title: "created, with remarks", issues: created.invoice.issues } : {}) }
    const error = created.ok ? { name: "InvoiceInputError", message: "The invoice input has problems." } : created.error
    return { code: 1, title: "not created", error, issues: [...issues, ...(created.ok ? [] : created.issues)] }
  },
}

// ---------------------------------------------------------------------------------------------

/** Files next to the invoice in a PDF have no place in XML. */
const otherFiles = ({ document }: ReadResult): ReadonlyArray<Difference> => (document.otherFiles?.length ? [{ path: ["document", "otherFiles"], before: document.otherFiles }] : [])

const convert: Command = {
  help: `Convert an invoice to UBL or CII and check it with the official rules.

Usage: beleglint convert --to <ubl|cii> [options] <file>

Takes a UBL or CII invoice or a ZUGFeRD/Factur-X PDF; - is standard input. The
result is read again and compared. If the two differ in anything, all
differences are listed and nothing is written.

Options:
      --to <ubl|cii>          Format of the result (required)
      --profile <name>        xrechnung or en16931 (default: xrechnung for an
                              XRechnung, otherwise en16931)
      --allow-differences     Write the result even if it differs. It must still
                              follow the rules
${maxTagsHelp}${sharedHelp}${exitCodes(`The invoice was converted. Any differences were allowed
  1  Something would be lost or changed, or the result breaks the rules`)}`,
  options: { to: { type: "string" }, profile: { type: "string" }, "allow-differences": { type: "boolean" }, "max-tags": { type: "string" } },
  check: ({ to, profile, "max-tags": maxTags }) => (to === undefined ? "--to is missing; use ubl or cii" : (oneOf("to", to, SYNTAXES) ?? oneOf("profile", profile, PROFILES) ?? maxTagsError(maxTags))),
  run: async (bytes, { to, profile, "allow-differences": allowed, ...values }) => {
    const before = await readInvoice(bytes, readOptions(values))
    const { specificationId } = before.document
    const created = await tryCreate(before.invoice, String(to), String(profile ?? (specificationId?.includes("xrechnung") ? "xrechnung" : "en16931")))
    const xml = created.ok ? created.invoice.xml : created.xml
    const after = xml === undefined ? undefined : await readInvoice(xml, NO_LIMIT)
    const differences = [...otherFiles(before), ...(after ? compareInvoices(before, after) : before.unmapped.map((content, i): Difference => ({ path: ["unmapped", i], before: content })))]
    const said = {
      ...(differences.length ? { differences } : {}),
      ...(after && after.document.specificationId !== specificationId ? { specificationId: { ...(specificationId === undefined ? {} : { before: specificationId }), after: after.document.specificationId! } } : {}),
    }
    if (!created.ok) return { code: 1, title: "not converted", error: created.error, issues: created.issues, ...said }
    const { issues } = created.invoice
    const remarks = issues.length ? { issues } : {}
    if (differences.length && !allowed)
      return { code: 1, title: "not converted", error: { name: "DifferenceError", message: "The result would differ from the invoice. Use --allow-differences to write it anyway." }, ...remarks, ...said }
    return { code: 0, output: [created.invoice.xml], ...remarks, ...said, ...(issues.length || Object.keys(said).length ? { title: differences.length ? "converted, with differences" : "converted" } : {}) }
  },
}

// ---------------------------------------------------------------------------------------------

const commands = { read, create, convert }
export type CommandName = keyof typeof commands

const { bold, dim, red, yellow } = colorsFor(process.stderr)

/** One value of an invoice, short enough for a line. */
const show = (value: unknown) => {
  const text = value === undefined ? "missing" : value instanceof Uint8Array ? `a file of ${value.length} bytes` : typeof value === "string" ? JSON.stringify(value.slice(0, 300)) : [...toJson(value)].join("").trim().replace(/\n\s*/g, " ")
  return clean(text.length > 200 ? `${text.slice(0, 200)}…` : text)
}
const showUnmapped = ({ term, location, value, reason }: UnmappedContent) => `${term ? `${bold(term)} ` : ""}${show(value)} at ${clean(location)} ${dim(`(${reason})`)}`
const showDifference = ({ path, before, after }: Difference) =>
  path[0] === "unmapped" ? `${before === undefined ? "only in the result" : "not in the result"}: ${showUnmapped((before ?? after) as UnmappedContent)}` : `${bold(clean(formatPath(path)))}: ${show(before)} → ${show(after)}`

function* format(file: string, { title, error, issues = [], differences = [], specificationId, unmapped = [] }: Outcome): Generator<string> {
  yield `${bold(file === "-" ? "standard input" : clean(file))}: ${(error ? red : yellow)(clean(title ?? "failed"))}\n`
  if (error) yield `  ${clean(error.message)}\n`
  for (const i of issues) yield `  ${(i.severity === "error" ? red : i.severity === "warning" ? yellow : dim)(i.severity)}${i.path.length ? ` ${bold(clean(formatPath(i.path)))}` : ""}: ${clean(i.message)}${i.ruleId ? dim(` [${clean(i.ruleId)}]`) : ""}\n`
  for (const d of differences) yield `  ${yellow("difference")} ${showDifference(d)}\n`
  if (specificationId) yield `  ${dim("specification")} ${show(specificationId.before)} → ${show(specificationId.after)}\n`
  for (const u of unmapped) yield `  ${yellow("unmapped")} ${showUnmapped(u)}\n`
}

export const runCommand = async (name: CommandName, args: ReadonlyArray<string>): Promise<number> => {
  const command: Command = commands[name]
  let parsed
  try {
    parsed = parseArgs({ args: [...args], allowPositionals: true, options: { ...command.options, ...shared } })
  } catch (e) {
    return usageError((e as Error).message, name)
  }
  const values = parsed.values as Values & { readonly output?: string; readonly force?: boolean; readonly json?: boolean }
  const { output = "-", force = false, json } = values
  if (values.help) {
    process.stdout.write(command.help)
    return 0
  }
  const [file, ...others] = parsed.positionals
  if (file === undefined) return usageError("no file given", name)
  if (others.length) return usageError(`"${name}" takes one file`, name)
  if (output === "") return usageError("--output is empty", name)
  const wrong = command.check(values)
  if (wrong !== undefined) return usageError(wrong, name)

  const report = async (about: string, outcome: Outcome, written: boolean) => {
    const { code, title, output: _, unmapped, ...details } = outcome
    if (json) await print(process.stderr, toJson({ file: about, written, ...details, ...(unmapped ? { unmapped: unmapped.length } : {}) }))
    else if (title !== undefined || details.error) await print(process.stderr, format(about, outcome))
    return code
  }
  const failed = (about: string, title: string, e: unknown, fileError?: string) => report(about, { code: 2, title, error: errorOf(e, fileError) }, false)

  // Before the input: it could be a long time until that ends.
  if (output !== "-")
    try {
      await checkTarget(output, force)
    } catch (e) {
      return failed(output, "could not be written", e, "WriteError")
    }
  let outcome
  try {
    outcome = await command.run(file === "-" ? await buffer(process.stdin) : await readFile(file), values)
  } catch (e) {
    return failed(file, name === "read" ? "could not be read" : name === "create" ? "not created" : "not converted", e)
  }
  if (outcome.output === undefined) return report(file, outcome, false)
  if (output === "-") {
    // JSON is escaped already. XML stays as it is, unless a terminal would act on it.
    // Reported here, not where cli.ts ends the run, so that nothing says "written" before it is.
    process.stdout.removeAllListeners("error").on("error", () => {})
    let e: Error | null | undefined
    for (const text of chunks(outcome.output)) {
      e = await new Promise((resolve) => process.stdout.write(process.stdout.isTTY ? escape(text, (hex) => `&#x${hex};`) : text, resolve))
      if (e) break
    }
    // Whoever closed the pipe (`| head`) has seen enough.
    if (e) return (e as NodeJS.ErrnoException).code === "EPIPE" && !json ? 2 : failed("standard output", "could not be written", e, "WriteError")
  } else
    try {
      await writeTarget(output, outcome.output, force)
    } catch (e) {
      return failed(output, "could not be written", e, "WriteError")
    }
  return report(file, outcome, true)
}
