// beleglint read, create and convert. Each takes one file, writes its result to standard output or a
// file, and everything it has to say about it to standard error.
import { readFile } from "node:fs/promises"
import { buffer } from "node:stream/consumers"
import { parseArgs, type ParseArgsOptionsConfig } from "node:util"
import type { BeleglintValidator } from "../index.ts"
import { createInvoice, formatPath, type CreatedInvoice, type InvoiceInput, InvoiceInputError, type InvoiceIssue, InvoiceRejectedError, type Profile } from "../create.ts"
import { NO_LIMIT } from "../create/build.ts"
import { rejection } from "../create/errors.ts"
import { toBase64 } from "../create/shared.ts"
import type { Advice, PdfProblem, PdfProblemCode } from "../pdf.ts"
import { type Attachment, extractInvoiceFromPdf, listAttachments } from "../pdf/extract.ts"
import { isPdfInput } from "../input.ts"
import { compareInvoices, type Difference, readInvoice, type ReadResult, type ReceivedInvoice, type UnmappedContent } from "../read.ts"
import type { Report } from "../types.ts"
import { checkTarget, chunks, clean, colorsFor, errorOf, escape, isSameFile, isTerminal, jsonOf, maxTagsError, optionError, print, usageError, writeTarget } from "./output.ts"

const PROFILES: ReadonlyArray<string> = ["xrechnung", "en16931", "peppol", "extended"] satisfies Profile[]
const FORMATS: ReadonlyArray<string> = ["ubl", "cii", "pdf"]
const LANGUAGES: ReadonlyArray<string> = ["de", "en"]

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

Documentation: https://beleglint.tstr.app/docs/cli
`

/** What a command has to say, printed as text or with --json as one object. */
interface Outcome {
  readonly code: 0 | 1 | 2
  /** The result, if there is one to write: text in pieces, or a PDF. */
  readonly output?: Iterable<string> | Uint8Array
  /** The file it is about, if not the input. */
  readonly about?: string
  /** In the text, after the name of the file. Without one, there is nothing to say. */
  readonly title?: string
  readonly error?: { readonly name: string; readonly message: string }
  readonly issues?: ReadonlyArray<Issue>
  readonly differences?: ReadonlyArray<Difference>
  /** BT-24 if it changed. */
  readonly specificationId?: { readonly before?: string; readonly after?: string }
  readonly unmapped?: ReadonlyArray<UnmappedContent>
  /** Why a PDF cannot be PDF/A-3. */
  readonly problems?: ReadonlyArray<PdfProblem>
  /** What was changed in the PDF of --pages. */
  readonly changes?: ReadonlyArray<string>
  /** What ZUGFeRD does not allow in the PDF. */
  readonly warnings?: ReadonlyArray<string>
}
/** An invoice that was not created here has no fields to point to, but places in its XML. */
type Issue = InvoiceIssue & { readonly location?: string; readonly line?: number }

interface Command {
  readonly help: string
  readonly options: ParseArgsOptionsConfig
  /** What is wrong with the options, if anything. */
  readonly check: (values: Values) => string | undefined
  /** @param pages the file of --pages @param validator with the rules of --peppol */
  readonly run: (input: Uint8Array, values: Values, pages?: Uint8Array, validator?: BeleglintValidator) => Promise<Outcome>
}
type Values = Readonly<Record<string, string | boolean | undefined>>

const anyOf = (allowed: ReadonlyArray<string>) => new Intl.ListFormat("en", { type: "disjunction" }).format(allowed)
const oneOf = (name: string, value: unknown, allowed: ReadonlyArray<string>) =>
  value === undefined || allowed.includes(String(value)) ? undefined : `--${name} must be ${anyOf(allowed)}, not "${String(value)}"`

/** JSON has no bytes, so files in an invoice are Base64. */
export function* toJson(value: unknown): Generator<string> {
  for (const piece of jsonOf(value, (v) => (v instanceof Uint8Array ? toBase64(v) : v))) yield escape(piece, (hex) => `\\u${hex}`)
  yield "\n"
}

const maxTagsHelp = `      --max-tags <number>     Read invoices with more tags and attributes than
                              usual (default: 1500000)
