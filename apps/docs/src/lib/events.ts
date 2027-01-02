// What visitors do with the tools, counted in Vercel Web Analytics, which adds the page itself. The privacy policy
// says what is sent: change both together. Nothing here may say anything about the invoice that was opened, not even
// whether it is valid. Only a corrected one is known to be: it cannot be saved or sent before.
import { track } from "@vercel/analytics"

interface Events {
  "Desktop download": { system: string }
  /** A check of a file ended. `failed`: it could not be checked. That an invoice has errors is not sent. */
  "Invoice check": { files: "one" | "many"; outcome: "completed" | "failed" }
  "Invoice view": undefined
  /** It was asked for. Not that it was saved: a PDF is only made of a valid invoice. */
  "Invoice conversion": { to: "ubl" | "cii" | "pdf" }
  /** A tool was opened, after the questions or directly. */
  "Correction start": { path: "send" | "resend" | "request"; via: "guide" | "direct" }
  "Correction check": { path: "send" | "resend" }
  "Correction save": { path: "send" | "resend" }
  "Correction email": { path: "resend" | "request"; action: "open" | "copy" }
}

export const count = <Name extends keyof Events>(name: Name, ...[details]: Events[Name] extends undefined ? [] : [Events[Name]]) => track(name, details)

const samples = new WeakSet<File>()
/** Our own sample says nothing about the use of the tools, so opening it is not counted. */
export const markSample = (file: File) => (samples.add(file), file)
export const isSample = (file: File) => samples.has(file)
