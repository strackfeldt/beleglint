// Finds the rules in a report, whichever validator wrote it: beleglint, KoSIT's and others in Java, or a website.
import { schemaErrorKind } from "./schema-error-kinds.ts"

/** ID and title of each rule, by its ID in lower case. Without a title, the ID is that of the page to show instead. */
export type RuleIndex = Readonly<Record<string, readonly [id: string, title?: string]>>
export interface FoundRules {
  rules: ReadonlyArray<{ id: string; title: string }>
  /** What looks like a rule, but has no page. */
  unknown: ReadonlyArray<string>
}

/** Words with parts, such as BR-DE-15 or cvc-complex-type.2.4.a, and the ID that beleglint gives all schema errors. */
const words = /[A-Za-z]\w*(?:[-.]\w+)+|\bXSD\b/g
const looksLikeRule = /^(BR-|PEPPOL-(EN16931|COMMON)-|(CII|UBL)-(SR|CR|DT)-|FX-SCH-).*\d/

/** In the order of the report, each once. */
export const findRules = (report: string, index: RuleIndex): FoundRules => {
  const [rules, unknown] = [new Map<string, string>(), new Set<string>()]
  const add = (word: string) => {
    const [id, title] = index[word.toLowerCase()] ?? []
    if (id === undefined) return false
    if (title === undefined) return add(id)
    rules.set(id, title)
    return true
  }
  for (const line of report.split("\n")) {
    for (const [word] of line.matchAll(words)) {
      // A message can follow without a space: "[BR-01]-An Invoice" has one, "BR-01-An Invoice" has not.
      let id = word
      while (!add(id) && /[-.]/.test(id)) id = id.replace(/[-.]\w+$/, "")
      if (!/[-.]/.test(id) && !(id.toLowerCase() in index) && looksLikeRule.test(word)) unknown.add(word)
    }
    const kind = schemaErrorKind(line)
    if (kind) add(kind.id)
  }
  // XSD is only worth showing if no message says more.
  if ([...rules.keys()].some((id) => id.startsWith("cvc-"))) rules.delete("XSD")
  return { rules: [...rules].map(([id, title]) => ({ id, title })), unknown: [...unknown] }
}
