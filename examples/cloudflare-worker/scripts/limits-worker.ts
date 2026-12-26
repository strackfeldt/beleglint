// Only for test.mjs: makes a document that is over the limit of that name, and validates it.
import * as beleglint from "beleglint"
// @ts-expect-error It is plain JavaScript, as the check of the package runs it, too.
import { outcome } from "../../../packages/core/scripts/limits.mjs"

export default {
  async fetch(request, env) {
    const rules = beleglint.rulesFromUrl("https://assets.local/rules/", { fetch: (url) => env.ASSETS.fetch(url) })
    return new Response(await outcome(beleglint, { rules }, new URL(request.url).searchParams.get("name"), await request.text()))
  },
} satisfies ExportedHandler<{ readonly ASSETS: Fetcher }>
