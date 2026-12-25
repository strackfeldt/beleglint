// The Factur-X rules look codes up in a file beside the Schematron, with XSLT's document():
//
//   document('X_codedb.xml')/codedb/cl[@id=8]/enumeration[@value=$codeValue1]
//
// XPath itself has no such function. So each list becomes a variable of the schema, and the test
// compares with it. The rule file stays as it is, and so does the test that is reported.
import { parseDocument } from "../fast/documents.ts"
import { SchematronCompileError } from "./errors.ts"
import { stringLiteral, type Let } from "./lets.ts"

const LOOKUP = /document\('([^']+)'\)\/codedb\/cl\[@id=(\d+)\]\/enumeration\[@value=(\$[\w.-]+)\]/g

const readLists = (xml: string): ReadonlyMap<number, ReadonlyArray<string>> => {
  const lists = new Map<number, string[]>()
  for (const cl of parseDocument(xml).documentElement?.children ?? []) {
    if (cl.localName !== "cl") continue
    const id = Number(cl.getAttribute("id"))
    const codes = cl.children.flatMap((e) => (e.localName === "enumeration" ? [e.getAttribute("value") ?? ""] : []))
    lists.set(id, [...(lists.get(id) ?? []), ...codes])
  }
  return lists
}

/**
 * Returns a function that replaces the lookups in a test.
 * @param globals the variables of the schema; the lists are added to them when a test needs them
 * @param read the content of a file, by its name in the test
 */
export const codeLists = (globals: Let[], read: (href: string) => string): ((test: string) => string) => {
  const files = new Map<string, ReturnType<typeof readLists>>()
  const names = new Map<string, string>()
  return (test) =>
    test.replace(LOOKUP, (_, href: string, id: string, value: string) => {
      const key = `${href}#${Number(id)}`
      let name = names.get(key)
      if (!name) {
        let lists = files.get(href)
        if (!lists) files.set(href, (lists = readLists(read(href))))
        const codes = lists.get(Number(id))
        if (!codes) throw new SchematronCompileError(`${href} has no code list ${id}`)
        names.set(key, (name = `beleglint-codes-${files.size}-${Number(id)}`))
        globals.push({ name, value: `(${codes.map(stringLiteral).join(", ")})` })
      }
      return `(${value} = $${name})`
    })
}
