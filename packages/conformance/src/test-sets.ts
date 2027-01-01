// Per-rule unit tests in the testSet format of difi/vefa, as CEN and OpenPeppol publish them: small
// invoices, and which rules must fire on each.
import { parseXmlDocument, serializeToWellFormedString, type Element } from "slimdom"
import { parseInput, runSchematron, type CompiledSchematron } from "../../core/src/internals.ts"

const VEFA = "http://difi.no/xsd/vefa/validator/1.0"

export interface TestCase {
  readonly xml: string
  /** The rules this set of tests is about; none of them may fire unless listed below. */
  readonly scope: ReadonlySet<string>
  readonly expected: ReadonlyArray<{ readonly rule: string; readonly outcome: string }>
}

/** The tests in a file; none if it is something else. */
export const testCases = (file: string): TestCase[] => {
  const root = parseXmlDocument(file).documentElement!
  if (root.namespaceURI !== VEFA) return []
  const scope = new Set(root.children.filter((c) => c.localName === "assert").flatMap((a) => a.children.filter((s) => s.localName === "scope").map((s) => s.textContent!.trim())))
  return root.children
    .filter((c) => c.localName === "test")
    .map((test) => ({
      xml: serializeToWellFormedString(test.children.find((c) => c.localName !== "assert") as Element),
      scope,
      expected: (test.children.find((c) => c.localName === "assert")?.children ?? []).map((e) => ({ rule: e.textContent!.trim(), outcome: e.localName })),
    }))
}

/** What is not as the test expects. */
export const failuresOf = (test: TestCase, schematron: ReadonlyArray<CompiledSchematron>): string[] => {
  const parsed = parseInput(test.xml)
  if (!parsed.ok) throw new Error(parsed.error)
  const fired = new Map<string, string>()
  const out: string[] = []
  for (const s of schematron) {
    const r = runSchematron(s, parsed.value.doc)
    for (const x of r.findings) fired.set(x.id, x.flag)
    out.push(...r.problems.map((p) => `${p.id}: ${p.error}`))
  }
  for (const { rule, outcome } of test.expected) {
    if (outcome === "success" && fired.has(rule)) out.push(`expected ${rule} to pass, fired ${fired.get(rule)}`)
    if (outcome === "error" && fired.get(rule) !== "fatal") out.push(`expected ${rule} fatal, got ${fired.get(rule) ?? "pass"}`)
    if (outcome === "warning" && fired.get(rule) !== "warning") out.push(`expected ${rule} warning, got ${fired.get(rule) ?? "pass"}`)
  }
  const listed = new Set(test.expected.map((e) => e.rule))
  for (const [id, flag] of fired) if (test.scope.has(id) && !listed.has(id)) out.push(`unexpected ${id} ${flag}`)
  return out
}
