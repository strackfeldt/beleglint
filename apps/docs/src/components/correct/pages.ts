// The pages of a ZUGFeRD PDF and the invoice inside it have to say the same. So after a correction, the pages are kept
// only if they do not show an old value; otherwise new ones are drawn. Loaded for PDFs only.
import { createInvoicePdf, embedInvoice, PdfConformanceError, PdfInputError } from "beleglint/pdf"
import { extractInvoiceFromPdf, readInvoice } from "beleglint/read"
import type { Locale } from "../../lib/i18n.ts"
import { schemeName } from "./field-text.ts"
import { PdfRefusal, WithoutLines, type Change, type FieldId } from "./fields.ts"

export interface Pages {
  /** Otherwise they were drawn anew, from the invoice alone. */
  readonly kept: boolean
  /** What the old pages show with its old value. */
  readonly outdated: ReadonlyArray<FieldId>
  /** Whether the old value is on the pages could not be found out. */
  readonly unsure: ReadonlyArray<FieldId>
  /** The new value is not on the pages that were kept. */
  readonly absent: ReadonlyArray<FieldId>
}

/** pdf.js, reading on this thread, which is a worker already. */
const loadPdfjs = async () => {
  const scope = globalThis as { window?: unknown; pdfjsWorker?: unknown }
  if (!scope.pdfjsWorker) {
    // In a worker, its second half would answer all messages from the page. It does not if there is a window.
    scope.window = globalThis
    try {
      // @ts-expect-error The package has no types for it.
      scope.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
    } finally {
      delete scope.window
    }
  }
  return import("pdfjs-dist/legacy/build/pdf.mjs")
}

export const xmlOf = async (pdf: Uint8Array) => {
  const found = await extractInvoiceFromPdf(pdf)
  if (!found.ok) throw new Error(found.error)
  return Uint8Array.from(found.value.bytes)
}

/** The text on all pages, also in form fields. Empty if it cannot be read. */
export const textOf = async (pdf: Uint8Array): Promise<string> => {
  const pdfjs = await loadPdfjs()
  // pdf.js keeps the bytes it gets, so it gets its own.
  const task = pdfjs.getDocument({ data: Uint8Array.from(pdf), disableFontFace: true, useSystemFonts: false, verbosity: 0 })
  try {
    const document = await task.promise
    const parts: string[] = []
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n)
      const [{ items }, annotations] = [await page.getTextContent(), await page.getAnnotations()]
      parts.push(...items.map((i) => ("str" in i ? i.str : "")), ...annotations.map(({ fieldValue }) => (typeof fieldValue === "string" ? fieldValue : "")))
      page.cleanup()
    }
    return parts.join(" ")
  } catch {
    return ""
  } finally {
    await task.destroy()
  }
}

const signsOf = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, "")
const GAP = "[^\\p{L}\\p{N}]{0,3}"
/** Finds a value however it is spaced and punctuated, such as an IBAN in groups of four, but not as a part of a longer one. */
const printed = (value: string, isPhone = false) => {
  const signs = signsOf(value)
  // +49 30 1234 is also written 030 1234 or +49 (0)30 1234.
  const core = [...(isPhone ? signs.replace(/^(?:0049|49|0)0?/, "") : signs)].join(GAP)
  return new RegExp(`(?<![\\p{L}\\p{N}])${isPhone ? `(?:(?:00)?49)?${GAP}0?${GAP}` : ""}${core}(?![\\p{L}\\p{N}])`, "giu")
}
/** A shorter value may be on a page for any reason, such as a quantity. */
const MIN_SIGNS = 4
const isShort = (value: string) => signsOf(value).length < MIN_SIGNS

const placesOf = (text: string, value: string, isPhone: boolean) => [...text.matchAll(printed(value, isPhone))].map(({ 0: found, index }) => ({ found, from: index, to: index + found.length }))
/** How far a kind of address may be from it, as in "991-01234 (Leitweg-ID)". */
const NEAR = 30
const compact = (value: string) => value.replace(/\s+/g, "").toLowerCase()
const spaced = (value: string) => value.replace(/\s+/g, " ").trim()

