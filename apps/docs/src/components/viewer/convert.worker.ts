// Writes one invoice in the other syntax, off the main thread.
import { convertInvoice, type Converted, type Target } from "./convert"
import { withoutInvisible } from "./untrusted"

export interface ConvertRequest {
  readonly bytes: Uint8Array
  readonly to: Target
}
export type ConvertResponse = { readonly ok: true; readonly converted: Converted } | { readonly ok: false; readonly message: string }

const post = (response: ConvertResponse) => (self as unknown as Worker).postMessage(response)

self.onmessage = async ({ data: { bytes, to } }: MessageEvent<ConvertRequest>) => {
  try {
    const converted = await convertInvoice(bytes, to)
    // Only what is shown is changed, not the file.
    const { xml } = converted
    post({ ok: true, converted: { ...withoutInvisible(converted), ...(xml === undefined ? {} : { xml }) } as Converted })
  } catch (e) {
    post({ ok: false, message: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
  }
}
// Bundlers may load this code after the worker has started; messages sent before now are lost.
;(self as unknown as Worker).postMessage("ready")
