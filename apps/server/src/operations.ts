// What the API does with an invoice. Runs in a worker (worker.ts), one request at a time.
//
// To add an operation, such as reading an invoice: add it here under its path and describe it in
// openapi.ts, which is also where the HTTP server takes its routes from. An option of an existing
// one, such as another output format of /v1/create, is a new property of its request.
import { createValidator, InputError, NoMatchingRuleSet, RuleSetNotFound, type ValidateOptions } from "beleglint"
import { createInvoice, InvoiceInputError, InvoiceRejectedError, type InvoiceInput, type InvoiceIssue } from "beleglint/create"
import { ApiError } from "./errors.ts"

/** Returns the body of a 200 answer, which is sent as JSON. */
type Operation = (body: Uint8Array, query: URLSearchParams) => Promise<unknown>

const validator = createValidator()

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
    if (e instanceof InputError) throw new ApiError("not-an-invoice", e.message)
    if (e instanceof RuleSetNotFound) throw new ApiError("unknown-rule-set", `${e.message}. Available: ${(await validator.ruleSets()).map((r) => `${r.id}@${r.version}`).join(", ")}`)
    if (e instanceof NoMatchingRuleSet)
      throw new ApiError("no-matching-rules", e.message, { ...(e.specificationId ? { specificationId: e.specificationId } : {}), ...(e.profile ? { profile: e.profile } : {}) })
    throw e
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** JSON has no bytes, so attachments arrive as Base64. Anything else is left for createInvoice to report. */
const withAttachments = (invoice: unknown): unknown => {
  if (!isObject(invoice) || !Array.isArray(invoice.attachments)) return invoice
  const issues: InvoiceIssue[] = []
  const attachments = invoice.attachments.map((attachment: unknown, i) => {
    if (!isObject(attachment) || attachment.content === undefined) return attachment
    const content = typeof attachment.content === "string" ? Buffer.from(attachment.content, "base64") : undefined
    if (content?.toString("base64") === attachment.content) return { ...attachment, content }
    issues.push({ path: ["attachments", i, "content"], exact: true, source: "input", severity: "error", message: "Expected the file as Base64, with padding and without line breaks." })
    return attachment
  })
  if (issues.length) throw new InvoiceInputError(issues)
  return { ...invoice, attachments }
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

const create: Operation = async (body, query) => {
  only(query.keys(), [], "query parameter")
  let request: unknown
  try {
    request = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body), exact)
  } catch (e) {
    if (e instanceof ApiError) throw e
    // The reason would quote the invoice.
    throw new ApiError("bad-request", "The body is not JSON in UTF-8.")
  }
  if (!isObject(request)) throw new ApiError("bad-request", 'Expected an object such as {"syntax": "ubl", "invoice": {…}}.')
  only(Object.keys(request), ["syntax", "invoice"], "property")
  const { syntax, invoice } = request
  if (syntax !== "ubl" && syntax !== "cii") throw new ApiError("bad-request", 'syntax must be "ubl" or "cii".')
  if (!isObject(invoice)) throw new ApiError("bad-request", "invoice must be an object.")
  try {
    return await createInvoice(withAttachments(invoice) as InvoiceInput, { syntax, validator })
  } catch (e) {
    if (e instanceof InvoiceInputError) throw new ApiError("invalid-input", e.message, { issues: e.issues })
    if (e instanceof InvoiceRejectedError) throw new ApiError("rejected", e.message, { issues: e.issues })
    throw e
  }
}

export const operations: Readonly<Record<string, Operation>> = { "/v1/validate": validate, "/v1/create": create }
