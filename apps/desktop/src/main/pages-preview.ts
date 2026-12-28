// The pages of an invoice that is still being written. What is missing appears as "…", and lines without an amount
// are left out, as in the totals of the form, and so are unfinished discounts. Nothing of this reaches a saved invoice, and nobody can take the preview
// for one: every page is marked as a draft, and there is no invoice inside.
import { createInvoice, InvoiceInputError, type InvoiceInput } from "beleglint/create"
import { PdfDesignError } from "beleglint/pdf"
import { drawPdf } from "@beleglint/docs/src/components/viewer/pdf.ts"
import type { Locale } from "../shared/decimal.ts"
import { formatPath, getAt, newLine, type Path, put, withGroups } from "../shared/draft.ts"
import type { BadDesign, CreateResult, Design, Draft, Failed, PagesPreview } from "../shared/types.ts"

const GAP = "…"
/** One change can lead to the next, but not often. */
const MAX_ROUNDS = 8

export const badDesign = (e: PdfDesignError): BadDesign => ({ status: "design", setting: e.setting ?? "design", message: e.message })

const address = { country: "DE" }
/** Something for a field that has to be there. */
const FILLERS: Readonly<Record<string, unknown>> = {
  seller: { name: GAP, address },
  buyer: { name: GAP, address },
  address,
  country: "DE",
  payment: { method: "transfer", iban: GAP },
  method: "transfer",
  code: "1", // "not defined"
  vatId: "DE…",
}
const DATES = new Set<unknown>(["issueDate", "date"]) // Dates cannot be "…".
const filler = (field: string | number | undefined): unknown => (DATES.has(field) ? new Date().toLocaleDateString("sv") : (FILLERS[String(field)] ?? GAP))
/** The fields of a line that its amount and its VAT come from. */
const AMOUNTS = new Set<unknown>(["quantity", "unitPrice", "grossPrice", "priceDiscount", "priceBaseQuantity", "vat", "allowances", "charges"])

/** The XML of the draft with its gaps filled, or undefined if that does not work. */
const xmlOf = async (draft: Draft): Promise<string | undefined> => {
  let input = draft
  const removed = new Set<string>()
  const set = (path: Path, value: unknown) => void (input = put(input, path, value, true) as Draft)
  for (let round = 0; round < MAX_ROUNDS; round++) {
    try {
      const { xml } = await createInvoice(input as unknown as InvoiceInput, { syntax: "cii", profile: "en16931", validate: false })
      return xml
    } catch (e) {
      if (!(e instanceof InvoiceInputError)) throw e
      const without = new Set<unknown>()
      const withoutDiscounts = new Set<unknown>()
      // A field can have several issues, but is changed once.
      for (const path of new Map(e.issues.map((issue) => [formatPath(issue.path), issue.path])).values()) {
        const [group, index, field] = path
        const last = path.at(-1)
        if (group === "lines") {
          if (field === "name" || last === "exemptionReason") set(path, GAP)
          else if (last === "exemptionCode") set(path, undefined)
          else if (field === undefined || AMOUNTS.has(field)) without.add(index)
          else set(["lines", index!, field], field === "unit" ? newLine().unit : undefined) // The amount still counts.
        } else if (group === "paymentDiscounts" && index !== undefined) withoutDiscounts.add(index)
        else if (path[1] === "electronicAddress") set(path.slice(0, 2), undefined) // The form chooses its kind before there is one.
        else if (getAt(input, path) !== undefined) {
          // Something wrong is left out, and filled in the next round if it has to be there.
          set(path, undefined)
          removed.add(formatPath(path))
        } else if (last === "vatId" && removed.has(formatPath(path))) set([group!, "registrationId"], { value: GAP }) // for invoices that must not have a VAT ID
        else set(path, filler(last))
      }
      const lines = (Array.isArray(input.lines) ? (input.lines as unknown[]) : []).filter((_, i) => !without.has(i))
      input = { ...input, lines: lines.length ? lines : [{ ...newLine(), name: GAP, quantity: "1", unitPrice: "0" }] }
      if (withoutDiscounts.size) input = { ...input, paymentDiscounts: (input.paymentDiscounts as unknown[]).filter((_, i) => !withoutDiscounts.has(i)) }
    }
  }
  return undefined
}

const draw = async (xml: string | undefined, language: Locale, design: Design): Promise<{ readonly pdf: Uint8Array } | Exclude<PagesPreview, { status: "drawn" }>> => {
  if (xml === undefined) return { status: "incomplete" }
  try {
    const drawn = await drawPdf(xml, language, undefined, { design, isDraft: true })
    return "refusal" in drawn ? { status: "refused", refusal: drawn.refusal } : drawn
  } catch (e) {
    if (e instanceof PdfDesignError) return badDesign(e)
    throw e
  }
}

/** What is wrong with the settings, if anything. */
export const checkDesign = async (design: Design): Promise<BadDesign | Failed | undefined> => {
  const result = await draw(await xmlOf({}), "en", design)
  return "status" in result && (result.status === "design" || result.status === "failed") ? result : undefined
}

/** `create` is what happens when the invoice is saved: only that tells whether it could be. */
export const createPagesPreview = (create: (draft: Draft) => Promise<CreateResult>) => {
  /** While the settings change, the invoice stays the same. */
  let last: { readonly draft: string; readonly xml: string | undefined; readonly isFinished: boolean } | undefined
  return async (draft: Draft, language: Locale, design: Design): Promise<PagesPreview> => {
    const key = JSON.stringify(draft)
    if (last?.draft !== key) last = { draft: key, xml: await xmlOf(draft), isFinished: (await create(withGroups(draft))).status === "created" }
    const { xml, isFinished } = last
    const drawn = await draw(xml, language, design)
    return "status" in drawn ? drawn : { status: "drawn", pdf: drawn.pdf, isFinished }
  }
}
