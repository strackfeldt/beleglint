import { createValidator, rulesFromUrl, type Report } from "beleglint"

export type Request = { readonly id: number; readonly file: File }
export type Answer = { readonly ready: true } | { readonly id: number; readonly report: Report } | { readonly id: number; readonly error: string }

const answer = (message: Answer) => self.postMessage(message)

// One for all files: it keeps the rules it has loaded and compiled.
const validator = createValidator({ rules: rulesFromUrl(new URL("/rules/", self.location.origin)) })

self.onmessage = async ({ data: { id, file } }: MessageEvent<Request>) => {
  try {
    answer({ id, report: await validator.validate(await file.arrayBuffer()) })
  } catch (error) {
    // Not an invoice, for example, or the rules could not be loaded. The message says which.
    answer({ id, error: error instanceof Error ? error.message : String(error) })
  }
}

answer({ ready: true }) // from now on, messages arrive
