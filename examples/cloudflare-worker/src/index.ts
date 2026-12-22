import { createValidator, InputError, NoMatchingRuleSet, rulesFromUrl, type BeleglintValidator } from "beleglint"

interface Env {
  readonly ASSETS: Fetcher
}

// Reused across requests, so rule sets are compiled only once per isolate.
let validator: BeleglintValidator | undefined

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("POST an XML invoice or a ZUGFeRD PDF\n", { status: 405 })

    validator ??= createValidator({
      // The host name is a placeholder: the binding serves the files in ./public.
      rules: rulesFromUrl("https://assets.local/rules/", { fetch: (url) => env.ASSETS.fetch(url) }),
    })

    try {
      return Response.json(await validator.validate(await request.arrayBuffer()))
    } catch (error) {
      if (error instanceof InputError || error instanceof NoMatchingRuleSet) return Response.json({ error: error._tag, message: error.message }, { status: 422 })
      throw error
    }
  },
} satisfies ExportedHandler<Env>
