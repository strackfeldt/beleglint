// Check digits of IBANs: `xs:integer(<up to 34 digits>) mod 97`. fontoxpath's numbers are doubles. As an
// xs:integer it rejects such a number, and as an xs:decimal it computes a wrong remainder without a word.
// So where a test takes the remainder of a cast, numbers of 16 digits and more go to a function of ours.
import { fontoxpath } from "../lazy.ts"

const NAMESPACE = "https://beleglint.vercel.app/ns/xpath"

/** Where the parenthesis opened just before `from` closes, skipping string literals; -1 if it does not. */
const closing = (expr: string, from: number): number => {
  let depth = 1
  for (let i = from; i < expr.length; i++) {
    const c = expr[i]!
    if (c === "'" || c === '"') {
      i = expr.indexOf(c, i + 1)
      if (i < 0) return -1
    } else if (c === "(") depth++
    else if (c === ")" && --depth === 0) return i
  }
  return -1
}

/** What may stand before the cast: nothing that binds as tightly as `mod`, like the `*` in `2 * xs:integer($x) mod 97`. */
const START = /(?:^|[(,=<>]|\b(?:and|or|return|then|else|eq|ne|lt|le|gt|ge))\s*$/

export const exactRemainders = (expr: string): string => {
  if (!/\bmod\b/.test(expr)) return expr
  const casts = /'[^']*'|"[^"]*"|(?<![\w:$-])xs:(integer|decimal)\s*\(/g
  let out = ""
  let done = 0
  for (let m = casts.exec(expr); m; m = casts.exec(expr)) {
    if (!m[1]) continue
    const end = closing(expr, casts.lastIndex)
    const mod = end < 0 ? null : /^\)\s*mod\s+(\d{1,9})(?![\w.])/.exec(expr.slice(end))
    if (!mod || !START.test(expr.slice(0, m.index))) continue
    const value = expr.slice(casts.lastIndex, end)
    out += `${expr.slice(done, m.index)}(let $beleglint-value := (${value}) return if (matches(xs:string($beleglint-value), '^\\s*[+\\-]?[0-9]{16,}\\s*$')) then Q{${NAMESPACE}}remainder(xs:string($beleglint-value), ${mod[1]}) else xs:${m[1]}($beleglint-value) mod ${mod[1]})`
    done = casts.lastIndex = end + mod[0].length
  }
  return out + expr.slice(done)
}

let registered = false
/** Make the function known to fontoxpath (once). */
export const registerRemainder = () => {
  if (registered) return
  fontoxpath.get().registerCustomXPathFunction({ namespaceURI: NAMESPACE, localName: "remainder" }, ["xs:string", "xs:integer"], "xs:integer", ((_context: unknown, value: string, by: number) => Number(BigInt(value.trim().replace(/^\+/, "")) % BigInt(by))) as never)
  registered = true
}