`
const readOptions = ({ "max-tags": maxTags }: Values) => (maxTags === undefined ? {} : { maxTags: Number(maxTags) })

const peppolHelp = `      --peppol <file or dir>  For the profile peppol: the rules
                              PEPPOL-EN16931-UBL.sch of OpenPeppol, which are
                              not part of beleglint
      --download              With --peppol <dir>: get the rules from OpenPeppol
                              first and save them there
`
const peppolOptions = { peppol: { type: "string" }, download: { type: "boolean" } } satisfies ParseArgsOptionsConfig

/** What is wrong with the profile and the rules for it. @param name of the option with the format */
const profileError = (name: string, { [name]: format, profile, peppol, download }: Values): string | undefined => {
  const wrong = oneOf("profile", profile, PROFILES)
  if (wrong !== undefined) return wrong
  if (profile === "extended" && format === "ubl") return `the ZUGFeRD profile EXTENDED only exists in CII; use --${name} cii or --${name} pdf`
  if (profile !== "peppol") return peppol === undefined && download === undefined ? undefined : `--${peppol === undefined ? "download" : "peppol"} is only for Peppol invoices; use it with --profile peppol`
  if (format !== "ubl") return `Peppol invoices can only be created as UBL; use --${name} ubl`
  if (peppol === undefined) return "a Peppol invoice is checked with the rules of OpenPeppol, which are not part of beleglint; name their file or directory with --peppol, and add --download to get them from OpenPeppol first"
  return peppol === "" ? "--peppol is empty" : undefined
}

// ---------------------------------------------------------------------------------------------

const pdfHelp = `      --language <de|en>      For a PDF: draw its pages in this language
      --pages <file.pdf>      For a PDF: use the pages of this one instead. It
                              is not changed itself
`
const pdfOptions = { language: { type: "string" }, pages: { type: "string" } } satisfies ParseArgsOptionsConfig

/** What is wrong with the format and the options for a PDF. @param name of the option with the format */
const formatError = (name: string, { [name]: format, language, pages }: Values): string | undefined => {
  if (format === undefined) return `--${name} is missing; use ${anyOf(FORMATS)}`
  const wrong = oneOf(name, format, FORMATS) ?? oneOf("language", language, LANGUAGES)
  if (wrong !== undefined) return wrong
  if (format !== "pdf") return language === undefined && pages === undefined ? undefined : `--${pages === undefined ? "language" : "pages"} is only for a PDF; use it with --${name} pdf`
  if (pages === "" || pages === "-") return "--pages must be a PDF file"
  if (language !== undefined && pages !== undefined) return "use either --language to have the pages drawn or --pages to use those of a PDF, not both"
  return language === undefined && pages === undefined ? "a PDF needs pages; use --language de or en to have them drawn, or --pages with a PDF of the invoice" : undefined
}

const ADVICE: Readonly<Record<PdfProblemCode, string>> = {
  "font-not-embedded": "Set the program that writes the PDF to embed its fonts.",
  color: "Export the PDF in RGB.",
  font: "Export the PDF again, if possible as PDF/A.",
  image: "Export the PDF again, if possible as PDF/A.",
  content: "Export the PDF again, if possible as PDF/A.",
  annotation: "Remove what is named here from the PDF, or print it to a new one.",
  form: "Remove what is named here from the PDF, or print it to a new one.",
  structure: "Remove what is named here from the PDF, or print it to a new one.",
}
/** What the messages say to programmers, for the command line. */
const forUsers = (message: string, advice?: Advice) =>
  (advice?.code === "own-pdf" || advice?.code === "other-fonts" ? `${advice.problem} Create the PDF with another program and pass it with --pages.` : message)
    .replace(/ Pass their ICC profile as outputProfile\.$/, "")
    .replace(/^The guideline identifier of the invoice .*/s, '$&. To give it another one, first use "beleglint convert --to cii --profile en16931".')

/** The invoice as a PDF, or why that is not possible. */
const toPdf = async (xml: string | Uint8Array, { language, pages: file }: Values, pages: Uint8Array | undefined, maxTags: { readonly maxTags?: number }): Promise<Omit<Outcome, "title">> => {
  // Only loaded for a PDF. It is large, and most runs have nothing to do with it.
  const { createInvoicePdf, embedInvoice, PdfConformanceError, PdfInputError } = await import("../pdf.ts")
  try {
    const { pdf, changes, warnings } = await (pages ? embedInvoice(pages, xml, maxTags) : createInvoicePdf(xml, { ...maxTags, language: language as "de" | "en" }))
    return { code: 0, output: pdf, ...(changes.length ? { changes } : {}), ...(warnings.length ? { warnings } : {}) }
  } catch (e) {
    const about = pages ? { about: String(file) } : {}
    if (e instanceof PdfConformanceError) {
      const advice = new Set(e.problems.map((p) => ADVICE[p.code]))
      return { code: 1, ...about, error: { name: e.name, message: `The PDF cannot be made PDF/A-3, which ZUGFeRD requires. ${[...advice].join(" ")}` }, problems: e.problems.map((p) => ({ ...p, message: forUsers(p.message) })) }
    }
    if (!(e instanceof PdfInputError)) throw e
    const isUnreadable = e.reason === "pdf" || e.reason === "encrypted"
    // Either of the two can be too large.
    const isAboutPages = isUnreadable || e.reason === "signed" || (e.reason === "size" && !e.message.startsWith("The invoice "))
    return { code: isUnreadable ? 2 : 1, ...(isAboutPages ? about : {}), error: { name: e.name, message: forUsers(e.message, e.advice) } }
  }
}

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
const tryCreate = async (input: unknown, syntax: string, profile: string, validator?: BeleglintValidator, validate = true): Promise<Created> => {
  try {
    // createInvoice checks the input itself.
    return { ok: true, invoice: await createInvoice(input as InvoiceInput, { syntax: syntax as "ubl" | "cii", profile: profile as Profile, validate, ...(validator ? { validator } : {}) }) }
  } catch (e) {
    if (e instanceof InvoiceInputError) return { ok: false, issues: e.issues, error: { name: e.name, message: `The invoice input has problems.${e.omittedIssues ? ` ${e.omittedIssues.toLocaleString("en")} more are not listed.` : ""}` } }
    if (!(e instanceof InvoiceRejectedError)) throw e
    return { ok: false, issues: e.issues, error: { name: e.name, message: `${rejection(e.report)}.` }, xml: e.xml }
  }
}

const hasRemarks = ({ issues, changes, warnings }: Outcome) => Boolean(issues ?? changes ?? warnings)

const create: Command = {
  help: `Create an invoice from JSON and check it with the official rules.

