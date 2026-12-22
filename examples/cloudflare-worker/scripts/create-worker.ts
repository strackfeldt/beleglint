// Only for test.mjs: creates the posted invoice in both syntaxes.
import { createValidator, rulesFromUrl } from "beleglint"
import { createInvoice, type InvoiceInput } from "beleglint/create"

export default {
  async fetch(request, env) {
    const input = await request.json<InvoiceInput>()
    const validator = createValidator({ rules: rulesFromUrl("https://assets.local/rules/", { fetch: (url) => env.ASSETS.fetch(url) }) })
    const [ubl, cii] = [await createInvoice(input, { syntax: "ubl", validator }), await createInvoice(input, { syntax: "cii", validator })]
    return Response.json({ due: ubl.totals.due, valid: [ubl.report?.valid, cii.report?.valid] })
  },
} satisfies ExportedHandler<{ readonly ASSETS: Fetcher }>
