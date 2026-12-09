// XSLT match patterns → XPath selections from the document node.

/** Split at top-level `|` (outside predicates, parentheses and strings). */
export const splitUnion = (s: string): string[] => {
  const out: string[] = []
  let depth = 0
  let quote = ""
  let cur = ""
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = ""
      cur += c
      continue
    }
    if (c === "'" || c === '"') quote = c
    else if (c === "[" || c === "(") depth++
    else if (c === "]" || c === ")") depth--
    else if (c === "|" && depth === 0) {
      out.push(cur.trim())
      cur = ""
      continue
    }
    cur += c
  }
  out.push(cur.trim())
  return out
}

const AXIS = /^(child|attribute|self|descendant|descendant-or-self)::/

/**
 * A pattern step `p` matches node N iff N ∈ `//p` evaluated from N's document node (for the
 * patterns that occur in practice: relative paths, `//` paths, attribute steps, predicates).
 * Absolute patterns (`/x`) and `root()`/`/` are used as-is.
 */
export const patternToSelect = (pattern: string): string =>
  splitUnion(pattern)
    .map((p) => {
      if (p.startsWith("/")) return p
      if (/^root\s*\(\s*\)$/.test(p)) return "/"
      if (AXIS.test(p)) return "//" + p.replace(/^child::/, "")
      return "//" + p
    })
    .map((p) => `(${p})`)
    .join(" | ")
