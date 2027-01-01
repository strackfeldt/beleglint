// Finds the rules in a report, whichever validator wrote it: beleglint, KoSIT's and others in Java, or a website.
import { schemaErrorKinds } from "./schema-error-kinds.ts"

/** ID and title of each rule, by its ID in lower case. Without a title, the ID is that of the page to show instead. */
export type RuleIndex = Readonly<Record<string, readonly [id: string, title?: string]>>
export interface FoundRules {
  rules: ReadonlyArray<{ id: string; title: string }>
  /** What looks like a rule, but has no page. */
  unknown: ReadonlyArray<string>
}

/** Words with parts, such as BR-DE-15 or cvc-complex-type.2.4.a, and the ID that beleglint gives all schema errors. */
const words = /\b[A-Za-z]\w*(?:[-.]\w+)+|\bXSD\b/g
/** Longer than every ID. A report can contain whole files as one word. */
const LONGEST = 80
/** The ID at the start of a word, which ends with a number. */
const looksLikeRule = /^(BR-|PEPPOL-(EN16931|COMMON)-|(CII|UBL)-(SR|CR|DT)-|FX-SCH-|(DE|DK|GR|IS|IT|NL|NO|SE|SK)-[RS]-).*\d\w*/i

/** In the order of the report, each once. */
export const findRules = (report: string, index: RuleIndex): FoundRules => {
  const [rules, unknown] = [new Map<string, string>(), new Set<string>()]
  const add = (word: string): boolean => {
    const key = word.toLowerCase()
    if (!Object.hasOwn(index, key)) return false
    const [id, title] = index[key]!
    if (title === undefined) return add(id)
    rules.set(id, title)
    return true
  }
  /** A message can follow without a space: "[BR-01]-An Invoice" has one, "BR-01-An Invoice" has not. A number belongs to the ID. */
  const find = (word: string): boolean => {
    const shorter = word.replace(/[-.][A-Za-z_]\w*$/, "")
    return add(word) || (shorter !== word && find(shorter))
  }
  for (const line of report.split("\n")) {
    for (const [word] of line.matchAll(words)) {
      const start = word.slice(0, LONGEST)
      const id = looksLikeRule.exec(start)?.[0]
      if (!find(start) && id) unknown.add(id)
    }
    // JSON can have all findings on one line.
    for (const kind of schemaErrorKinds) if (kind.pattern.test(line)) add(kind.id)
  }
  // XSD is only worth showing if no message says more.
  if ([...rules.keys()].some((id) => id.startsWith("cvc-"))) rules.delete("XSD")
  return { rules: [...rules].map(([id, title]) => ({ id, title })), unknown: [...unknown] }
}
