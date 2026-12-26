// The Factur-X rules look codes up in a file beside the Schematron, with XSLT's document():
//
//   document('X_codedb.xml')/codedb/cl[@id=8]/enumeration[@value=$codeValue1]
//
// XPath itself has no such function. So each list becomes a variable of the schema, and the test
// compares with it. The rule file stays as it is, and so does the test that is reported.
//
// The two are only the same where nothing but the existence of the entry matters. So this knows the tests
// that the publishers write, and no others: any other use of document() is left as it is, which is an
// error when the rule is evaluated, and the report is incomplete.
import { parseDocument } from "../fast/documents.ts"
import { trim } from "../fast/text.ts"
import { SchematronCompileError } from "./errors.ts"
import { stringLiteral, type Let } from "./lets.ts"

/** The whole test: the entry exists, or there is no code. */
const LOOKUP = /^\s*(string-length\(\$[A-Za-z_][\w.-]*\)\s*=\s*0\s+or\s+)?document\('([^']+)'\)\/codedb\/cl\[@id=(\d{1,15})\]\/enumeration\[@value=(\$[A-Za-z_][\w.-]*)\]\s*$/

type Named = { readonly localName: string | null; readonly namespaceURI: string | null }
const is = (e: Named, name: string) => e.localName === name && !e.namespaceURI

const readLists = (xml: string, href: string): ReadonlyMap<number, ReadonlyArray<string>> => {
  const lists = new Map<number, string[]>()
  const root = parseDocument(xml).documentElement
  if (!root || !is(root, "codedb")) throw new SchematronCompileError(`${href} has no code lists: its root element is not codedb without a namespace`)
  for (const cl of root.children) {
    const id = cl.getAttribute("id")
    if (!is(cl, "cl") || id === null) continue
    if (!/^\d{1,15}$/.test(trim(id))) throw new SchematronCompileError(`${href} has a code list whose id is not a whole number: "${id}"`)
    const codes = cl.children.flatMap((e) => (is(e, "enumeration") ? (e.getAttribute("value") ?? []) : []))
    lists.set(Number(id), [...(lists.get(Number(id)) ?? []), ...codes])
  }
  return lists
}

/**
 * Returns a function that replaces the lookup in a test.
 * @param globals the variables of the schema; the lists are added to them when a test needs them
 * @param read the content of a file, by its name in the test
 * @param mentions whether the schema has this text anywhere
 */
export const codeLists = (globals: Let[], read: (href: string) => string, mentions: (text: string) => boolean): ((test: string) => string) => {
  // No variable of the schema, in whatever scope, may take the place of a list, nor a list that of a missing variable.
  let prefix: string | undefined
  const unusedPrefix = () => {
    let p = "beleglint-codes"
    while (mentions(p)) p += "-"
    return p
  }
  const files = new Map<string, ReturnType<typeof readLists>>()
  const names = new Map<string, string>()
  return (test) =>
    test.replace(LOOKUP, (_, before: string | undefined, href: string, id: string, value: string) => {
      const key = `${href}#${Number(id)}`
      let name = names.get(key)
      if (!name) {
        let lists = files.get(href)
        if (!lists) files.set(href, (lists = readLists(read(href), href)))
        const codes = lists.get(Number(id))
        if (!codes) throw new SchematronCompileError(`${href} has no code list ${id}`)
        names.set(key, (name = `${(prefix ??= unusedPrefix())}-${names.size + 1}`))
        globals.push({ name, value: `(${codes.map(stringLiteral).join(", ")})` })
      }
      return `${before ?? ""}(${value} = $${name})`
    })
}