Usage: beleglint create --syntax <ubl|cii> [options] <input.json>
       beleglint create --syntax pdf --language <de|en> [options] <input.json>
       beleglint create --syntax pdf --pages <file.pdf> [options] <input.json>

Takes the input of createInvoice as JSON; - is standard input. The file of an
attachment is Base64. If anything is wrong, nothing is written. A PDF is a
ZUGFeRD/Factur-X file (PDF/A-3b) with the invoice as CII inside.

Options:
      --syntax <ubl|cii|pdf>  Format of the invoice (required)
      --profile <name>        xrechnung (default), en16931, peppol for Peppol BIS
                              Billing 3, which is only UBL, or extended for the
                              ZUGFeRD profile EXTENDED, which is only CII or PDF
${peppolHelp}${pdfHelp}${sharedHelp}${exitCodes(`The invoice was created
  1  The input has problems, the rules reject the invoice, or no correct PDF
     can be made`)}
Fields: https://beleglint.tstr.app/docs/create
`,
  options: { syntax: { type: "string" }, profile: { type: "string" }, ...peppolOptions, ...pdfOptions },
  check: (values) => formatError("syntax", values) ?? profileError("syntax", values),
  run: async (bytes, values, pages, validator) => {
    const { syntax, profile = "xrechnung" } = values
    const { input, issues } = withFiles(parseInput(bytes))
    const created = await tryCreate(input, syntax === "pdf" ? "cii" : String(syntax), String(profile), validator, !issues.length)
    if (created.ok && !issues.length) {
      const { xml, issues: remarks } = created.invoice
      const result: Outcome = syntax === "pdf" ? await toPdf(xml, values, pages, NO_LIMIT) : { code: 0, output: [xml] }
      if (result.error) return { ...result, title: "not created" }
      const outcome = { ...result, ...(remarks.length ? { issues: remarks } : {}) }
      return { ...outcome, ...(hasRemarks(outcome) ? { title: "created, with remarks" } : {}) }
    }
    const error = created.ok ? { name: "InvoiceInputError", message: "The invoice input has problems." } : created.error
    return { code: 1, title: "not created", error, issues: [...issues, ...(created.ok ? [] : created.issues)] }
  },
}

// ---------------------------------------------------------------------------------------------

/** Files next to the invoice in a PDF have no place in XML, nor in a new PDF. @param pages the file of --pages, which can bring them along */
const lostFiles = async (input: Uint8Array, { document }: ReadResult, pages?: Uint8Array, result?: Outcome["output"]): Promise<ReadonlyArray<Difference>> => {
  let lost = document.otherFiles ?? []
  if (lost.length && pages && result instanceof Uint8Array) {
    // By content: one with the name of an invoice gets another, which `changes` says.
    const isIn = (files: Attachment[], bytes: Uint8Array) => {
      const at = files.findIndex((f) => !f.incomplete && Buffer.compare(f.bytes, bytes) === 0)
      if (at >= 0) files.splice(at, 1)
      return at >= 0
    }
    const filesOf = async (pdf: Uint8Array) => {
      const [files, invoice] = [await listAttachments(pdf), await extractInvoiceFromPdf(pdf)]
      // It may be `incomplete` and still whole, for example without its checksum. Other files can have its name.
      const own = invoice.ok ? files.findIndex((f) => f.name === invoice.value.name && Buffer.compare(f.bytes, invoice.value.bytes) === 0) : -1
      return files.filter((_, i) => i !== own)
    }
    const kept = await filesOf(result)
    // Of one that cannot be unpacked, nobody knows what is in it. It is only sure to be kept if the PDF is the same.
    const isSamePdf = Buffer.compare(input, pages) === 0
    lost = (await filesOf(input)).filter((f) => !(f.incomplete ? isSamePdf : isIn(kept, f.bytes))).map((f) => f.name)
  }
  return lost.length ? [{ path: ["document", "otherFiles"], before: lost }] : []
}

/** A CII invoice stays as it is, byte for byte, and gets pages. */
const wrap = async (input: Uint8Array, before: ReadResult, values: Values, pages: Uint8Array | undefined): Promise<Outcome> => {
  const { profile, "allow-differences": allowed } = values
  const title = "not converted"
  if (profile !== undefined)
    return { code: 2, title, error: { name: "UsageError", message: `A CII invoice goes into the PDF as it is, so --profile cannot be used. To change it, first use "beleglint convert --to cii --profile ${String(profile)}".` } }
  const found = isPdfInput(input) ? await extractInvoiceFromPdf(input) : undefined
  const xml = found?.ok ? found.value.bytes : input
  const { NoMatchingRuleSet, validate } = await import("../index.ts")
  const report = await validate(xml, readOptions(values)).catch((e: unknown) => {
    if (!(e instanceof NoMatchingRuleSet)) throw e
    // For example Peppol in CII, which is no profile of ZUGFeRD either.
    throw Object.assign(new Error(`${e.message} For a PDF, first use "beleglint convert --to cii --profile en16931".`), { _tag: e._tag })
  })
  const issues = report.findings.map((f): Issue => ({ path: [], exact: false, source: "rule", severity: f.severity, ruleId: f.ruleId, message: f.message, ...(f.location === undefined ? {} : { location: f.location }), ...(f.line === undefined ? {} : { line: f.line }) }))
  const remarks = issues.length ? { issues } : {}
  if (!report.valid) return { code: 1, title, error: { name: "InvoiceRejectedError", message: `${rejection(report)}.` }, ...remarks }
  const result = await toPdf(xml, values, pages, readOptions(values))
  if (result.error) return { ...result, title }
  const differences = await lostFiles(input, before, pages, result.output)
  const said = { ...remarks, ...(differences.length ? { differences } : {}) }
  if (differences.length && !allowed) return { code: 1, title, error: DIFFERENT, ...said }
  const outcome = { ...result, ...said }
  return { ...outcome, ...(differences.length ? { title: "converted, with differences" } : hasRemarks(outcome) ? { title: "converted, with remarks" } : {}) }
}

/** Keeps the kind of invoice, as far as the format has it. */
const defaultProfile = (specificationId: string | undefined, to: Values[string]): Profile =>
  specificationId?.includes("xrechnung") ? "xrechnung" : to !== "ubl" && /:(?:factur-x\.eu:1p0|zugferd\.de:2p0):extended$/.test(specificationId ?? "") ? "extended" : "en16931"

/** For a profile without fields for them. The comparison then says that they are missing. */
const withoutExtended = ({ deliveryNoteReference: _, ...invoice }: ReceivedInvoice): ReceivedInvoice => ({ ...invoice, lines: invoice.lines.map(({ orderReference: _order, deliveryNoteReference: _note, ...line }) => line) })

const DIFFERENT = { name: "DifferenceError", message: "The result would differ from the invoice. Use --allow-differences to write it anyway." }

const convert: Command = {
  help: `Convert an invoice to UBL, CII or PDF and check it with the official rules.

