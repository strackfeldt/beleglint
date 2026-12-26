// What the fast engine may be used for: the rules whose results are compared with KoSIT's. A rule set
// can call itself official and still be the user's in part, and rule files can come from anywhere.
// (OpenPeppol's files do not come with beleglint, but their results are compared too.)
// So a step counts as ours only if it is defined like one of ours, and each file it can reach is ours.
import { checksumAt, matchKey, stepKey, syntaxKey } from "./checksum.ts"
import { PEPPOL } from "./peppol-checksums.ts"
import { SHIPPED } from "./shipped-files.ts"
import type { RuleSet } from "./types.ts"

const isOurs = (sum: number) => SHIPPED.has(sum) || PEPPOL.has(sum)
const isShipped = (what: string, key: string) => isOurs(checksumAt(what, new TextEncoder().encode(key)))
const cached = <K extends object>(f: (key: K) => boolean) => {
  const known = new WeakMap<K, boolean>()
  return (key: K): boolean => {
    let r = known.get(key)
    if (r === undefined) known.set(key, (r = f(key)))
    return r
  }
}

export const isShippedFile = (path: string, bytes: Uint8Array): boolean => isOurs(checksumAt(path, bytes))
export const isShippedMatch = cached((match: RuleSet["match"]) => isShipped("match", matchKey(match)))
/** Whether the expression is one of ours, and the syntax the one that we use it for. */
export const isShippedForSyntax = cached((rs: RuleSet) => isShipped("syntax", syntaxKey(rs)))
/** Whether a step is defined like one of ours; its files may still differ. */
export const isShippedStep = cached((step: RuleSet["steps"][number]) => isShipped("step", stepKey(step)))
