// What the window and the main process say to each other.
import type { Report, RuleSet, ValidateOptions } from "beleglint"
import type { InvoiceIssue, InvoiceTotals } from "beleglint/create"
import type { PdfDesign, PdfInputError, PdfProblem } from "beleglint/pdf"
import type { Difference, ReadResult } from "beleglint/read"
import type { Topic } from "@beleglint/docs/src/components/viewer/payment.ts"
import type { Refusal } from "@beleglint/docs/src/components/viewer/pdf.ts"
import type { Locale } from "./decimal.ts"

export type { Difference, InvoiceIssue, InvoiceTotals, PdfProblem, ReadResult, Refusal, Report, RuleSet, ValidateOptions }

export type Syntax = "ubl" | "cii"

/** An invoice being written: the shape of `InvoiceInput`, with any field still missing. */
export type Draft = { readonly [field: string]: unknown }

/** Why nothing could be checked; text.ts has the words for it. */
export type CheckError =
  | { readonly kind: "NoMatchingRuleSet"; readonly specificationId?: string; readonly profile?: string }
  | { readonly kind: "RuleSetNotFound"; readonly requested: string }
  | { readonly kind: "InputError" | "ReadError" | "other"; readonly message: string }

export type CheckResult = { readonly ok: true; readonly report: Report } | { readonly ok: false; readonly error: CheckError }

/** An invoice to look at. `input`: the file has none. */
export type Opened = { readonly ok: true; readonly result: ReadResult } | { readonly ok: false; readonly kind: "input" | "other"; readonly message: string }

/** `fingerprint` stands for the content that was checked. Missing if the file could not be read. */
export type Checked = CheckResult & { readonly fingerprint?: string }
/** `changed`: the file is no longer the one that was checked, so the verdict is out of date. */
export type CheckedInvoice = Opened | { readonly ok: false; readonly kind: "changed" }
export type CheckedPdf = PreparedPdf | { readonly status: "changed" }

export type CreateResult =
  | { readonly status: "created"; readonly xml: string; readonly totals: InvoiceTotals; readonly issues: ReadonlyArray<InvoiceIssue> }
  | Rejected
  | Failed

/** The input is wrong, or an official rule rejects the invoice. */
export interface Rejected {
  readonly status: "rejected"
  readonly message: string
  readonly issues: ReadonlyArray<InvoiceIssue>
}
export interface Failed {
  readonly status: "failed"
  readonly message: string
}

/** How the pages of the user's own invoices look. The logo is a data URL. */
export interface Design extends PdfDesign {
  readonly logo?: string
}
/** A setting cannot be used, such as a footer text with characters that the font lacks. */
export interface BadDesign {
  readonly status: "design"
  readonly setting: string
  readonly message: string
}
export type LogoResult = { readonly status: "picked"; readonly logo: string } | { readonly status: "cancelled" } | BadDesign | Failed

/** The pages of a draft as they would be saved, marked as a draft. */
export type PagesPreview =
  | { readonly status: "drawn"; readonly pdf: Uint8Array; /** Whether the invoice can be saved like this. If not, the pages may lack details and whole lines. */ readonly isFinished: boolean }
  /** So much is missing or wrong that there are no pages. */
  | { readonly status: "incomplete" }
  | { readonly status: "refused"; readonly refusal: Refusal }
  | BadDesign
  | Failed

/** How a new invoice is saved. `pages` is the path of a PDF of the user. */
export type Format = { readonly syntax: Syntax } | { readonly language: Locale; readonly design: Design } | { readonly pages: string }

export interface WrittenPdf {
  readonly status: "written"
  readonly pdf: Uint8Array
  /** What had to be changed in the user's PDF, in English. */
  readonly changes: ReadonlyArray<string>
  /** What ZUGFeRD does not allow in it, in English. */
  readonly warnings: ReadonlyArray<string>
}
export interface UnsuitablePdf {
  readonly status: "unsuitable"
  /** `read`: the file could not be opened. `conformance`: it cannot become PDF/A-3, and `problems` says why. */
  readonly reason: PdfInputError["reason"] | "read" | "conformance"
  readonly message: string
  readonly problems: ReadonlyArray<PdfProblem>
}
/** Why there is no PDF: the invoice cannot be in one, or not in this one. */
export type NoPdf = { readonly status: "refused"; readonly refusal: Refusal } | UnsuitablePdf

