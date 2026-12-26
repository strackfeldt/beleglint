// JSON from strangers. JSON.parse makes far more of some texts than they take up themselves, all in one step that
// cannot be stopped, so the text is looked at first. A function for JSON.parse that sees each value with its source
// must not be used: V8 then keeps everything twice, and a request of 9 MB could end the whole process.
import { ApiError } from "./errors.ts"

/** Objects, lists and what is in them. 10,000 very detailed lines have a third of it. */
export const MAX_VALUES = 1_000_000

/** Digits without leading and trailing zeros, and the power of ten: equal for equal decimals. */
const canonical = (text: string) => {
  const [, whole, fraction = "", exponent = "0"] = /^-?(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text)!
  const digits = (whole + fraction).replace(/^0+/, "")
  const short = digits.replace(/0+$/, "")
  return short && `${short}e${Number(exponent) - fraction.length + digits.length - short.length}`
}
/** JavaScript rounds a number with too many digits, which could change the amount due by a cent. */
const isExact = (source: string) => source.length <= 100 && Number.isFinite(Number(source)) && canonical(source) === canonical(String(Number(source)))

const isDigit = (c: number) => c >= 48 && c <= 57
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13
/** Of a number: digits, and `+`, `-`, `.`, `e`, `E`. */
const isInNumber = (c: number) => isDigit(c) || c === 43 || c === 45 || c === 46 || c === 69 || c === 101

/** How many values a text has, and the first number that would be rounded. Correct for JSON; anything else is left for the parser. */
const inspect = (text: string): { readonly values: number; readonly rounded?: string } => {
  let values = 1
  let rounded: string | undefined
  for (let i = 0; i < text.length && values <= MAX_VALUES; i++) {
    const c = text.charCodeAt(i)
    if (c === 34 /* " */) {
      // The end is a quotation mark with an even number of backslashes before it.
      for (;;) {
        i = text.indexOf('"', i + 1)
        if (i < 0) return { values }
        let slashes = 0
        while (text.charCodeAt(i - 1 - slashes) === 92) slashes++
        if (slashes % 2 === 0) break
      }
    } else if (c === 44 /* , */) values++
    else if (c === 91 /* [ */ || c === 123 /* { */) {
      while (isSpace(text.charCodeAt(i + 1))) i++
      if (text.charCodeAt(i + 1) !== c + 2 /* ] or } */) values++ // the first one in it
    }
    else if (isDigit(c)) {
      const start = i
      while (isInNumber(text.charCodeAt(i + 1))) i++
      const source = text.slice(start, i + 1)
      if (rounded === undefined && (source.length > 15 || /e/i.test(source)) && /^\d+(\.\d+)?(e[+-]?\d+)?$/i.test(source) && !isExact(source)) rounded = text[start - 1] === "-" ? `-${source}` : source
    }
  }
  return { values, ...(rounded === undefined ? {} : { rounded }) }
}

export const parseJson = (body: Uint8Array): unknown => {
  // The reason would quote the invoice.
  const broken = () => new ApiError("bad-request", "The body is not JSON in UTF-8.")
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body)
  } catch {
    throw broken()
  }
  const { values, rounded } = inspect(text)
  if (values > MAX_VALUES) throw new ApiError("limit-exceeded", `The request has more than ${MAX_VALUES.toLocaleString("en")} values.`)
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw broken()
  }
  if (rounded !== undefined) throw new ApiError("bad-request", `The number ${rounded.slice(0, 100)} has more digits than JSON numbers can hold reliably. Send it as a string.`)
  return value
}
