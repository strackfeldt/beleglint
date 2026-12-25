// Reads one invoice, off the main thread: a large or malicious file must not freeze the page.
import { InputError, readInvoice, type ReadResult } from "beleglint/read"
import { withoutInvisible } from "./untrusted"

export type ReadResponse = { readonly ok: true; readonly result: ReadResult } | { readonly ok: false; readonly error: { readonly kind: "input" | "other"; readonly message: string } }

const post = (response: ReadResponse) => (self as unknown as Worker).postMessage(response)

self.onmessage = async ({ data }: MessageEvent<Uint8Array>) => {
  try {
    post({ ok: true, result: withoutInvisible(await readInvoice(data)) })
  } catch (e) {
    post({ ok: false, error: { kind: e instanceof InputError ? "input" : "other", message: (e instanceof Error ? e.message : String(e)).slice(0, 500) } })
  }
}
// Bundlers may load this code after the worker has started; messages sent before now are lost.
;(self as unknown as Worker).postMessage("ready")
