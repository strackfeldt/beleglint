// Checking a file, and what people do with it afterwards. Another program can replace the file in between, and the
// verdict in the window would then stand beside another invoice. So each check notes what it read, and later steps
// only go on with the same content. Without Electron, so that tests can run it.
import type { Checked, CheckedInvoice, CheckedPdf, ValidateOptions } from "../shared/types.ts"
import type { Locale } from "../shared/decimal.ts"
import type { Engine } from "./engine-client.ts"
import { readInvoice } from "./files.ts"

const load = async (path: string) => {
  try {
    const bytes = await readInvoice(path)
    return { bytes, fingerprint: Buffer.from(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)).toString("hex") }
  } catch (e) {
    return { message: (e as Error).message }
  }
}

export const createChecks = (engine: Pick<Engine, "validate" | "read" | "preparePdf">) => ({
  check: async (path: string, options: ValidateOptions): Promise<Checked> => {
    const file = await load(path)
    if (!file.bytes) return { ok: false, error: { kind: "ReadError", message: file.message } }
    const result = await engine.validate(file.bytes, options).catch((e: Error) => ({ ok: false as const, error: { kind: "other" as const, message: e.message } }))
    return { ...result, fingerprint: file.fingerprint }
  },
  /** `fingerprint`: that of the check; missing if the file could not be read then. */
  read: async (path: string, fingerprint: string | undefined): Promise<CheckedInvoice> => {
    const file = await load(path)
    if (file.fingerprint !== fingerprint) return { ok: false, kind: "changed" }
    if (!file.bytes) return { ok: false, kind: "other", message: file.message }
    return engine.read(file.bytes).catch((e: Error) => ({ ok: false, kind: "other", message: e.message }))
  },
  preparePdf: async (path: string, language: Locale, fingerprint: string | undefined): Promise<CheckedPdf> => {
    const file = await load(path)
    if (file.fingerprint !== fingerprint) return { status: "changed" }
    if (!file.bytes) return { status: "unchecked", error: { kind: "ReadError", message: file.message } }
    return engine.preparePdf(file.bytes, { language }).catch((e: Error) => ({ status: "failed", message: e.message }))
  },
})
