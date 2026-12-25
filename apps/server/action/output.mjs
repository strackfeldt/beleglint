// What the GitHub Action shows: annotations and the job summary. File names and invoices are
// untrusted, so everything taken from them is escaped.

/** @typedef {{ severity: "error" | "warning" | "information", title: string, message: string, line?: number, rule?: boolean }} Shown */

const kinds = { error: "error", warning: "warning", information: "notice" }

const escapeData = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")
const escapeProperty = (text) => escapeData(String(text)).replaceAll(":", "%3A").replaceAll(",", "%2C")

/** A workflow command, which GitHub turns into an annotation. */
export const command = (severity, properties, message) => {
  const list = Object.entries(properties).flatMap(([name, value]) => (value === undefined ? [] : [`${name}=${escapeProperty(value)}`]))
  return `::${kinds[severity]}${list.length ? ` ${list.join(",")}` : ""}::${escapeData(message)}`
}

/** Most messages start with their rule ID, which is the title already. */
const withoutId = (message) => message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

/**
 * Everything to show about a file of the `--json` output, errors first: GitHub shows ten of each kind.
 * @returns {Shown[]}
 */
export const findingsOf = (result, lineOf) => {
  if (result.status === "error") return [{ severity: "error", title: "Could not be checked", message: result.error.message }]
  const { findings, steps, problems } = result.report
  const order = Object.keys(kinds)
  return [
    ...findings.map((f) => ({
      severity: f.severity,
      title: f.ruleId,
      message: withoutId(f.message),
      line: f.line ?? (f.location && lineOf(f.location)),
      rule: steps.some((s) => s.name === f.step && s.kind === "schematron"),
    })),
    ...steps.filter((s) => s.status === "skipped").map((s) => ({ severity: "error", title: "Not fully checked", message: `${s.name} did not run${s.reason ? `: ${s.reason}` : ""}` })),
    ...problems.map((p) => ({ severity: "error", title: "Not fully checked", message: `Could not evaluate ${p.ruleId ?? p.expr}: ${p.error}` })),
  ].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity))
}

const localName = (name) => name.slice(name.indexOf(":") + 1)

/**
 * Finds the line of an element from an XPath such as /ubl:Invoice[1]/cac:TaxTotal[1]/@currencyID.
 * Keeps no paths: those of many deep elements would take gigabytes.
 */
export const lineFinder = (xml) => {
  /** @typedef {{ line: number, children?: Map<string, Element[]> }} Element */
  /** @type {Element} */
  const document = { line: 0 }
  const stack = [document]
  let line = 1
  let counted = 0
  // Comments, CDATA and processing instructions first: they may contain what looks like a tag.
  for (const match of xml.matchAll(/<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>|<(\/?)([^\s<>\/!?]+)(?:"[^"]*"|'[^']*'|[^"'>])*?(\/?)>/gs)) {
    const [, closing, name, empty] = match
    if (!name) continue
    if (closing) {
      if (stack.length > 1) stack.pop()
      continue
    }
    for (let i = xml.indexOf("\n", counted); i >= 0 && i < match.index; i = xml.indexOf("\n", counted)) {
      line++
      counted = i + 1
    }
    const parent = stack.at(-1)
    const local = localName(name)
    const element = { line }
    parent.children ??= new Map()
    const same = parent.children.get(local)
    if (same) same.push(element)
    else parent.children.set(local, [element])
    if (!empty) stack.push(element)
  }
  return (location) => {
    const steps = location.replace(/Q\{[^}]*\}/g, "").split("/").slice(1).filter((step) => !step.startsWith("@"))
    let element = document
    for (const step of steps) {
      const [, name, position = "1"] = /^(.*?)(?:\[(\d+)\])?$/s.exec(localName(step))
      element = element?.children?.get(name)?.[position - 1]
    }
    return steps.length ? element?.line : undefined
  }
}

const labels = { valid: "✅ valid", invalid: "❌ invalid", incomplete: "⚠️ not fully checked", error: "❌ could not be checked" }

/** Text in a table cell, without Markdown, HTML or links of its own. */
const cell = (text) => text.replace(/\s+/g, " ").replace(/[&<>|\\`*_{}[\]()#+!~@:]/g, (c) => `&#${c.charCodeAt(0)};`)

const MAX_ROWS = 100
/** In bytes. GitHub drops a summary of more than 1 MiB; the rest is room for the lines that say what is missing. */
const MAX_SIZE = 1_000_000

/** @param {ReadonlyArray<{ file: string, status: keyof typeof labels, findings: Shown[], omitted?: number }>} files `omitted`: findings that the report leaves out */
export const summaryOf = (files) => {
  let text = ""
  let size = 0
  const add = (part) => {
    text += part
    size += Buffer.byteLength(part)
  }
  const fits = (part) => size + Buffer.byteLength(part) <= MAX_SIZE

  add(`## Invoices\n\n${files.filter((f) => f.status === "valid").length} of ${files.length} valid\n\n`)
  let left = 0
  // Whatever needs attention comes first and is never cut off by a long list of valid files.
  for (const { file, status, findings, omitted = 0 } of files.toSorted((a, b) => Number(a.status === "valid") - Number(b.status === "valid"))) {
    const heading = `**${cell(file)}**: ${labels[status]}\n\n`
    if (!fits(heading)) {
      left++
      continue
    }
    add(heading)
    if (!findings.length) continue
    add("| Severity | Rule | Line | Message |\n| --- | --- | --- | --- |\n")
    let shown = 0
    for (const { severity, title, message, line, rule } of findings.slice(0, MAX_ROWS)) {
      const name = rule && /^[\w.-]+$/.test(title) ? `[${title}](https://beleglint.vercel.app/rules/${title})` : cell(title)
      const row = `| ${severity} | ${name} | ${line ?? ""} | ${cell(message.slice(0, 1000))} |\n`
      if (!fits(row)) break
      add(row)
      shown++
    }
    const more = findings.length - shown + omitted
    add(more ? `\n${more} more\n\n` : "\n")
  }
  return left ? `${text}${left} more files are not shown.\n` : text
}
