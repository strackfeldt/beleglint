// The document as an object, without the errors of a particular API: bytes → document → reader.
import { parseInputAsync } from "../input.ts"
import { withMissing } from "../lazy.ts"
import { extractInvoiceFromPdf, isPdf } from "../pdf/extract.ts"
import type { Input, Syntax } from "../types.ts"
import { fromCii } from "./cii.ts"
import { track } from "./cursor.ts"
import { CII_TERMS, UBL_TERMS } from "./terms.ts"
import type { ReadDocument, ReadResult, ReceivedInvoice, StatedTotals } from "./types.ts"
import { fromUbl } from "./ubl.ts"

/** What the readers of both syntaxes return. */
export interface Body {
  readonly specificationId: string | undefined
  readonly businessProcess: string | undefined
  readonly invoice: ReceivedInvoice
  readonly totals: StatedTotals
}

const SYNTAXES: Readonly<Record<string, Syntax>> = { "ubl:Invoice": "ubl-invoice", "cn:CreditNote": "ubl-creditnote", "rsm:CrossIndustryInvoice": "cii" }

export type ReadOutcome = { readonly ok: true; readonly value: ReadResult } | { readonly ok: false; readonly error: string }

/** The names of the other files in a PDF, which parseInputAsync does not tell. */
const extract = async (input: Input): Promise<{ xml: Input; pdf?: Pick<ReadDocument, "attachment" | "otherFiles"> } | { error: string }> => {
  if (typeof input === "string") return { xml: input }
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (!isPdf(bytes)) return { xml: bytes }
  const found = await extractInvoiceFromPdf(bytes)
  if (!found.ok) return found
  const { name, attachments } = found.value
  const own = attachments.indexOf(name)
  const otherFiles = attachments.filter((_, i) => i !== own)
  return { xml: found.value.bytes, pdf: { attachment: name, ...(otherFiles.length ? { otherFiles } : {}) } }
}

export const read = async (input: Input): Promise<ReadOutcome> => {
  const extracted = await extract(input)
  if ("error" in extracted) return { ok: false, error: extracted.error }
  const parsed = await withMissing(() => parseInputAsync(extracted.xml))
  if (!parsed.ok) return parsed
  const { root, name, rest } = track(parsed.value.doc)
  const syntax = Object.hasOwn(SYNTAXES, name) ? SYNTAXES[name] : undefined
  if (!syntax) return { ok: false, error: "the root element is not a UBL Invoice/CreditNote or a CII CrossIndustryInvoice" }
  const { specificationId, businessProcess, invoice, totals } = syntax === "cii" ? fromCii(root) : fromUbl(root, syntax === "ubl-creditnote")
  return {
    ok: true,
    value: {
      document: { source: extracted.pdf ? "pdf" : "xml", syntax, ...extracted.pdf, ...(specificationId ? { specificationId } : {}), ...(businessProcess ? { businessProcess } : {}) },
      invoice,
      totals,
      unmapped: rest(syntax === "cii" ? CII_TERMS : UBL_TERMS),
    },
  }
}
