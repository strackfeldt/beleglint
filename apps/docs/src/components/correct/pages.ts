// The pages of a ZUGFeRD PDF and the invoice inside it have to say the same. So after a correction, the pages are kept
// only if they do not show an old value; otherwise new ones are drawn. Loaded for PDFs only.
import { createInvoicePdf, embedInvoice, PdfConformanceError, PdfInputError } from "beleglint/pdf"
import { extractInvoiceFromPdf, readInvoice } from "beleglint/read"
import type { Locale } from "../../lib/i18n.ts"
import { schemeName } from "./field-text.ts"
import { isIban, PdfRefusal, WithoutLines, type Change, type FieldId } from "./fields.ts"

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
const MAX_GAP = 3
/** A shorter value may be on a page for any reason, such as a quantity. */
const MIN_SIGNS = 4
const isShort = (value: string) => signsOf(value).length < MIN_SIGNS

interface Sign {
  readonly char: string
  readonly start: number
  readonly end: number
}
interface Place {
  readonly found: string
  readonly from: number
  readonly to: number
}
const indexOf = (text: string): ReadonlyArray<Sign> => {
  const out: Sign[] = []
  for (const m of text.matchAll(/[\p{L}\p{N}]/gu)) out.push({ char: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length })
  return out
}
const GERMAN_PREFIXES: ReadonlyArray<string> = ["00490", "0049", "490", "49", "0", ""]

/** Linear-time search for a value however it is spaced and punctuated, without backtracking. Preserves leading/trailing symbols on non-phone values. */
const placesOf = (text: string, signs: ReadonlyArray<Sign>, value: string, isPhone: boolean): ReadonlyArray<Place> => {
  const raw = signsOf(value).toLowerCase()
  const isForeignPhone = isPhone && (/^\+/.test(value.trim()) ? !raw.startsWith("49") : /^00[1-9]/.test(raw) && !raw.startsWith("0049"))
  const core = [...(isForeignPhone ? raw.replace(/^00/, "") : isPhone ? raw.replace(/^(?:(?:00)?490?|0(?=[1-9]))/, "") : raw)]
  if (!core.length) return []
  const lead = isPhone ? "" : (/^[^\p{L}\p{N}\s]+/u.exec(value)?.[0] ?? "")
  const trail = isPhone ? "" : (/[^\p{L}\p{N}\s]+$/u.exec(value)?.[0] ?? "")
  const hasPlus = (i: number) => text.slice(Math.max(0, signs[i]!.start - MAX_GAP), signs[i]!.start).includes("+")
  const hasZeros = (i: number) => i >= 2 && signs[i - 2]!.char === "0" && signs[i - 1]!.char === "0" && (i === 2 || signs[i - 2]!.start > signs[i - 3]!.end) && signs[i - 1]!.start - signs[i - 2]!.end <= MAX_GAP && signs[i]!.start - signs[i - 1]!.end <= MAX_GAP
  const out: Place[] = []
  outer: for (let i = 0; i <= signs.length - core.length; i++) {
    for (let k = 0; k < core.length; k++) {
      if (signs[i + k]!.char !== core[k]) continue outer
      if (k > 0 && signs[i + k]!.start - signs[i + k - 1]!.end > MAX_GAP) continue outer
    }
    const last = i + core.length - 1
    if (last + 1 < signs.length && signs[last + 1]!.start === signs[last]!.end) continue
    let first = i
    if (isForeignPhone) {
      let matched: number | undefined
      // Foreign numbers must keep their explicit international prefix (00 or +) so +43 never matches +49 43.
      if (hasZeros(i)) {
        matched = i - 2
      } else if ((i === 0 || signs[i]!.start > signs[i - 1]!.end) && hasPlus(i)) {
        matched = i
      }
      if (matched === undefined) continue
      first = matched
    } else if (isPhone) {
      let matched: number | undefined
      prefix: for (const p of GERMAN_PREFIXES) {
        const start = i - p.length
        if (start < 0) continue
        // After a plus or 00 comes a country, so +43 1… is not the German 431….
        if (p ? text.slice(signs[start]!.end, signs[i]!.start).includes("+") : hasPlus(i) || hasZeros(i)) continue
        if (start > 0 && signs[start]!.start === signs[start - 1]!.end) continue
        for (let k = 0; k < p.length; k++) {
          if (signs[start + k]!.char !== p[k]) continue prefix
          if (signs[start + k + 1]!.start - signs[start + k]!.end > MAX_GAP) continue prefix
        }
        matched = start
        break
      }
      if (matched === undefined) continue
      first = matched
    } else if (i > 0 && signs[i]!.start === signs[i - 1]!.end) continue
    const from = signs[first]!.start - lead.length
    const to = signs[last]!.end + trail.length
    if (from < 0 || to > text.length) continue
    if (lead && text.slice(from, signs[first]!.start) !== lead) continue
    if (trail && text.slice(signs[last]!.end, to) !== trail) continue
    out.push({ found: text.slice(from, to), from, to })
  }
  return out
}
/** How far a kind of address may be from it, as in "991-01234 (Leitweg-ID)". */
const NEAR = 30
const compact = (value: string) => value.replace(/\s+/g, "").toLowerCase()
const spaced = (value: string) => value.replace(/\s+/g, " ").trim()

