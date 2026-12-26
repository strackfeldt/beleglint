// What the API does with an invoice. Runs in a worker (worker.ts), one request at a time.
//
// To add an operation: add it here under its path and describe it in
// openapi.ts, which is also where the HTTP server takes its routes from. An option of an existing
// one is a new property of its request.
import { workerData } from "node:worker_threads"
import { type Advice, createValidator, InputError, NoMatchingRuleSet, RuleSetNotFound, type ValidateOptions } from "beleglint"
import { createInvoice, InvoiceInputError, InvoiceRejectedError, type InvoiceInput, type InvoiceIssue } from "beleglint/create"
import { createInvoicePdf, embedInvoice, OutputProfileError, PdfConformanceError, PdfInputError, type InvoicePdf } from "beleglint/pdf"
import { InputError as ReadError, readInvoice, type ReadResult } from "beleglint/read"
import { ApiError } from "./errors.ts"
import type { WorkerData } from "./worker.ts"

/** Returns the body of a 200 answer, which is sent as JSON. */
type Operation = (body: Uint8Array, query: URLSearchParams) => Promise<unknown>

const validator = createValidator({ customRuleSets: (workerData as WorkerData | null)?.customRuleSets ?? [] }) // null in tests

/** What beleglint advises is for programmers: its options and functions. This is what users of the server can do. */
const advice: Readonly<Record<Advice["code"], string>> = {
  "peppol-rules": " This server has no rules for it. Whoever runs it can add them with the setting BELEGLINT_PEPPOL_RULES: https://beleglint.tstr.app/docs/server#peppol",
  "raise-max-tags": "",
  "own-pdf": " Use /v1/embed with a PDF of your own.",
  "other-fonts": " Use /v1/embed with a PDF of your own.",
}
const messageOf = (e: Error & { readonly advice?: Advice }) => (e.advice ? e.advice.problem + advice[e.advice.code] : e.message)

/** Load and compile the rules, so that the first request does not wait for it. */
export const warmUp = async () => {
  for (const id of new Set((await validator.ruleSets()).map((r) => r.id))) await validator.warmUp(id)
}

// A misspelt option must not be ignored: the invoice would be checked with other rules than asked for.
const only = (given: Iterable<string>, known: ReadonlyArray<string>, what: string) => {
  const seen = new Set<string>()
  for (const name of given) {
    if (!known.includes(name)) throw new ApiError("bad-request", `Unknown ${what} ${JSON.stringify(name)}. Known: ${known.join(", ")}.`)
    if (seen.has(name)) throw new ApiError("bad-request", `The ${what} "${name}" is given twice.`)
    seen.add(name)
  }
}

const isDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

const validate: Operation = async (body, query) => {
  only(query.keys(), ["ruleSet", "date"], "query parameter")
  const ruleSet = query.get("ruleSet")
  const date = query.get("date")
  if (ruleSet === "") throw new ApiError("bad-request", "ruleSet is empty.")
  if (date !== null && !isDate(date)) throw new ApiError("bad-request", "date must be a date like 2026-12-31.")
  const options: ValidateOptions = { ...(ruleSet === null ? {} : { ruleSet }), ...(date === null ? {} : { date }) }
  try {
    return await validator.validate(body, options)
  } catch (e) {
    if (e instanceof InputError) throw new ApiError("not-an-invoice", messageOf(e))
    if (e instanceof RuleSetNotFound) throw new ApiError("unknown-rule-set", `${e.message}. Available: ${(await validator.ruleSets()).map((r) => `${r.id}@${r.version}`).join(", ")}`)
    if (e instanceof NoMatchingRuleSet)
      throw new ApiError("no-matching-rules", messageOf(e), { ...(e.specificationId ? { specificationId: e.specificationId } : {}), ...(e.profile ? { profile: e.profile } : {}) })
    throw e
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

// JSON has no bytes, so files are Base64 in requests and answers.
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64")
const fromBase64 = (value: unknown): Buffer | undefined => {
  const bytes = typeof value === "string" ? Buffer.from(value, "base64") : undefined
  return bytes?.toString("base64") === value ? bytes : undefined
}

/** Anything but the files is left for createInvoice to report. */
const withAttachments = (invoice: unknown): unknown => {
  if (!isObject(invoice) || !Array.isArray(invoice.attachments)) return invoice
  const issues: InvoiceIssue[] = []
  const attachments = invoice.attachments.map((attachment: unknown, i) => {
    if (!isObject(attachment) || attachment.content === undefined) return attachment
    const content = fromBase64(attachment.content)
    if (content) return { ...attachment, content }
    issues.push({ path: ["attachments", i, "content"], exact: true, source: "input", severity: "error", message: "Expected the file as Base64, with padding and without line breaks." })
    return attachment
  })
  if (issues.length) throw new InvoiceInputError(issues)
  return { ...invoice, attachments }
}

const read: Operation = async (body, query) => {
  only(query.keys(), [], "query parameter")
  let result: ReadResult
  try {
    result = await readInvoice(body)
  } catch (e) {
    if (e instanceof ReadError) throw new ApiError("not-an-invoice", messageOf(e))
    throw e
  }
  const { attachments } = result.invoice
  if (!attachments) return result
  return { ...result, invoice: { ...result.invoice, attachments: attachments.map((a) => (a.content ? { ...a, content: toBase64(a.content) } : a)) } }
}

/** Digits without leading and trailing zeros, and the power of ten: equal for equal decimals. */
const canonical = (text: string) => {
  const [, whole, fraction = "", exponent = "0"] = /^-?(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text)!
  const digits = (whole + fraction).replace(/^0+/, "")
  const short = digits.replace(/0+$/, "")
  return short && `${short}e${Number(exponent) - fraction.length + digits.length - short.length}`
}

/** JavaScript rounds a number with too many digits, which could change the amount due by a cent. */
const exact = (_: string, value: unknown, context?: { readonly source?: string }) => {
  const source = context?.source
  if (typeof value === "number" && source !== undefined && (source.length > 100 || !Number.isFinite(value) || canonical(source) !== canonical(String(value))))
    throw new ApiError("bad-request", `The number ${source.slice(0, 100)} has more digits than JSON numbers can hold reliably. Send it as a string.`)
  return value
}

/** The properties of a request in JSON. */
const parse = (body: Uint8Array, known: ReadonlyArray<string>, example: string): Record<string, unknown> => {
  let request: unknown
  try {
    request = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body), exact)
  } catch (e) {
    if (e instanceof ApiError) throw e
    // The reason would quote the invoice.
    throw new ApiError("bad-request", "The body is not JSON in UTF-8.")
  }
  if (!isObject(request)) throw new ApiError("bad-request", `Expected an object such as ${example}.`)
  only(Object.keys(request), known, "property")
  return request
}

