// What the engine process does. Apart from engine.ts so that tests can run it without Electron.
import { createValidator, InputError, NoMatchingRuleSet, RuleSetNotFound, type RuleSet, type ValidateOptions } from "beleglint"
import { createInvoice, InvoiceInputError, InvoiceRejectedError, type InvoiceInput, type Profile } from "beleglint/create"
import { PdfDesignError } from "beleglint/pdf"
import { readInvoice } from "beleglint/read"
import { withoutInvisible } from "@beleglint/docs/src/components/viewer/untrusted.ts"
import type { BadDesign, CheckError, CheckResult, CreateResult, Design, Draft, NoPdf, Opened, PreparedPdf, Rejected, Syntax, WrittenPdf } from "../shared/types.ts"
import { badDesign, checkDesign, createPagesPreview } from "./pages-preview.ts"
import { preparePdf, writePdf, type PageSource } from "./pdf.ts"

const validator = createValidator()

const describe = (e: unknown): CheckError => {
  if (e instanceof NoMatchingRuleSet)
    return { kind: "NoMatchingRuleSet", ...(e.specificationId ? { specificationId: e.specificationId } : {}), ...(e.profile ? { profile: e.profile } : {}) }
  if (e instanceof RuleSetNotFound) return { kind: "RuleSetNotFound", requested: e.requested }
  return { kind: e instanceof InputError ? "InputError" : "other", message: e instanceof Error ? e.message : String(e) }
}

const validate = (input: string | Uint8Array, options: ValidateOptions): Promise<CheckResult> =>
  validator.validate(input, options).then(
    (report) => ({ ok: true, report }),
    (e) => ({ ok: false, error: describe(e) }),
  )

const create = async (draft: Draft, syntax: Syntax, profile: Profile = "xrechnung"): Promise<CreateResult> => {
  try {
    // createInvoice checks the shape itself, so an incomplete draft is fine here.
    const { xml, totals, issues } = await createInvoice(draft as unknown as InvoiceInput, { syntax, profile, validator })
    return { status: "created", xml, totals, issues }
  } catch (e) {
    if (e instanceof InvoiceInputError || e instanceof InvoiceRejectedError) return { status: "rejected", message: e.message, issues: e.issues }
    return { status: "failed", message: e instanceof Error ? e.message : String(e) }
  }
}

/** Whatever the rules say: people want to see a wrong invoice, too. */
const read = (bytes: Uint8Array): Promise<Opened> =>
  readInvoice(bytes).then(
    (result) => ({ ok: true, result: withoutInvisible(result) }),
    (e) => ({ ok: false, kind: e instanceof InputError ? "input" : "other", message: (e instanceof Error ? e.message : String(e)).slice(0, 500) }),
  )

const failed = (e: unknown) => ({ status: "failed" as const, message: e instanceof Error ? e.message : String(e) })

const previewPages = createPagesPreview((draft) => create(draft, "cii"))

export const work = {
  validate,
  read,
  previewPages: (...args: Parameters<typeof previewPages>) => previewPages(...args).catch(failed),
  checkDesign: (design: Design) => checkDesign(design).catch(failed),
  create,
  /** The invoice of a draft as a ZUGFeRD PDF. The rules have accepted it before a page is drawn. */
  createPdf: async (draft: Draft, pages: PageSource): Promise<(WrittenPdf & Pick<Rejected, "issues">) | Exclude<CreateResult, { status: "created" }> | NoPdf | BadDesign> => {
    const created = await create(draft, "cii")
    if (created.status !== "created") return created
    const written = await writePdf(created.xml, pages).catch((e: unknown) => (e instanceof PdfDesignError ? badDesign(e) : failed(e)))
    return written.status === "written" ? { ...written, issues: created.issues } : written
  },
  /** An existing XML invoice as a ZUGFeRD PDF, always with the rules it names itself. */
  preparePdf: (bytes: Uint8Array, pages: PageSource): Promise<PreparedPdf> => preparePdf(bytes, pages, (content) => validate(content, {})).catch(failed),
  ruleSets: (): Promise<ReadonlyArray<RuleSet>> => validator.ruleSets(),
}

export type Work = typeof work
