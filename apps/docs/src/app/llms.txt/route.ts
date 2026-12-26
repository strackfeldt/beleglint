import { docsLlms } from "@/lib/source"
import { businessRules } from "@/lib/rules"
import { description } from "@/lib/shared"

export const revalidate = false

export async function GET() {
  // In English only, like llms-full.txt; the German pages have Markdown versions, too.
  // Sidebar separators become headings; the link to the rule reference is described below instead.
  const docs = (await (await docsLlms.serve("/llms.txt", "en"))!.text())
    .replace(/^# .*\n+/, "")
    .replace(/^- \*\*(.+)\*\*$/gm, "## $1\n")
    .replace(/^- \[Rule reference\].*\n?/m, "")
    .trim()
  const text = `# beleglint

> ${description.en} Install with \`npm install beleglint\`; call \`await validate(xmlOrPdfBytes)\`, \`createInvoice\` from \`beleglint/create\`, or \`embedInvoice\` and \`createInvoicePdf\` from \`beleglint/pdf\`. It also checks Peppol BIS Billing 3 in UBL, with the rules of OpenPeppol, which you download once with \`npx beleglint --peppol peppol-rules --download\`. Then check with \`npx beleglint --peppol peppol-rules invoice.xml\`, or pass the rules to \`createValidator({ customRuleSets })\`; \`validate\` alone does not use them. \`createInvoice\` with \`profile: "peppol"\` needs such a validator, too.

## Guides

${docs}

## Rule reference

- [All business rules](/rules.md): the ${businessRules.length} EN 16931, XRechnung and ZUGFeRD rules, with one line on each
- One rule: \`/rules/<RULE-ID>.md\`, e.g. [BR-CO-16](/rules/BR-CO-16.md). Use the \`ruleId\` of a finding.
`
  return new Response(text, { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
}
