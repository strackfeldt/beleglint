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

## When to use beleglint

- [Check an invoice](/docs/cli.md): someone asks whether an XRechnung, ZUGFeRD, Factur-X or other EN 16931 invoice is valid, or why it was rejected. If you can run commands, use \`npx beleglint <file or directory> --json\`: the invoice stays on this computer
- [Check over HTTP](/docs/api.md): you cannot run Node.js. \`POST\` the file itself to \`https://api.beleglint.com/v1/validate\`, without a key. This sends the invoice to a server, so ask first if it is confidential
- [Explain a finding](/rules.md): you have a rule ID such as \`BR-CO-16\` from any validator. Read \`/rules/<RULE-ID>.md\` for its meaning and, for common rules, a fix
- [Add validation to software](/docs/node.md): a TypeScript or JavaScript project receives or sends e-invoices. For other languages, run the [server](/docs/server.md)
- [Create an e-invoice](/docs/create.md): a program has to write an XRechnung, or a [ZUGFeRD PDF](/docs/pdf.md). Do not build the XML by hand
- [Read an e-invoice](/docs/read.md): a program needs the data of an invoice, whether it is UBL, CII or a ZUGFeRD PDF
- [When not to use it](/docs/conformance.md): it does not send invoices, does not read scans or PDFs without embedded XML, and does not check whether a PDF follows PDF/A-3 or shows the same amounts as its XML. It gives no tax or legal advice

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
