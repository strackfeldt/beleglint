// Draws the PDF of one invoice, off the main thread. The page loads this code when someone wants a PDF.
import type { Locale } from "@/lib/i18n"
import { drawPdf, type Drawn } from "./pdf"

export interface PdfRequest {
  readonly xml: Uint8Array | string
  readonly language: Locale
  readonly specificationId: string | undefined
}
export type PdfResponse = ({ readonly ok: true } & Drawn) | { readonly ok: false; readonly message: string }

const post = (response: PdfResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(response, transfer)

self.onmessage = async ({ data: { xml, language, specificationId } }: MessageEvent<PdfRequest>) => {
  try {
    const drawn = await drawPdf(xml, language, specificationId)
    post({ ok: true, ...drawn }, "pdf" in drawn ? [drawn.pdf.buffer as ArrayBuffer] : [])
  } catch (e) {
    post({ ok: false, message: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
  }
}
// Bundlers may load this code after the worker has started; messages sent before now are lost.
;(self as unknown as Worker).postMessage("ready")
