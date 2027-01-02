// Reads and changes the fields of one invoice, off the main thread.
import type { Locale } from "@/lib/i18n"
import { PdfRefusal, WithoutLines, type DrawRefusal, type Values } from "./fields"
import { fieldsIn, fixInvoice, type Fields, type Fixed } from "./fix"

export interface FixRequest {
  readonly bytes: Uint8Array
  /** Without them, the fields are only read. */
  readonly values?: Values
  readonly locale: Locale
}
export type FixResponse =
  | { readonly ok: true; readonly fields: Fields }
  | { readonly ok: true; readonly fixed: Fixed }
  | { readonly ok: false; readonly message: string; readonly isWithoutLines?: boolean; readonly refusal?: DrawRefusal }

const post = (response: FixResponse) => (self as unknown as Worker).postMessage(response)

self.onmessage = async ({ data: { bytes, values, locale } }: MessageEvent<FixRequest>) => {
  try {
    post(values ? { ok: true, fixed: await fixInvoice(bytes, values, locale) } : { ok: true, fields: await fieldsIn(bytes) })
  } catch (e) {
    post({
      ok: false,
      message: (e instanceof Error ? e.message : String(e)).slice(0, 500),
      isWithoutLines: e instanceof WithoutLines,
      ...(e instanceof PdfRefusal ? { refusal: e.refusal } : {}),
    })
  }
}
// Bundlers may load this code after the worker has started; messages sent before now are lost.
;(self as unknown as Worker).postMessage("ready")
