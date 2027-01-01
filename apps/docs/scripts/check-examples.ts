// Checks what the site shows against the validator itself: the demo invoices and the example of every rule.
// Also checks that the German version is complete.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createValidator } from "beleglint"
import { ruleTitles } from "../src/lib/rule-titles.ts"
import { ruleTitles as germanTitles } from "../src/lib/rule-titles.de.ts"
import { fieldIds, invoiceFields } from "../src/lib/invoice-fields.ts"
import type { RuleData } from "./generate-rules.ts"
import { schemaErrorKind } from "../src/lib/schema-error-kinds.ts"
import { schemaErrors } from "../src/lib/schema-errors.ts"
import { buildExample, examples, schemaExamples } from "./rule-examples.ts"

const sample = (name: string) => readFileSync(join(import.meta.dirname, "../public/samples", name), "utf8")
const validator = createValidator()
const ids = async (xml: string) => {
  const report = await validator.validate(xml)
  return { report, ids: report.findings.filter((f) => f.severity !== "information").map((f) => f.ruleId) }
}

const valid = sample("valid.xml")
const good = await ids(valid)
assert.deepEqual(good.ids, [], "valid.xml has findings")
assert.ok(good.report.valid && good.report.complete)
const broken = await ids(sample("broken.xml"))
assert.ok(broken.report.complete && !broken.report.valid)
console.log("broken.xml:", broken.ids.join(", "))

// Every mistake is reported by its rule, in an invoice that is fine without it. Some rules only run in another rule set
// than the one that fits the invoice, and some look at things that the schema has already refused.
const results = new Map<string, ReturnType<typeof validator.validate>>()
const validate = (xml: string, ruleSet: string | undefined) => {
  const key = `${ruleSet} ${xml}`
  const result = results.get(key) ?? validator.validate(xml, { schematronAfterXsdErrors: true, ...(ruleSet ? { ruleSet } : {}) })
  results.set(key, result)
  return result
}
const { rules } = JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated/rules.json"), "utf8")) as RuleData
const messages = new Map(rules.map((r) => [r.id, r.messages]))
const steps = (path: string) => path.replace(/\[[^\]]*\]/g, "").replace(/^\/(ubl:Invoice|rsm:CrossIndustryInvoice)\/?/, "")

/** An element of an invoice, which has at most one element without children per line. */
interface Node { name: string; attributes: string; text: string; line: number; parent?: Node; children: Node[] }
const parse = (lines: ReadonlyArray<string>) => {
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
const elsewhere = /^(BR-B-01|BR-CO-18|PEPPOL-EN16931-R008|BR-FXEXT-(E|AE|IC|G|O)-08rev)$/

for (const [id, example] of Object.entries(examples)) {
  assert.ok(messages.has(id), `example for ${id}, which is no rule`)
  const { invoice, mistake, right, wrong } = buildExample(example)
  assert.ok(right && wrong && right !== wrong, `the example of ${id} shows nothing`)
  const before = (await validate(invoice, example.ruleSet)).findings
  assert.deepEqual(before.filter((f) => f.severity !== "information" || f.ruleId === id).map((f) => f.ruleId), [], `the invoice of ${id} has findings without the mistake`)
  // A reader must see everything that causes the finding.
  const unchanged = new Set(invoice.split("\n"))
  const hidden = mistake.split("\n").filter((l) => !unchanged.has(l) && !wrong.includes(l.trim()))
  assert.deepEqual(hidden, [], `the example of ${id} does not show the whole mistake`)
  const findings = (await validate(mistake, example.ruleSet)).findings
  const found = findings.map((f) => f.ruleId)
  assert.ok(found.includes(id), `${id} is not reported, but: ${found.join(", ")}`)
  // With its conditions, a place on the page leads to what the example changes: to the wrong value, or to one that is missing.
  const paths = fieldIds(id, messages.get(id)!).flatMap((f) => invoiceFields[f]![mistake.includes("<rsm:CrossIndustryInvoice") ? "cii" : "ubl"] ?? [])
  let lines = example.invoice
  const leads = example.edits.map((edit) => {
    const change = edit(lines)
    const root = parse(change.added ? change.lines : lines)
    lines = change.lines
    const changed = at(root, change.at, change.at + (change.added || change.removed))
    return paths.some((path) => path.startsWith("//@") || select(root, path).some((n) => changed.some((c) => within(n, c) || within(c, n))))
  })
  assert.equal(leads.some(Boolean), !elsewhere.test(id), `${id}: the places on the page ${elsewhere.test(id) ? "lead" : "do not lead"} to the mistake`)
  // The page lists the place where the validator finds the mistake, an element in it, or one around it.
  const places = paths.map(steps)
  const locations = findings.flatMap((f) => (f.ruleId === id && f.location ? [steps(f.location)] : []))
  const listed = locations.some((l) => !l || places.some((p) => p.startsWith("//") || `${p}/`.startsWith(`${l}/`) || `${l}/`.startsWith(`${p}/`)))
  assert.ok(!places.length || !locations.length || listed, `${id} is found at ${locations.join(", ")}, but its page lists ${places.join(", ")}`)
}
console.log(`${Object.keys(examples).length} rule examples: ok`)

// The same for the schema errors: each example shows a cause, and its finding leads to its page.
assert.deepEqual(Object.keys(schemaExamples), schemaErrors.map((e) => e.id))
for (const { id, causes } of schemaErrors) {
  assert.equal(schemaExamples[id]!.length, causes.length, `${id}: examples and causes`)
  for (const example of schemaExamples[id]!) {
    const { invoice, mistake } = buildExample(example)
    assert.deepEqual((await validate(invoice, example.ruleSet)).findings.filter((f) => f.severity !== "information"), [], id)
    const [first] = (await validate(mistake, example.ruleSet)).findings
    assert.equal(first?.ruleId === "XSD" && schemaErrorKind(first.message)?.id, id, first?.message)
  }
}
console.log(`${schemaErrors.length} kinds of schema errors: ok`)

// The example of the guide on creating invoices prints what its comment says.
const docs = join(import.meta.dirname, "../content/docs")
for (const file of ["create.mdx", "create.de.mdx"]) {
  const example = /```js title="create\.mjs"\n([^`]*)```/.exec(readFileSync(join(docs, file), "utf8"))?.[1]
  assert.ok(example, `no example in ${file}`)
  const output = execFileSync(process.execPath, ["--conditions=source", "--input-type=module", "-e", example], { cwd: join(import.meta.dirname, ".."), encoding: "utf8" })
  assert.equal(output.trim(), /console\.log\(.*\/\/ (.+)/.exec(example)?.[1])
  console.log(`${file}: ok`)
}

// The two files of the guide on errors check an invoice in a process of its own.
for (const file of ["errors.mdx", "errors.de.mdx"]) {
  const text = readFileSync(join(docs, file), "utf8")
  const dir = mkdtempSync(join(import.meta.dirname, "../node_modules/.example-"))
  try {
    for (const name of ["worker", "check"]) {
      const code = new RegExp(`\`\`\`js title="${name}\\.mjs"\n([^]*?)\`\`\``).exec(text)?.[1]
      assert.ok(code, `no ${name}.mjs in ${file}`)
      // The packages are not built.
      writeFileSync(join(dir, `${name}.mjs`), code.replace("execArgv: [", 'execArgv: ["--conditions=source", '))
    }
    const { check } = (await import(join(dir, "check.mjs"))) as { check: (file: string) => Promise<{ report?: typeof broken.report; error?: string }> }
    assert.equal((await check(sample("broken.xml"))).report?.valid, false)
    assert.match((await check("not an invoice")).error ?? "", /not well-formed/)
    const code = readFileSync(join(dir, "check.mjs"), "utf8")
    writeFileSync(join(dir, "slow.mjs"), code.replace("60_000", "1"))
    const slow = (await import(join(dir, "slow.mjs"))) as { check: typeof check }
    await assert.rejects(slow.check(valid), /The check was stopped: SIGKILL/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  console.log(`${file}: ok`)
}

