// The document as an object, without the errors of a particular API: bytes → document → reader.
import type { Advice } from "../advice.ts"
import { checkedLater, requireInput, requireOptions } from "../arguments.ts"
import { isPdfInput, parseXml, toBytes, type ParseOptions, type ParseResult } from "../input.ts"
import { withMissing } from "../lazy.ts"
import { extractInvoiceFromPdf } from "../pdf/extract.ts"
import type { Input, Syntax } from "../types.ts"
import { maxTagsOf } from "../xml-limits.ts"
import { fromCii } from "./cii.ts"
import { track } from "./cursor.ts"
import { CII_TERMS, UBL_TERMS } from "./terms.ts"
import type { ReadDocument, ReadResult, ReceivedInvoice, StatedTotals } from "./types.ts"
import { fromUbl } from "./ubl.ts"

/** What the readers of both syntaxes return. */
export interface Body {
  readonly specificationId: string | undefined
  readonly invoice: ReceivedInvoice
  readonly totals: StatedTotals
}

const SYNTAXES: Readonly<Record<string, Syntax>> = { "ubl:Invoice": "ubl-invoice", "cn:CreditNote": "ubl-creditnote", "rsm:CrossIndustryInvoice": "cii" }

export type ReadOutcome = { readonly ok: true; readonly value: ReadResult } | { readonly ok: false; readonly error: string; readonly advice?: Advice }

/** Like parseInputAsync, but with the names of the other files in a PDF. */
const parse = async (input: Input, options: ParseOptions): Promise<{ readonly parsed: ParseResult; readonly pdf?: Pick<ReadDocument, "attachment" | "otherFiles"> }> => {
  const bytes = toBytes(input)
  const maxTags = maxTagsOf(options)
  if (!isPdfInput(bytes)) return { parsed: await withMissing(async () => parseXml(bytes, "xml", undefined, typeof input === "string" ? input : undefined, maxTags)) }
  const found = await extractInvoiceFromPdf(bytes)
  if (!found.ok) return { parsed: found }
  const { name, attachments, bytes: xml } = found.value
  const own = attachments.indexOf(name)
  const otherFiles = attachments.filter((_, i) => i !== own)
  return { parsed: await withMissing(async () => parseXml(xml, "pdf", name, undefined, maxTags)), pdf: { attachment: name, ...(otherFiles.length ? { otherFiles } : {}) } }
}

export const read = async (input: Input, options: ParseOptions = {}): Promise<ReadOutcome> => {
  requireOptions<ParseOptions>("readInvoice", options, { maxTags: checkedLater })
  requireInput("readInvoice", input)
  const { parsed, pdf } = await parse(input, options)
  if (!parsed.ok) return parsed
  const { root, name, rest } = track(parsed.value.doc)
  const syntax = Object.hasOwn(SYNTAXES, name) ? SYNTAXES[name] : undefined
  if (!syntax) return { ok: false, error: "the root element is not a UBL Invoice/CreditNote or a CII CrossIndustryInvoice" }
  const { specificationId, invoice, totals } = syntax === "cii" ? fromCii(root) : fromUbl(root, syntax === "ubl-creditnote")
  return {
    ok: true,
    value: {
      document: { source: parsed.value.source, syntax, ...pdf, ...(specificationId ? { specificationId } : {}) },
      invoice,
      totals,
      unmapped: rest(syntax === "cii" ? CII_TERMS : UBL_TERMS),
    },
  }
}
