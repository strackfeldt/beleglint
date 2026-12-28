// Checks and reads the invoices in a folder: node src/check.ts [folder]
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { createValidator, InputError, NoMatchingRuleSet } from "beleglint"
import { readInvoice } from "beleglint/read"

const folder = process.argv[2] ?? "invoices"
// One for all files: it compiles the rules for the first invoice of a kind and reuses them.
const validator = createValidator()

const files = (await readdir(folder)).filter((name) => /\.(xml|pdf)$/i.test(name)).sort()
if (files.length === 0) console.log(`No XML or PDF files in ${folder}`)

for (const name of files) {
  const file = await readFile(join(folder, name))
  try {
    const report = await validator.validate(file)
    console.log(`${name}: ${report.valid ? "valid" : report.complete ? "invalid" : "not fully checked"}`)
    for (const { severity, ruleId, message } of report.findings) console.log(`  ${severity} ${ruleId}: ${message}`)

    // Works for invalid invoices, too, so any field can be missing.
    const { invoice, totals } = await readInvoice(file)
    console.log(`  ${invoice.number} from ${invoice.seller?.name}, ${totals.due} ${invoice.currency ?? "EUR"} due ${invoice.dueDate ?? "now"}`)
  } catch (error) {
    // The file is the problem, for example a PDF without an invoice in it. Go on with the next one.
    if (!(error instanceof InputError || error instanceof NoMatchingRuleSet)) throw error
    console.log(`${name}: cannot be checked. ${error.message}`)
  }
}
