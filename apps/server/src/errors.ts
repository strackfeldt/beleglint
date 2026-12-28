import type { InvoiceIssue } from "beleglint/create"
import type { PdfInputError, PdfProblem } from "beleglint/pdf"

/** Every error code of the API and its HTTP status. Codes are part of the interface; messages are not. */
export const errorCodes = {
  "bad-request": 400,
  "unknown-rule-set": 400,
  "not-found": 404,
  "method-not-allowed": 405,
  "request-timeout": 408,
  "too-large": 413,
  "unsupported-media-type": 415,
  "not-an-invoice": 422,
  "no-matching-rules": 422,
  "invalid-input": 422,
  rejected: 422,
  "unusable-input": 422,
  "not-pdfa": 422,
  "limit-exceeded": 422,
  "headers-too-large": 431,
  internal: 500,
  busy: 503,
} as const

export type ErrorCode = keyof typeof errorCodes

export interface ErrorDetails {
  /** With `invalid-input` and `rejected`. */
  readonly issues?: ReadonlyArray<InvoiceIssue>
  readonly omittedIssues?: number
  /** With `no-matching-rules`, if known. */
  readonly specificationId?: string
  readonly profile?: string
  /** With `unusable-input`. */
  readonly reason?: PdfInputError["reason"]
  /** With `not-pdfa`. */
  readonly problems?: ReadonlyArray<PdfProblem>
}

export interface ErrorBody {
  readonly error: { readonly code: ErrorCode; readonly message: string } & ErrorDetails
}

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly details: ErrorDetails
  constructor(code: ErrorCode, message: string, details: ErrorDetails = {}) {
    super(message)
    this.code = code
    this.details = details
  }
  get status(): number {
    return errorCodes[this.code]
  }
  get body(): ErrorBody {
    return { error: { code: this.code, message: this.message, ...this.details } }
  }
}

/** Where an error happened, without its message, which may quote the invoice. */
export const traceOf = (e: unknown): string => {
  if (!(e instanceof Error)) return "unknown error"
  const stack = e.stack ?? ""
  const end = stack.indexOf(e.message) + e.message.length
  const frames = stack.includes(e.message) ? stack.slice(end).split("\n").filter((line) => /^ {4}at /.test(line)) : []
  return [e.constructor.name, ...frames].join("\n")
}
