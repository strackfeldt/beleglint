// What the window and the main process say to each other.
import type { Report, RuleSet, ValidateOptions } from "beleglint"
import type { InvoiceIssue, InvoiceTotals } from "beleglint/create"

export type { InvoiceIssue, InvoiceTotals, Report, RuleSet, ValidateOptions }

export type Syntax = "ubl" | "cii"

/** An invoice being written: the shape of `InvoiceInput`, with any field still missing. */
export type Draft = { readonly [field: string]: unknown }

/** Why nothing could be checked; text.ts has the words for it. */
export type CheckError =
  | { readonly kind: "NoMatchingRuleSet"; readonly specificationId?: string; readonly profile?: string }
  | { readonly kind: "RuleSetNotFound"; readonly requested: string }
  | { readonly kind: "InputError" | "ReadError" | "other"; readonly message: string }

export type CheckResult = { readonly ok: true; readonly report: Report } | { readonly ok: false; readonly error: CheckError }

export type CreateResult =
  | { readonly status: "created"; readonly xml: string; readonly totals: InvoiceTotals; readonly issues: ReadonlyArray<InvoiceIssue> }
  /** The input is wrong, or an official rule rejects the invoice. */
  | { readonly status: "rejected"; readonly message: string; readonly issues: ReadonlyArray<InvoiceIssue> }
  | { readonly status: "failed"; readonly message: string }

export type SaveResult =
  | { readonly status: "saved"; readonly path: string; readonly issues: ReadonlyArray<InvoiceIssue> }
  | { readonly status: "cancelled" }
  | Exclude<CreateResult, { status: "created" }>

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
  /** The path of a file dropped on the window. */
  readonly pathOf: (file: File) => string
  readonly pickFiles: () => Promise<ReadonlyArray<string>>
  /** Replaces directories by the .xml and .pdf files in them. */
  readonly expand: (paths: ReadonlyArray<string>) => Promise<ReadonlyArray<string>>
  readonly check: (path: string, options: ValidateOptions) => Promise<CheckResult>
  readonly ruleSets: () => Promise<ReadonlyArray<RuleSet>>
  readonly preview: (draft: Draft) => Promise<Preview>
  readonly save: (draft: Draft, syntax: Syntax) => Promise<SaveResult>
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
