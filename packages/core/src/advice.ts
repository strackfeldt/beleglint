// Messages of errors often end with what to do, in the words of this package: an option or a function.
// A program with other words for it, such as a server, needs to know which advice it is, and the message without it.

export interface Advice {
  /**
   * What would help. `raise-max-tags`: the option `maxTags`. `peppol-rules`: the rules of OpenPeppol, see `beleglint/peppol`.
   * `own-pdf`: `embedInvoice` with a PDF of your own. `other-fonts`: the option `fonts`, or `embedInvoice`.
   * Later versions may have more.
   */
  readonly code: "raise-max-tags" | "peppol-rules" | "own-pdf" | "other-fonts"
  /** The message of the error without the advice. */
  readonly problem: string
}

/** The text of an error, with what is known about the advice in it. */
export interface Explained {
  readonly message: string
  readonly advice?: Advice
}

export const explained = (problem: string, code: Advice["code"], advice: string): Explained => ({ message: `${problem} ${advice}`, advice: { code, problem } })

/** The same with more text around it. */
export const within = (before: string, { message, advice }: Explained, after = ""): Explained => ({
  message: before + message + after,
  ...(advice ? { advice: { ...advice, problem: before + advice.problem + after } } : {}),
})