export interface OpenQuestion {
  readonly topic: Topic
  readonly kind: "conflict" | "invalid" | "unknown"
}
/** What a UBL invoice loses or changes as CII. */
export interface Converted {
  readonly differences: ReadonlyArray<Difference>
  /** What the original leaves open about the payment; the new file cannot say that. */
  readonly questions: ReadonlyArray<OpenQuestion>
  /** What the new file says differently about the payment. */
  readonly changed: ReadonlyArray<Topic>
  readonly specification?: { readonly before?: string; readonly after?: string }
  /** About the converted invoice. */
  readonly report: Report
}
export interface ReadyPdf extends Omit<WrittenPdf, "status"> {
  readonly status: "ready"
  /** Whether files are attached, which the drawn pages only name. */
  readonly hasFiles: boolean
  /** Missing if the invoice goes into the PDF as it is. */
  readonly converted?: Converted
}
export type PreparedPdf =
  | ReadyPdf
  | { readonly status: "unchecked"; readonly error: CheckError }
  | { readonly status: "invalid"; readonly report: Report; readonly isConverted: boolean }
  /** The invoice cannot be written as CII. */
  | { readonly status: "impossible"; readonly issues: ReadonlyArray<Pick<InvoiceIssue, "path" | "message">>; readonly differences: ReadonlyArray<Difference> }
  | NoPdf
  | Failed

export type FileResult = { readonly status: "saved"; readonly path: string } | { readonly status: "cancelled" } | Failed

export type SaveResult =
  | (Extract<FileResult, { status: "saved" }> & { readonly issues: ReadonlyArray<InvoiceIssue> } & Pick<WrittenPdf, "changes" | "warnings">)
  | Exclude<FileResult, { status: "saved" }>
  | Rejected
  | NoPdf
  | BadDesign

/** Totals of the lines that are complete so far. */
export interface Preview {
  /** Net amount for each line of the draft; null while the line is incomplete. */
  readonly lines: ReadonlyArray<string | null>
  readonly totals: InvoiceTotals | null
}

export interface McpCall {
  readonly at: number
  readonly tool: string
  readonly ok: boolean
}

export interface McpState {
  readonly enabled: boolean
  readonly running: boolean
  readonly port: number
  readonly token: string
  readonly error?: "port-in-use" | "other"
  /** Latest first; kept only while the app runs. */
  readonly calls: ReadonlyArray<McpCall>
}

/** A newer version of the app: "restart" once it is downloaded, "download" where people install it themselves. */
export interface Update {
  readonly version: string
  readonly action: "restart" | "download"
}

export interface Api {
  readonly isMac: boolean
  /** 1.2 if the page is shown at 120 %. */
  readonly zoom: () => number
  readonly onFullScreen: (listener: (full: boolean) => void) => () => void
  /** The path of a file dropped on the window. */
  readonly pathOf: (file: File) => string
  readonly pickFiles: () => Promise<ReadonlyArray<string>>
  /** Replaces directories by the .xml and .pdf files in them. */
  readonly expand: (paths: ReadonlyArray<string>) => Promise<ReadonlyArray<string>>
  readonly check: (path: string, options: ValidateOptions) => Promise<Checked>
  /** Reads a checked file for looking at it. */
  readonly read: (path: string, fingerprint: string | undefined) => Promise<CheckedInvoice>
  readonly ruleSets: () => Promise<ReadonlyArray<RuleSet>>
  readonly preview: (draft: Draft) => Promise<Preview>
  /** Checks the draft and asks where to save it. */
  readonly save: (draft: Draft, format: Format, locale: Locale) => Promise<SaveResult>
  /** How drawn pages look, as kept on this computer. */
  readonly design: () => Promise<Design>
  readonly setDesign: (design: Design) => Promise<void>
  /** Asks for a picture and makes sure that it can be the logo. */
  readonly pickLogo: () => Promise<LogoResult>
  readonly previewPages: (draft: Draft, language: Locale, design: Design) => Promise<PagesPreview>
  /** Asks for the PDF whose pages an invoice gets. */
  readonly pickPages: () => Promise<string | undefined>
  /** Makes a ZUGFeRD PDF from a checked XML invoice, without saving it. */
  readonly preparePdf: (path: string, language: Locale, fingerprint: string | undefined) => Promise<CheckedPdf>
  /** Asks where to save the PDF made from the invoice at `path`. */
  readonly savePdf: (path: string, pdf: Uint8Array, locale: Locale) => Promise<FileResult>
  /** Asks where to save a file, which never replaces one of `sources`. */
  readonly saveFile: (name: string, content: string | Uint8Array, locale: Locale, sources: ReadonlyArray<string>) => Promise<FileResult>
  /** Asks before it opens a web address from an invoice in the browser. */
  readonly openLink: (url: string, locale: Locale) => Promise<void>
  readonly showInFolder: (path: string) => Promise<void>
  readonly mcp: () => Promise<McpState>
  readonly setMcpEnabled: (enabled: boolean) => Promise<McpState>
  /** Moves the server to a free port. */
  readonly changeMcpPort: () => Promise<McpState>
  readonly onMcp: (listener: (state: McpState) => void) => () => void
  /** Takes the draft an assistant sent, if there is one. */
  readonly takeDraft: () => Promise<Draft | null>
  readonly onDraft: (listener: () => void) => () => void
  readonly update: () => Promise<Update | null>
  readonly onUpdate: (listener: (update: Update) => void) => () => void
  /** Restarts into the new version, or opens its download page. */
  readonly applyUpdate: () => Promise<void>
}
