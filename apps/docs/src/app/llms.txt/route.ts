import { docsLlms } from "@/lib/source"
import { businessRules } from "@/lib/rules"
import { description } from "@/lib/shared"
import { syntaxRules } from "@/lib/syntax-rules"

export const revalidate = false

export async function GET() {
  // In English only, like llms-full.txt; the German pages have Markdown versions, too.
  // Sidebar separators become headings.
  const docs = (await (await docsLlms.serve("/llms.txt", "en"))!.text())
    .replace(/^# .*\n+/, "")
    .replace(/^- \*\*(.+)\*\*$/gm, "## $1\n")
    .trim()
  const text = `# beleglint

> ${description.en} Install with \`npm install beleglint\`; call \`await validate(xmlOrPdfBytes)\`, \`createInvoice\` from \`beleglint/create\`, or \`embedInvoice\` and \`createInvoicePdf\` from \`beleglint/pdf\`. It also checks Peppol BIS Billing 3 in UBL, with the rules of OpenPeppol, which you download once with \`npx beleglint --peppol peppol-rules --download\`. Then check with \`npx beleglint --peppol peppol-rules invoice.xml\`, or pass the rules to \`createValidator({ customRuleSets })\`; \`validate\` alone does not use them. \`createInvoice\` with \`profile: "peppol"\` needs such a validator, too.

${docs}

## OpenAPI

- [openapi.json](/openapi.json): OpenAPI 3.1 description of the API at https://api.beleglint.com, free and without a key. [Guide](/docs/api.md)

## Rule reference

- [All business rules](/rules.md): the ${businessRules.length} rules of EN 16931, XRechnung, ZUGFeRD and Peppol, with one line on each
- [Syntax rules](/rules/syntax.md): the ${syntaxRules.length.toLocaleString("en")} syntax rules of UBL, CII, ZUGFeRD and Peppol, grouped into subindexes
- One rule: \`/rules/<RULE-ID>.md\`, e.g. [BR-CO-16](/rules/BR-CO-16.md). Use the \`ruleId\` of a finding. For \`XSD\`, [this list](/rules/XSD.md) leads to the page for the message.
`
  return new Response(text, { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
}