/** What the pages still say about a field: the old value, or something that may be the old one. */
const oldOn = (text: string, signs: ReadonlyArray<Sign>, { id, before, after }: Change): "old" | "unclear" | undefined => {
  if (!before?.value) return
  const isPhone = id === "BT-42"
  const now = placesOf(text, signs, after.value, isPhone)
  // A short value can be on a page for another reason.
  const sure = isShort(before.value) ? "unclear" : "old"
  const found = new Set<"old" | "unclear">()
  if (before.value !== after.value)
    for (const old of placesOf(text, signs, before.value, isPhone)) {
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
    const isNamed = now.some(({ from, to }) =>
      [text.slice(Math.max(0, from - NEAR), from), text.slice(to, to + NEAR)].some((near) => {
        const nearSigns = indexOf(near)
        return names.some((name) => placesOf(near, nearSigns, name, false).length > 0)
      }),
    )
    found.add(isNamed ? sure : "unclear")
  }
  return found.has("old") ? "old" : found.has("unclear") ? "unclear" : undefined
}

/** Whether the page text already shows a different valid IBAN (for example when BT-84 was missing in the XML). */
const otherIbanOn = (text: string, signs: ReadonlyArray<Sign>, expected: string): boolean => {
  const target = signsOf(expected).toUpperCase()
  for (let i = 0; i <= signs.length - 15; i++) {
    if (i > 0 && signs[i]!.start === signs[i - 1]!.end) continue
    const a = signs[i]!.char
    const b = signs[i + 1]!.char
    if (!/^[a-z]$/.test(a) || !/^[a-z]$/.test(b) || !/^\d$/.test(signs[i + 2]!.char) || !/^\d$/.test(signs[i + 3]!.char)) continue
    // Only digits follow in a German one, so other text is not taken for it, however it is written.
    const isGerman = a === "d" && b === "e"
    let candidate = a.toUpperCase()
    let hasLower = text.slice(signs[i]!.start, signs[i]!.end) !== candidate
    let hasGap = false
    for (let k = 1; k < 34 && i + k < signs.length; k++) {
      const gap = text.slice(signs[i + k - 1]!.end, signs[i + k]!.start)
      if (gap.length > (isGerman ? MAX_GAP : 1) || !/^[ -]*$/.test(gap)) break
      if (gap) hasGap = true
      const raw = text.slice(signs[i + k]!.start, signs[i + k]!.end)
      if (!/^[A-Za-z0-9]$/.test(raw)) break
      if (/[a-z]/.test(raw)) hasLower = true
      candidate += raw.toUpperCase()
      const atBoundary = i + k + 1 === signs.length || signs[i + k + 1]!.start > signs[i + k]!.end
      if (atBoundary && candidate.length >= 15 && candidate !== target && (isGerman ? /^DE\d{20}$/.test(candidate) : !hasLower || !hasGap) && isIban(candidate)) return true
    }
  }
  return false
}

/** Compares the text of the pages with what changed. `number`: of the invoice. If it is not found, the text cannot be trusted. */
export const comparePages = (text: string, number: string | undefined, changes: ReadonlyArray<Change>): Omit<Pages, "kept"> => {
  const signs = indexOf(text)
  const isReadable = number !== undefined && placesOf(text, signs, number, false).length > 0
  const hasAfter = ({ id, after }: Change) => placesOf(text, signs, after.value, id === "BT-42").length > 0
  // The business process is for programs.
  const shown = changes
    .filter(({ id }) => id !== "BT-23")
    .map((change) => {
      const old = oldOn(text, signs, change) ?? (change.id === "BT-84" && !hasAfter(change) && otherIbanOn(text, signs, change.after.value) ? "old" : undefined)
      return { ...change, old }
    })
  const idsOf = (list: ReadonlyArray<Change>) => list.map(({ id }) => id)
  return {
    outdated: idsOf(shown.filter(({ old }) => old === "old")),
    // An added or changed IBAN missing from the text layer may still sit in a letterhead image, so ask the user to check.
    unsure: idsOf(shown.filter(({ id, old, before, after }) => old === "unclear" || (!old && ((before?.value && !isReadable) || (id === "BT-84" && !hasAfter({ id, before, after })))))),
    absent: isReadable ? idsOf(shown.filter(({ id, before, after }) => before?.value !== after.value && !hasAfter({ id, before, after }))) : [],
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
