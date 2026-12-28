// The requests to the beleglint server. It describes all of them at /openapi.json.
const url = process.env.BELEGLINT_URL ?? "http://127.0.0.1:8080"

/** The server answered with an error. `code` is for programs, `message` for people. */
export class BeleglintError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const post = async <T>(path: string, body: Uint8Array<ArrayBuffer> | string): Promise<T> => {
  const response = await fetch(new URL(path, url), { method: "POST", body, headers: { "content-type": "application/octet-stream" }, signal: AbortSignal.timeout(90_000) })
  if (!response.ok) {
    const { error } = (await response.json()) as { error: { code: string; message: string } }
    throw new BeleglintError(response.status, error.code, error.message)
  }
  return (await response.json()) as T
}

// Only the fields that this app uses.
interface Report {
  readonly valid: boolean
  readonly complete: boolean
  readonly findings: ReadonlyArray<{ readonly severity: string; readonly ruleId: string; readonly message: string }>
}
interface Content {
  readonly invoice: { readonly number?: string; readonly dueDate?: string; readonly seller?: { readonly name?: string } }
  readonly totals: { readonly due?: string }
}

/** An invalid invoice is a normal answer with `valid: false`, not an error. */
export const validate = (file: Uint8Array<ArrayBuffer>) => post<Report>("/v1/validate", file)

/** Does not check the invoice, and any field can be missing. */
export const read = (file: Uint8Array<ArrayBuffer>) => post<Content>("/v1/read", file)

/** Checks the invoice with the official rules, and returns it as ZUGFeRD PDF. */
export const createPdf = async (invoice: object) => {
  const { zugferd } = await post<{ readonly zugferd: { readonly pdf: string } }>("/v1/create", JSON.stringify({ syntax: "cii", zugferd: { language: "de" }, invoice }))
  return Buffer.from(zugferd.pdf, "base64")
}
