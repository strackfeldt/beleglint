// Public contracts of beleglint/pdf.

/** Profile names as ZUGFeRD and Factur-X write them in the PDF. */
export type PdfProfile = "MINIMUM" | "BASIC WL" | "BASIC" | "EN 16931" | "EXTENDED" | "XRECHNUNG"

export type PdfProblemCode =
  /** A font is used without being part of the file. */
  | "font-not-embedded"
  /** A font contradicts its font file or lacks glyphs that are shown. */
  | "font"
  /** Colours without a definition, mostly CMYK. `outputProfile` can solve this. */
  | "color"
  | "image"
  | "annotation"
  | "form"
  /** Page content that PDF/A forbids or that could not be read. */
  | "content"
  | "structure"

/** Why a PDF cannot be PDF/A-3. */
export interface PdfProblem {
  readonly code: PdfProblemCode
  /** In English, for people. */
  readonly message: string
  /** The first page it was found on, counted from 1. */
  readonly page?: number
}

export interface EmbedOptions {
  /**
   * Also return a PDF that is not PDF/A-3. It carries no PDF/A label, `pdfa` is undefined and
   * `problems` says why. Default false: such a PDF throws a `PdfConformanceError`.
   */
  readonly allowNonConformant?: boolean
  /** ICC profile that defines the device colours of the PDF. Only needed for CMYK. sRGB is built in. */
  readonly outputProfile?: Uint8Array
  /** Time of the change, default now. Set it to get the same bytes for the same input. */
  readonly date?: Date
  /** How many tags and attributes the invoice may have, default 1,500,000. More need more memory, around 1 GB for each million. */
  readonly maxTags?: number
}

export interface InvoicePdf {
  readonly pdf: Uint8Array
  /** Undefined only with `allowNonConformant`. */
  readonly pdfa: "PDF/A-3b" | undefined
  /** Why the file is not PDF/A-3. Empty if it is. */
  readonly problems: ReadonlyArray<PdfProblem>
  /** What was changed in the given PDF besides adding the invoice, in English. */
  readonly changes: ReadonlyArray<string>
  /** Not against PDF/A, but against the rules of ZUGFeRD 2.6 / Factur-X 1.10, in English. */
  readonly warnings: ReadonlyArray<string>
  /** Read from the guideline identifier of the invoice (BT-24). */
  readonly profile: PdfProfile
  /** Name of the embedded invoice. */
  readonly fileName: "factur-x.xml" | "xrechnung.xml"
}

/**
 * How the pages of `createInvoicePdf` look. Plain data, so it can be kept as JSON.
 */
export interface PdfDesign {
  /** The version of this format. */
  readonly version: 1
  /**
   * `letter`: a business letter, with the address where a window envelope shows it (DIN 5008, form B).
   * `banner`: a band of colour across the first page with the amount and the date it is due.
   */
  readonly layout: "letter" | "banner"
  /** PNG or JPEG: its bytes, or a data URL, such as `data:image/png;base64,…`. At most 5 MB and 10 million pixels. */
  readonly logo?: Uint8Array | string
  /** Such as `#0b6e4f`. Text on it is black or white, whichever is easier to read. */
  readonly accentColor?: string
  /** At the bottom of the first page, such as the names of the managing directors. At most 500 characters and 5 lines. */
  readonly footerText?: string
}

/** Of `createDraftPdf`. */
export interface DraftPdfOptions {
  readonly language: "de" | "en"
  /** TrueType fonts to use instead of the built-in Noto Sans, e.g. for other scripts. */
  readonly fonts?: { readonly regular: Uint8Array; readonly bold: Uint8Array }
  /** Layout, logo, accent colour and footer text. Without it, all sections follow in one column. */
  readonly design?: PdfDesign
  /** How many tags and attributes the invoice may have, default 1,500,000. More need more memory, around 1 GB for each million. */
  readonly maxTags?: number
}
export interface CreatePdfOptions extends DraftPdfOptions {
  /** Time of creation, default now. Set it to get the same bytes for the same input. */
  readonly date?: Date
}

/** Pages to look at, not an invoice. */
export interface DraftPdf {
  readonly pdf: Uint8Array
}
