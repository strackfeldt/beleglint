// The hosted API: /v1/validate with the requests and answers of the server (apps/server), as a Cloudflare Worker.
// Nothing about an invoice is stored or logged.
import { createValidator, rulesFromUrl } from "beleglint"
import core from "../../../packages/core/package.json" with { type: "json" }
import { ApiError, traceOf } from "../../server/src/errors.ts"
import { messagesWith, validateWith } from "../../server/src/validate.ts"
import { MAX_BODY, PER_MINUTE, RATE_LIMIT_POLICY, RATE_LIMIT_REACHED } from "./limits.ts"

interface Env {
  readonly ASSETS: Fetcher
  readonly PER_CLIENT: RateLimit
}

const messageOf = messagesWith({
  "peppol-rules": " This API has no rules for it. A server of your own can have them: https://beleglint.com/docs/server#peppol",
  "raise-max-tags": "",
  // Only for creating a PDF, which this API does not do.
  "own-pdf": "",
  "other-fonts": "",
})

/** Kept for later requests, so that each isolate compiles the rules only once. */
let validate: ReturnType<typeof validateWith> | undefined
const validateIn = ({ ASSETS }: Env) =>
  // The host name is a placeholder: the binding serves the files in ./public.
  (validate ??= validateWith(createValidator({ rules: rulesFromUrl("https://assets.local/rules/", { fetch: (url) => ASSETS.fetch(url) }) }), messageOf))

const headers = {
  "content-type": "application/json",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  // Any website may use the API: it has no accounts, so there is nothing to gain from another one's visitors.
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "retry-after, ratelimit, ratelimit-policy",
}
const json = (status: number, value: unknown, more: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { ...headers, ...more } })

/** Whoever has an IPv6 address has at least the 2^64 that begin the same. */
const clientOf = (ip: string): string => {
  if (!ip.includes(":")) return ip
  const [start = [], end = []] = ip.split("::").map((part) => (part ? part.split(":") : []))
  // "::" stands for as many zeros as are missing from the eight groups.
  const groups = [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end]
  return groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":")
}

const tooLarge = () => new ApiError("too-large", `The request is larger than the allowed ${MAX_BODY / 1024 / 1024} MB.`)
const readBody = async (request: Request): Promise<Uint8Array> => {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw tooLarge()
  const chunks: Uint8Array[] = []
  let size = 0
  // Without a length, only reading shows how much it is.
  for await (const chunk of request.body ?? []) {
    size += chunk.length
    if (size > MAX_BODY) throw tooLarge()
    chunks.push(chunk)
  }
  if (chunks.length === 1) return chunks[0]!
  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.length
  }
  return body
}

const check = async (request: Request, query: URLSearchParams, env: Env): Promise<Response> => {
  const { success } = await env.PER_CLIENT.limit({ key: clientOf(request.headers.get("cf-connecting-ip") ?? "") })
  if (!success) {
    const message = `More than ${PER_MINUTE} requests in a minute. Try again later, or run the server yourself: https://beleglint.com/docs/server`
    return json(429, { error: { code: "rate-limited", message } }, { "retry-after": "60", ratelimit: RATE_LIMIT_REACHED })
  }
  if (/^multipart\//i.test(request.headers.get("content-type") ?? "")) throw new ApiError("unsupported-media-type", "Send the file itself as the request body, not a form.")
  if (!/^(identity)?$/i.test(request.headers.get("content-encoding") ?? "")) throw new ApiError("unsupported-media-type", "Compressed requests are not supported.")
  return json(200, await validateIn(env)(await readBody(request), query))
}

type Route = { readonly methods: ReadonlyArray<string>; readonly answer: (request: Request, query: URLSearchParams, env: Env) => Response | Promise<Response> }
const get = (answer: Route["answer"]): Route => ({ methods: ["GET", "HEAD"], answer })
const routes = new Map<string, Route>([
  ["/", get(() => json(200, { name: "beleglint", description: "Check an e-invoice: POST the XML or PDF file to /v1/validate.", openapi: "/openapi.json" }))],
  ["/health", get(() => json(200, { status: "ok", version: core.version }))],
  ["/openapi.json", get(async (_, __, { ASSETS }) => new Response((await ASSETS.fetch("https://assets.local/openapi.json")).body, { headers }))],
  ["/v1/validate", { methods: ["POST"], answer: check }],
])

const answer = async (request: Request, env: Env): Promise<Response> => {
  const { pathname, searchParams } = new URL(request.url)
  const response = await answerTo(request, pathname, searchParams, env)
  // Also on errors, so that a client knows the limit from its first request.
  if (pathname === "/v1/validate") response.headers.set("ratelimit-policy", RATE_LIMIT_POLICY)
  return response
}

const answerTo = async (request: Request, pathname: string, searchParams: URLSearchParams, env: Env): Promise<Response> => {
  try {
    const route = routes.get(pathname)
    if (!route) throw new ApiError("not-found", "There is nothing at this address. /openapi.json describes the API.")
    const allow = [...route.methods, "OPTIONS"].join(", ")
    // What a browser asks before it sends a file from another website.
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: { allow, "access-control-allow-origin": "*", "access-control-allow-methods": allow, "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } })
    if (!route.methods.includes(request.method)) {
      const { status, body } = new ApiError("method-not-allowed", `Use ${route.methods[0]}.`)
      return json(status, body, { allow })
    }
    return await route.answer(request, searchParams, env)
  } catch (e) {
    let error: ApiError
    if (e instanceof ApiError) error = e
    else if (e instanceof RangeError) error = new ApiError("limit-exceeded", "Processing the request needs too much memory.") // or stack
    else {
      console.error(traceOf(e)) // seen only while someone watches the log, and without the message, which may quote the invoice
      error = new ApiError("internal", "The server failed to process the request.")
    }
    return json(error.status, error.body)
  }
}

export default {
  fetch(request, env, context) {
    const response = answer(request, env)
    // Goes on if the client leaves: others may be waiting for the rules that this request loads.
    context.waitUntil(response)
    return response
  },
} satisfies ExportedHandler<Env>
