// What is checked about the example of every rule: by check-examples.ts for the official rules in this repository, and by
// check-peppol.ts for those of Peppol.
import assert from "node:assert/strict"
import type { Report } from "beleglint"
import { fieldIds, invoiceFields } from "../src/lib/invoice-fields.ts"
import type { Rule } from "./generate-rules.ts"
import { buildExample, type Example, syntaxOf } from "./rule-examples.ts"

const steps = (path: string) => path.replace(/\[[^\]]*\]/g, "").replace(/^\/(ubl:Invoice|ubl-invoice:Invoice|cn:CreditNote|ubl-creditnote:CreditNote|rsm:CrossIndustryInvoice)\/?/, "")

/** An element of an invoice, which has at most one element without children per line. */
export interface Node { name: string; attributes: string; text: string; line: number; parent?: Node; children: Node[] }
export const parse = (lines: ReadonlyArray<string>) => {
  const top: Node = { name: "", attributes: "", text: "", line: -1, children: [] }
  let open = top
  lines.forEach((l, line) => {
    for (const [, close, name, attributes, empty, text] of l.matchAll(/<(\/?)([\w:]+)([^>]*?)(\/?)>([^<]*)/g)) {
      if (close) open = open.parent!
      else {
        const node: Node = { name: name!, attributes: attributes!, text: text!.trim(), line, parent: open, children: [] }
        open.children.push(node)
        if (!empty) open = node
      }
    }
  })
  return top.children.at(-1)!
}
/** The elements at a path with conditions such as `[cbc:ID="VAT"]`. An attribute at the end counts as its element. */
const select = (root: Node, path: string) => {
  const values = (node: Node, inner: string) =>
    inner.startsWith("@") ? [...node.attributes.matchAll(new RegExp(` ${inner.slice(1)}="([^"]*)"`, "g"))].map((m) => m[1]) : inner.split("/").reduce((nodes, name) => nodes.flatMap((n) => n.children.filter((c) => c.name === name)), [node]).map((n) => n.text)
  const everything = (node: Node): Node[] => [node, ...node.children.flatMap(everything)]
  return (path.match(/(?:[^/[]|\[[^\]]*\])+/g) ?? []).filter((step) => !step.startsWith("@")).reduce((nodes, step) => {
    const conditions = [...step.matchAll(/\[([^\]="!]+)(!?)="([^"]*)"\]/g)]
    return nodes.flatMap((n) => n.children.filter((c) => c.name === step.replace(/\[.*$/, "") && conditions.every(([, inner, not, value]) => values(c, inner!).includes(value!) === !not)))
  }, path.startsWith("//") ? everything(root) : [root])
}
const within = (node: Node | undefined, other: Node): boolean => node !== undefined && (node === other || within(node.parent, other))
const at = (node: Node, from: number, to: number): Node[] => [...(node.line >= from && node.line < to ? [node] : []), ...node.children.flatMap((c) => at(c, from, to))]
/** Examples that change something else than the places on the page, which depend on it. */
const elsewhere = /^(BR-B-01|BR-CO-18 UBL|PEPPOL-EN16931-R008|BR-FXEXT-(E|AE|IC|G|O)-08rev)$/

/** Rules that CII reports at the element that needs another one: at each line, and at the payment means. */
const foundElsewhere = ["BR-CO-18", "PEPPOL-EN16931-R061"]

/** Checks the example of a rule: that the mistake is reported, that the excerpt shows all of it, and that the places on the page lead to it.
 * @param known rules that report the invoice even though it is right */
export const checkExample = async (rule: Rule, example: Example, validate: (xml: string) => Promise<Report>, known: ReadonlyArray<string> = []) => {
  const { id } = rule
  const syntax = syntaxOf(example)
  const isElsewhere = elsewhere.test(id) || elsewhere.test(`${id} ${syntax}`)
  const { invoice, mistake, right, wrong } = buildExample(example)
  assert.ok(right && wrong && right !== wrong, `the example of ${id} shows nothing`)
  const before = (await validate(invoice)).findings
  assert.deepEqual(before.filter((f) => (f.severity !== "information" || f.ruleId === id) && !known.includes(f.ruleId)).map((f) => f.ruleId), [], `the invoice of ${id} has findings without the mistake`)
  // A reader must see everything that causes the finding.
  const unchanged = new Set(invoice.split("\n"))
  const hidden = mistake.split("\n").filter((l) => !unchanged.has(l) && !wrong.includes(l.trim()))
  assert.deepEqual(hidden, [], `the example of ${id} does not show the whole mistake`)
  const findings = (await validate(mistake)).findings
  const found = findings.map((f) => f.ruleId)
  assert.ok(found.includes(id), `${id} is not reported, but: ${found.join(", ")}`)
  // With its conditions, a place on the page leads to what the example changes: to the wrong value, or to one that is missing.
  const paths = fieldIds(rule).flatMap((f) => invoiceFields[f]![syntax === "CII" ? "cii" : "ubl"] ?? [])
  let lines = example.invoice
  const leads = example.edits.map((edit) => {
    const change = edit(lines)
    const root = parse(change.added ? change.lines : lines)
    lines = change.lines
    const changed = at(root, change.at, change.at + (change.added || change.removed))
    return paths.some((path) => path.startsWith("//@") || select(root, path).some((n) => changed.some((c) => within(n, c) || within(c, n))))
  })
  assert.equal(leads.some(Boolean), !isElsewhere, `${id}: the places on the page ${isElsewhere ? "lead" : "do not lead"} to the mistake`)
  // The page lists the place where the validator finds the mistake, an element in it, or one around it.
  const places = paths.map(steps)
  const locations = findings.flatMap((f) => (f.ruleId === id && f.location ? [steps(f.location).replace(/\/ram:ChargeIndicator$/, "")] : [])) // CII: the rule is about the amount next to it
  const listed = locations.some((l) => !l || places.some((p) => p.startsWith("//") || `${p}/`.startsWith(`${l}/`) || `${l}/`.startsWith(`${p}/`)))
  assert.ok(!places.length || !locations.length || listed || (syntax === "CII" && foundElsewhere.includes(id)), `${id} is found at ${locations.join(", ")}, but its page lists ${places.join(", ")}`)
}