Usage: beleglint convert --to <ubl|cii> [options] <file>
       beleglint convert --to pdf --language <de|en> [options] <file>
       beleglint convert --to pdf --pages <file.pdf> [options] <file>

Takes a UBL or CII invoice or a ZUGFeRD/Factur-X PDF; - is standard input. The
result is read again and compared. If the two differ in anything, all
differences are listed and nothing is written.

A PDF is a ZUGFeRD/Factur-X file (PDF/A-3b) with the invoice as CII inside. An
invoice that is CII already is put into it unchanged.

Options:
      --to <ubl|cii|pdf>      Format of the result (required)
      --profile <name>        xrechnung, en16931, peppol (Peppol BIS Billing 3,
                              only UBL) or extended (ZUGFeRD EXTENDED, only CII
                              or PDF). Default: xrechnung for an XRechnung,
                              extended for an EXTENDED invoice if the result is
                              CII, otherwise en16931
      --allow-differences     Write the result even if it differs. It must still
                              follow the rules
${peppolHelp}${pdfHelp}${maxTagsHelp}${sharedHelp}${exitCodes(`The invoice was converted. Any differences were allowed
  1  Something would be lost or changed, the result breaks the rules, or no
     correct PDF can be made`)}`,
  options: { to: { type: "string" }, profile: { type: "string" }, "allow-differences": { type: "boolean" }, "max-tags": { type: "string" }, ...peppolOptions, ...pdfOptions },
  check: (values) => formatError("to", values) ?? profileError("to", values) ?? maxTagsError(values["max-tags"]),
  run: async (bytes, values, pages, validator) => {
    const { to, profile, "allow-differences": allowed } = values
    const before = await readInvoice(bytes, readOptions(values))
    if (to === "pdf" && before.document.syntax === "cii") return wrap(bytes, before, values, pages)
    const { specificationId } = before.document
    const target = String(profile ?? defaultProfile(specificationId, to))
    const created = await tryCreate(target === "extended" ? before.invoice : withoutExtended(before.invoice), to === "pdf" ? "cii" : String(to), target, validator)
    const xml = created.ok ? created.invoice.xml : created.xml
    const after = xml === undefined ? undefined : await readInvoice(xml, NO_LIMIT)
    const result: Outcome | undefined = !created.ok ? undefined : to === "pdf" ? await toPdf(created.invoice.xml, values, pages, NO_LIMIT) : { code: 0, output: [created.invoice.xml] }
    if (result?.error) return { ...result, title: "not converted" }
    const differences = [...(await lostFiles(bytes, before, pages, result?.output)), ...(after ? compareInvoices(before, after) : before.unmapped.map((content, i): Difference => ({ path: ["unmapped", i], before: content })))]
    const said = {
      ...(differences.length ? { differences } : {}),
      ...(after && after.document.specificationId !== specificationId ? { specificationId: { ...(specificationId === undefined ? {} : { before: specificationId }), after: after.document.specificationId! } } : {}),
    }
    if (!created.ok) return { code: 1, title: "not converted", error: created.error, issues: created.issues, ...said }
    const { issues } = created.invoice
    const remarks = issues.length ? { issues } : {}
    if (differences.length && !allowed)
      return { code: 1, title: "not converted", error: DIFFERENT, ...remarks, ...said }
    const outcome = { ...result!, ...remarks, ...said }
    return { ...outcome, ...(hasRemarks(outcome) || Object.keys(said).length ? { title: differences.length ? "converted, with differences" : "converted" } : {}) }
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

const placeOf = ({ path, location, line }: Issue) => (path.length ? ` ${bold(clean(formatPath(path)))}` : location !== undefined ? ` at ${clean(location)}` : line !== undefined ? ` at line ${line}` : "")

function* format(file: string, { title, error, issues = [], differences = [], specificationId, unmapped = [], problems = [], changes = [], warnings = [] }: Outcome): Generator<string> {
  yield `${bold(file === "-" ? "standard input" : clean(file))}: ${(error ? red : yellow)(clean(title ?? "failed"))}\n`
  if (error) yield `  ${clean(error.message)}\n`
  for (const i of issues) yield `  ${(i.severity === "error" ? red : i.severity === "warning" ? yellow : dim)(i.severity)}${placeOf(i)}: ${clean(i.ruleId && i.message.startsWith(`[${i.ruleId}]`) ? i.message.slice(i.ruleId.length + 2).replace(/^\s*-?\s*/, "") : i.message)}${i.ruleId ? dim(` [${clean(i.ruleId)}]`) : ""}\n`
  for (const d of differences) yield `  ${yellow("difference")} ${showDifference(d)}\n`
  if (specificationId) yield `  ${dim("specification")} ${show(specificationId.before)} → ${show(specificationId.after)}\n`
  for (const p of problems) yield `  ${red("error")}${p.page === undefined ? "" : ` on page ${p.page}`}: ${clean(p.message)}${dim(` [${p.code}]`)}\n`
  for (const w of warnings) yield `  ${yellow("warning")}: ${clean(w)}\n`
  for (const c of changes) yield `  ${dim("changed")}: ${clean(c)}\n`
  for (const u of unmapped) yield `  ${yellow("unmapped")} ${showUnmapped(u)}\n`
}

export const runCommand = async (name: CommandName, args: ReadonlyArray<string>): Promise<number> => {
  const command: Command = commands[name]
  let parsed
  try {
    parsed = parseArgs({ args: [...args], allowPositionals: true, options: { ...command.options, ...shared } })
  } catch (e) {
    return usageError(optionError(e, name), name)
  }
  const values = parsed.values as Values & { readonly output?: string; readonly pages?: string; readonly peppol?: string; readonly download?: boolean; readonly force?: boolean; readonly json?: boolean }
  const { output = "-", pages, peppol, download, force = false, json } = values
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

  const isPdf = (values.to ?? values.syntax) === "pdf"
  if (isPdf) {
    if (await isTerminal(output).catch(() => false)) return usageError("a PDF cannot be shown in a terminal; write it to a file with --output invoice.pdf", name)
    // Even with --force: nobody wants to lose the original, and the PDF could not be made again.
    for (const input of pages === undefined ? [file] : [file, pages]) if (await isSameFile(output, input)) return usageError(`${output === "-" ? "standard output" : output} is what the PDF is made from and is never replaced; write to another file`, name)
  }

  const report = async (input: string, outcome: Outcome, written: boolean) => {
    const { code, title, output: _, unmapped, about = input, ...details } = outcome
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
  let validator
  if (peppol !== undefined) {
    const { peppolRuleSets, savePeppolRules, UsageError } = await import("./peppol.ts")
    try {
      // With --json, standard error is for the report alone.
      const saved = download ? await savePeppolRules(peppol) : ""
      if (!json) process.stderr.write(saved)
      validator = (await import("../index.ts")).createValidator({ customRuleSets: await peppolRuleSets(peppol) })
    } catch (e) {
      return e instanceof UsageError ? usageError(e.message, name) : failed(peppol, "could not be used", e)
    }
  }
  let pdf
  if (pages !== undefined)
    try {
      pdf = await readFile(pages)
    } catch (e) {
      return failed(pages, "could not be read", e)
    }
  let outcome
  try {
    outcome = await command.run(file === "-" ? await buffer(process.stdin) : await readFile(file), values, pdf, validator)
  } catch (e) {
    return failed(file, name === "read" ? "could not be read" : name === "create" ? "not created" : "not converted", e)
  }
  if (outcome.output === undefined) return report(file, outcome, false)
  if (output === "-") {
    // JSON is escaped already. XML stays as it is, unless a terminal would act on it.
    // Reported here, not where cli.ts ends the run, so that nothing says "written" before it is.
    process.stdout.removeAllListeners("error").on("error", () => {})
    let e: Error | null | undefined
    for (const piece of outcome.output instanceof Uint8Array ? [outcome.output] : chunks(outcome.output)) {
      e = await new Promise((resolve) => process.stdout.write(process.stdout.isTTY && typeof piece === "string" ? escape(piece, (hex) => `&#x${hex};`) : piece, resolve))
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