const languageOf = (value: unknown): "de" | "en" => {
  if (value !== "de" && value !== "en") throw new ApiError("bad-request", 'language must be "de" or "en".')
  return value
}

const pdfAnswer = async (create: () => Promise<InvoicePdf>) => {
  try {
    const { pdf, ...rest } = await create()
    return { pdf: toBase64(pdf), ...rest }
  } catch (e) {
    if (e instanceof PdfInputError) throw new ApiError("unusable-input", messageOf(e), { reason: e.reason })
    if (e instanceof PdfConformanceError) throw new ApiError("not-pdfa", e.message, { problems: e.problems })
    if (e instanceof OutputProfileError) throw new ApiError("bad-request", e.message)
    throw e
  }
}

const create: Operation = async (body, query) => {
  only(query.keys(), [], "query parameter")
  const { syntax, profile = "xrechnung", zugferd, invoice } = parse(body, ["syntax", "profile", "zugferd", "invoice"], '{"syntax": "ubl", "invoice": {…}}')
  if (syntax !== "ubl" && syntax !== "cii") throw new ApiError("bad-request", 'syntax must be "ubl" or "cii".')
  if (profile !== "xrechnung" && profile !== "en16931") throw new ApiError("bad-request", 'profile must be "xrechnung" or "en16931".')
  if (!isObject(invoice)) throw new ApiError("bad-request", "invoice must be an object.")
  let language: "de" | "en" | undefined
  if (zugferd !== undefined) {
    if (!isObject(zugferd)) throw new ApiError("bad-request", 'zugferd must be an object such as {"language": "de"}.')
    only(Object.keys(zugferd), ["language"], "property of zugferd")
    language = languageOf(zugferd.language)
    if (syntax !== "cii") throw new ApiError("bad-request", 'A ZUGFeRD PDF needs the invoice as CII: use "syntax": "cii".')
  }
  try {
    // createInvoice checks every field, whatever the type says.
    const created = await createInvoice(withAttachments(invoice) as InvoiceInput, { syntax, profile, validator })
    return language ? { ...created, zugferd: await pdfAnswer(() => createInvoicePdf(created.xml, { language })) } : created
  } catch (e) {
    if (e instanceof InvoiceInputError) throw new ApiError("invalid-input", e.message, { issues: e.issues })
    if (e instanceof InvoiceRejectedError) throw new ApiError("rejected", e.message, { issues: e.issues })
    throw e
  }
}

const createPdf: Operation = async (body, query) => {
  only(query.keys(), ["language"], "query parameter")
  const language = languageOf(query.get("language"))
  return pdfAnswer(() => createInvoicePdf(body, { language }))
}

const embed: Operation = async (body, query) => {
  only(query.keys(), [], "query parameter")
  const request = parse(body, ["pdf", "xml", "allowNonConformant", "outputProfile"], '{"pdf": "…", "xml": "…"}')
  const file = (name: string) => {
    const bytes = request[name] ? fromBase64(request[name]) : undefined
    if (!bytes) throw new ApiError("bad-request", `${name} must be a file as Base64, with padding and without line breaks.`)
    return bytes
  }
  const { xml, allowNonConformant = false } = request
  if (typeof xml !== "string") throw new ApiError("bad-request", "xml must be the invoice as text, not as Base64.")
  if (typeof allowNonConformant !== "boolean") throw new ApiError("bad-request", "allowNonConformant must be true or false.")
  const pdf = file("pdf")
  const outputProfile = request.outputProfile === undefined ? {} : { outputProfile: file("outputProfile") }
  return pdfAnswer(() => embedInvoice(pdf, xml, { allowNonConformant, ...outputProfile }))
}

export const operations: Readonly<Record<string, Operation>> = {
  "/v1/validate": validate,
  "/v1/read": read,
  "/v1/create": create,
  "/v1/create-pdf": createPdf,
  "/v1/embed": embed,
}
