// Reads what a Schematron file says about each rule, as its publisher wrote it, to compare rules with each other.
import type { CompiledSchematron } from "../../../packages/core/src/internals.ts"

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()

/** The variables and functions of a Schematron file with their definitions, by name: `$isCVD`, `u:gln`. */
export const definitionsIn = (sources: ReadonlyArray<string>) => {
  const found = new Map<string, string>()
  const add = (name: string, value: string) => found.set(name, `${found.has(name) ? `${found.get(name)}\n` : ""}${oneLine(value)}`)
  for (const source of sources) {
    const xml = source.replace(/<!--[^]*?-->/g, "")
    for (const [, attributes, text] of xml.matchAll(/<(?:\w+:)?let\b([^>]*?)(?:\/>|>([^<]*)<)/g)) {
      const name = /\bname="([^"]+)"/.exec(attributes!)?.[1]
      if (name) add(`$${name}`, /\bvalue=("[^"]*"|'[^']*')/.exec(attributes!)?.[1] ?? text ?? "")
    }
    for (const [whole, name] of xml.matchAll(/<(?:\w+:)?function\b[^>]*?\bname="([^"]+)"[^]*?<\/(?:\w+:)?function>/g)) add(name!, whole)
  }
  return found
}
/** The definitions that an expression depends on, also through others. */
export const dependenciesOf = (expression: string, definitions: ReadonlyMap<string, string>) => {
  const used = new Map<string, string>()
  const visit = (text: string) => {
    for (const [name] of text.matchAll(/\$[\w.-]+|\b[\w-]+:[\w-]+(?=\s*\()/g)) {
      const definition = definitions.get(name)
      if (definition === undefined || used.has(name)) continue
      used.set(name, definition)
      visit(definition)
    }
  }
  visit(expression)
  return [...used].map(([name, definition]) => `${name} := ${definition}`).sort()
}

export interface Check {
  id: string
  flag: "error" | "warning" | "information"
  kind: "assert" | "report"
  context: string
  test: string
  /** The official message without the ID that most repeat, as "[BR-01]-An Invoice shall …". */
  message: string
}
export const checksOf = ({ patterns }: Pick<CompiledSchematron, "patterns">): Check[] =>
  patterns.flatMap((p) =>
    p.rules.flatMap(({ context, asserts }) =>
      asserts.map((a) => ({
        id: a.id,
        flag: a.flag === "fatal" ? ("error" as const) : a.flag,
        kind: a.kind,
        context: oneLine(context),
        test: oneLine(a.test),
        message: oneLine(a.message.map((part) => (part.kind === "text" ? part.text : "…")).join("")).replace(/^\[[^\]]+\]\s*-?\s*/, ""),
      })),
    ),
  )

/** A list of codes in a test: `contains(' 380 381 ', …)` or `tokenize('380 381', '\\s')`. The space at the end of the first is missing in some releases. */
const codeLists = /contains\(\s*'( [^']+)'|tokenize\(\s*'([^']+)'\s*,\s*'\\s'/g
/** The codes that a text lists itself. `contains` looks for a code between two spaces, so without the last space the last code is not allowed. */
export const codesIn = (text: string) => [...text.matchAll(codeLists)].flatMap((m) => m[1]?.split(/\s+/).slice(1, -1) ?? m[2]!.trim().split(/\s+/))
/** The text without these codes, to compare the rest. */
export const withoutCodes = (text: string) => text.replace(codeLists, "codes(")