/** What the pages still say about a field: the old value, or something that may be the old one. */
const oldOn = (text: string, { id, before, after }: Change): "old" | "unclear" | undefined => {
  if (!before?.value) return
  const isPhone = id === "BT-42"
  const now = placesOf(text, after.value, isPhone)
  // A short value can be on a page for another reason.
  const sure = isShort(before.value) ? "unclear" : "old"
  const found = new Set<"old" | "unclear">()
  if (before.value !== after.value)
    for (const old of placesOf(text, before.value, isPhone)) {
      // The old value may be a part of the new one.
      const cover = now.find(({ from, to }) => from <= old.from && to >= old.to)
      if (!cover) found.add(sure)
      // The same letters and digits, so only the punctuation tells, as in max-m@… and maxm@….
      else if (cover.from === old.from && cover.to === old.to && !isPhone) {
        if (compact(old.found) !== compact(after.value)) found.add(compact(old.found) === compact(before.value) ? sure : "unclear")
        // Spacing or capitalization-only edits (except grouped IBANs): flag if the page still shows another spelling.
        else if (id !== "BT-84" && compact(before.value) === compact(after.value) && spaced(old.found) !== spaced(after.value)) found.add("unclear")
      }
    }
  if (before.scheme && before.scheme !== after.scheme && now.length) {
    const names = [before.scheme, schemeName(before.scheme, "de"), schemeName(before.scheme, "en")]
    const isNamed = now.some(({ from, to }) => names.some((name) => [text.slice(Math.max(0, from - NEAR), from), text.slice(to, to + NEAR)].some((near) => near.search(printed(name)) >= 0)))
    found.add(isNamed ? sure : "unclear")
  }
  return found.has("old") ? "old" : found.has("unclear") ? "unclear" : undefined
}

/** Compares the text of the pages with what changed. `number`: of the invoice. If it is not found, the text cannot be trusted. */
export const comparePages = (text: string, number: string | undefined, changes: ReadonlyArray<Change>): Omit<Pages, "kept"> => {
  const isReadable = number !== undefined && text.search(printed(number)) >= 0
  // The business process is for programs.
  const shown = changes.filter(({ id }) => id !== "BT-23").map((change) => ({ ...change, old: oldOn(text, change) }))
  const idsOf = (list: ReadonlyArray<Change>) => list.map(({ id }) => id)
  return {
    outdated: idsOf(shown.filter(({ old }) => old === "old")),
    unsure: idsOf(shown.filter(({ old, before }) => old === "unclear" || (!old && !isReadable && before?.value))),
    absent: isReadable ? idsOf(shown.filter(({ id, before, after }) => before?.value !== after.value && text.search(printed(after.value, id === "BT-42")) < 0)) : [],
  }
}

const words = (text: string, list: RegExp) => text.match(list)?.length ?? 0
/** Undefined if the usual words of an invoice do not tell. Words in addresses, such as rechnung@…, do not count. */
const languageOf = (text: string): Locale | undefined => {
  const [de, en] = [words(text, /\b(?:rechnung|gutschrift|datum|menge|betrag|summe|umsatzsteuer|ust|mwst)\b(?![@-])/gi), words(text, /\b(?:invoice|date|quantity|amount|total|vat)\b(?![@-])/gi)]
  return de > en ? "de" : en > de ? "en" : undefined
}

/** The PDF with the corrected invoice inside. beleglint/pdf makes sure that exactly this XML is in it. Throws WithoutLines if it would need new pages but the invoice has no lines, as in the profiles MINIMUM and BASIC WL. */
export const fixPdf = async (pdf: Uint8Array, xml: Uint8Array, number: string | undefined, changes: ReadonlyArray<Change>, locale: Locale): Promise<{ readonly file: Uint8Array<ArrayBuffer>; readonly pages: Pages }> => {
  const text = await textOf(pdf)
  const compared = comparePages(text, number, changes)
  if (compared.outdated.length === 0)
    try {
      return { file: Uint8Array.from((await embedInvoice(pdf, xml)).pdf), pages: { kept: true, ...compared } }
    } catch (e) {
      // For example signed, or not PDF/A. If it is about the invoice, drawing it fails as well.
      if (!(e instanceof PdfConformanceError || e instanceof PdfInputError)) throw e
    }
  const read = await readInvoice(xml)
  if (!read.invoice.lines?.length) throw new WithoutLines()
  try {
    return { file: Uint8Array.from((await createInvoicePdf(xml, { language: languageOf(text) ?? locale })).pdf), pages: { kept: false, outdated: compared.outdated, unsure: [], absent: [] } }
  } catch (e) {
    if (!(e instanceof PdfInputError)) throw e
    if (e.reason === "size") throw new PdfRefusal({ reason: "size" })
    if (e.reason === "xml") throw new PdfRefusal({ reason: read.document.specificationId?.includes("urn:zugferd.de:2p0:") ? "zugferd20" : "profile" })
    if (e.reason === "characters") throw new PdfRefusal({ reason: "characters", characters: Array.from(e.message.matchAll(/\(U\+([\dA-F]{4,6})\)/g), ([, code]) => String.fromCodePoint(parseInt(code!, 16))) })
    throw e
  }
}