// The server of the Node guide answers as the guide says.
for (const file of ["node.mdx", "node.de.mdx"]) {
  const example = /```js title="server\.mjs"\n([^`]*)```/.exec(readFileSync(join(docs, file), "utf8"))?.[1]
  assert.ok(example && example.includes('server.listen(3000, "127.0.0.1")'), `no example in ${file}`)
  const code = example.replace('server.listen(3000, "127.0.0.1")', 'server.listen(0, "127.0.0.1", () => console.log(server.address().port))') // any free port
  const server = spawn(process.execPath, ["--conditions=source", "--input-type=module", "-e", code], { cwd: join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "inherit"] })
  try {
    const [port] = await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => assert.fail(`the server in ${file} stopped`))])
    const post = (body: string) => fetch(`http://127.0.0.1:${Number(port)}`, { method: "POST", body })
    const answer = await post(sample("broken.xml"))
    assert.equal(answer.status, 200)
    const report = (await answer.json()) as typeof broken.report
    assert.equal(report.valid, false)
    assert.deepEqual(report.findings.map((f) => f.ruleId), broken.report.findings.map((f) => f.ruleId))
    assert.equal((await post("not an invoice")).status, 422)
  } finally {
    server.kill()
  }
  console.log(`${file}: ok`)
}

// Every page and rule title exists in both languages, and German pages link to German ones.
assert.deepEqual(Object.keys(germanTitles).sort(), Object.keys(ruleTitles).sort(), "the rule titles differ between the languages")
const pages = readdirSync(docs).filter((file) => file.endsWith(".mdx"))
const german = pages.filter((file) => file.endsWith(".de.mdx"))
assert.deepEqual(german.map((file) => file.replace(".de.mdx", ".mdx")).sort(), pages.filter((file) => !german.includes(file)).sort(), "a page is missing in one language")
for (const file of german) assert.deepEqual(readFileSync(join(docs, file), "utf8").match(/\]\(\/(docs|rules)\b[^)]*\)/g) ?? [], [], `${file} links to English pages`)
console.log(`${german.length} German pages: ok`)

// No guide is a dead end: another one links to it, and it links to another one that exists.
const slugs = pages.filter((file) => !german.includes(file)).map((file) => file.replace(".mdx", ""))
for (const [suffix, prefix] of [[".mdx", "/docs"], [".de.mdx", "/de/docs"]] as const) {
  const linked = new Set<string>()
  for (const slug of slugs) {
    const links = [...readFileSync(join(docs, slug + suffix), "utf8").matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)]
      .map(([, url]) => url!)
      .filter((url) => url === prefix || url.startsWith(`${prefix}/`))
      .map((url) => url.slice(prefix.length + 1) || "index")
      .filter((target) => target !== slug)
    assert.ok(links.length, `${slug}${suffix} links to no other guide`)
    for (const target of links) {
      assert.ok(slugs.includes(target), `${slug}${suffix} links to ${target}, which does not exist`)
      linked.add(target)
    }
  }
  assert.deepEqual(slugs.filter((slug) => !linked.has(slug)), [], `no guide under ${prefix} links to these`)
}
console.log("links between guides: ok")
await validator.dispose()
