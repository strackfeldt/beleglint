// Text for the pages of an invoice: which characters can be shown, where lines break, and that amounts never do.
import { explained } from "../advice.ts"
import { PdfInputError } from "./errors.ts"
import type { Typeface } from "./typeface.ts"

export interface Style {
  readonly size?: number
  readonly bold?: boolean
  readonly grey?: boolean
  readonly align?: "right"
  /** An amount with its currency: all of it stays on one line. */
  readonly whole?: boolean
}

/** Smaller amounts could not be read on paper. */
export const MIN_SIZE = 5

/** Scripts whose letters change with their neighbours or run from right to left. */
const COMPLEX = /[\u0590-\u08ff\u0900-\u0dff\u0f00-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefe]/u

const withCode = (c: string) => `${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`

/** 10,000 lines take up around 500 pages, and with very many details a few thousand. */
export const MAX_PAGES = 10_000

export class Words {
  readonly regular: Typeface
  readonly bold: Typeface
  /** Numbers that must not break, without a sign. */
  private readonly amounts: ReadonlySet<string>

  constructor(regular: Typeface, bold: Typeface, amounts: ReadonlySet<string>) {
    this.regular = regular
    this.bold = bold
    this.amounts = amounts
  }

  /** The amounts in a text, with a sign or bracket next to them. Other long numbers in it, such as in a description, may break. */
  amountsIn(text: string): string[] {
    return text.split(/\s+/).filter((word) => {
      let [from, to] = [0, word.length]
      while ("(−+".includes(word[from] ?? " ")) from++
      while (to > from && "%),.".includes(word[to - 1]!)) to--
      return this.amounts.has(word.slice(from, to))
    })
  }

  private readonly missing = new Set<string>()

  /** The text as the font can show it. */
  clean(s: string): string {
    const out = s
      .normalize("NFC")
      .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufe00-\ufe0f]/g, "")
      .replace(/[\t\u2028\u2029]/g, " ")
      .replace(/[\0-\x09\x0b-\x1f\x7f-\x9f]/g, "")
    for (const c of out) if (!this.canShow(c)) this.missing.add(c)
    return out
  }
  private canShow(c: string) {
    return c === "\n" || (!COMPLEX.test(c) && this.regular.has(c.codePointAt(0)!) && this.bold.has(c.codePointAt(0)!))
  }
  /** The characters that `clean` would leave and the font lacks, without remembering them. */
  unshown(s: string): string[] {
    const before = new Set(this.missing)
    const found = [...new Set(this.clean(s))].filter((c) => !this.canShow(c))
    for (const c of this.missing) if (!before.has(c)) this.missing.delete(c)
    return found.map(withCode)
  }

  /** Lines that are at most `width` wide. */
  wrap(source: string, width: number, { size = 9, bold }: Style = {}): string[] {
    const font = bold ? this.bold : this.regular
    const lines: string[] = []
    for (const paragraph of this.clean(source.replace(/\r\n?/g, "\n")).split("\n")) {
      let line = ""
      // Chinese, Japanese and Korean break after every character.
      for (const word of paragraph.match(/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+|\s+/gu) ?? []) {
        if (font.width(line + word.trimEnd(), size) <= width) {
          line += word
          continue
        }
        if (line.trim()) lines.push(line.trimEnd())
        line = word.trimStart()
        if (font.width(line.trimEnd(), size) <= width) continue
        // A word that is longer than a line.
        const characters = Array.from(line)
        line = ""
        let used = 0
        for (const character of characters) {
          const more = font.width(character, size)
          if (line && used + more > width) {
            lines.push(line)
            line = ""
            used = 0
          }
          line += character
          used += more
        }
      }
      lines.push(line.trimEnd())
    }
    while (lines.length > 1 && !lines.at(-1)) lines.pop()
    return lines
  }

  /** The size at which no amount in the text is wider than `width`. */
  fit({ text, width, size = 9, bold, whole }: Style & { readonly text: string; readonly width: number }): number {
    const font = bold ? this.bold : this.regular
    let fitting = size
    for (const amount of whole ? [text] : this.amountsIn(text)) {
      const wide = font.width(amount, size)
      // Rounded down, as page content has two decimals.
      if (wide > width) fitting = Math.min(fitting, Math.floor(((size * width) / wide) * 100) / 100)
      if (fitting < MIN_SIZE) throw new PdfInputError("size", `An amount of the invoice has too many digits to be legible on one line: ${amount.length > 100 ? `${amount.slice(0, 100)}…` : amount}`)
    }
    return fitting
  }

  /** The text, or as much of its beginning as fits. */
  cut(s: string, width: number, size: number): string {
    if (this.regular.width(s, size) <= width) return s
    let out = ""
    let left = width - this.regular.width("…", size)
    for (const c of s) {
      left -= this.regular.width(c, size)
      if (left < 0) break
      out += c
    }
    return `${out}…`
  }

  /** Throws if a text had characters that cannot be shown. */
  check() {
    if (this.missing.size) {
      const list = [...this.missing].slice(0, 10).map(withCode)
      const complex = [...this.missing].every((c) => COMPLEX.test(c))
      const problem = `The invoice has characters that the PDF cannot show: ${list.join(", ")}${this.missing.size > 10 ? ", …" : ""}.`
      throw new PdfInputError("characters", complex ? `${problem} This script is not supported.` : explained(problem, "other-fonts", "Pass fonts that have them, or use embedInvoice with a PDF of your own."))
    }
  }
}
