// What the fast engine may be used for: the rules whose results are compared with KoSIT's. It is the
// content that counts. A rule set can call itself official and still have files of the user's, and
// rules can come from anywhere.
import { checksumAt } from "./checksum.ts"
import { SHIPPED } from "./shipped-files.ts"
import type { RuleSet } from "./types.ts"

export const isShippedFile = (path: string, bytes: Uint8Array): boolean => SHIPPED.has(checksumAt(path, bytes))

const matches = new WeakMap<RuleSet["match"], boolean>()
export const isShippedMatch = (match: RuleSet["match"]): boolean => {
  let shipped = matches.get(match)
  if (shipped === undefined) matches.set(match, (shipped = SHIPPED.has(checksumAt("match", new TextEncoder().encode(JSON.stringify([match.xpath, match.namespaces]))))))
  return shipped
}
