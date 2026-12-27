import type { Advice, Explained } from "../advice.ts"
import type { PdfDesign, PdfProblem } from "./types.ts"

/** The PDF or the XML cannot be used. */
export class PdfInputError extends Error {
  readonly _tag = "beleglint/PdfInputError"
  override readonly name = "PdfInputError"
  /** `pdf`: not a PDF, or damaged. `xml`: not an invoice that ZUGFeRD can hold. `size`: one of them takes up too much memory, or has an amount with too many digits for one line. `characters`: the font lacks some. */
  readonly reason: "pdf" | "encrypted" | "signed" | "size" | "xml" | "characters"
  /** If the message says what to do with this package. */
  declare readonly advice?: Advice
  constructor(reason: PdfInputError["reason"], text: string | Explained) {
    const { message, advice }: Explained = typeof text === "string" ? { message: text } : text
    super(message)
    this.reason = reason
    if (advice) this.advice = advice
  }
}

/** The option `outputProfile` cannot be used. */
export class OutputProfileError extends TypeError {
  readonly _tag = "beleglint/OutputProfileError"
  override readonly name = "OutputProfileError"
}

/** A setting of the option `design` cannot be used. */
export class PdfDesignError extends TypeError {
  readonly _tag = "beleglint/PdfDesignError"
  override readonly name = "PdfDesignError"
  /** Which one. Undefined if it is the design as a whole. */
  readonly setting: keyof PdfDesign | undefined
  /** What is wrong with it, to follow its name. */
  readonly problem: string
  constructor(setting: PdfDesignError["setting"], problem: string) {
    super(`design${setting ? `.${setting}` : ""} ${problem}`)
    this.setting = setting
    this.problem = problem
  }
}

/** The PDF cannot be made PDF/A-3 without changing how it looks. */
export class PdfConformanceError extends Error {
  readonly _tag = "beleglint/PdfConformanceError"
  override readonly name = "PdfConformanceError"
  readonly problems: ReadonlyArray<PdfProblem>
  constructor(problems: ReadonlyArray<PdfProblem>) {
    super(`The PDF cannot be made PDF/A-3:${problems.map((p) => `\n  ${p.page ? `page ${p.page}: ` : ""}${p.message}`).join("")}`)
    this.problems = problems
  }
}
