// The description of the hosted API: that of the server (apps/server), reduced to /v1/validate and with the limits of
// this API. The website publishes it, too (apps/docs/scripts/generate-openapi.ts).
import core from "../../../packages/core/package.json" with { type: "json" }
import { readConfig } from "../../server/src/config.ts"
import { describe } from "../../server/src/openapi.ts"
import { MAX_BODY, PER_MINUTE, RATE_LIMIT_POLICY, RATE_LIMIT_REACHED } from "../src/limits.ts"

const { openapi, info, paths, components } = describe({ ...readConfig({}), maxBody: MAX_BODY })
const { post } = paths["/v1/validate"]
const { "200": ok, ...failed } = post.responses as Record<string, { description: string; content: Record<string, { schema: unknown; examples: Record<string, unknown> }> }>
/** The errors of the server with this status, only with these codes. */
const errors = (status: string, ...codes: string[]) => {
  const { schema, examples } = failed[status]!.content["application/json"]!
  for (const code of codes) if (!examples[code]) throw new Error(`The server has no error ${code} with status ${status}.`)
  return { [status]: { description: codes.map((code) => `\`${code}\``).join(", "), content: { "application/json": { schema, examples: Object.fromEntries(codes.map((code) => [code, examples[code]])) } } } }
}
const anError = { schema: { $ref: "#/components/schemas/Error" } }

const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message"],
      properties: {
        code: { type: "string", description: "Use this in programs. Treat a code you do not know like its status: new ones may be added." },
        message: { type: "string", description: "For people. May quote the request, and may change." },
        specificationId: { type: "string", description: "With `no-matching-rules`, if known." },
        profile: { type: "string", description: "With `no-matching-rules`, if known." },
      },
    },
  },
}
const policy = { "RateLimit-Policy": { $ref: "#/components/headers/RateLimit-Policy" } }
/** With the headers that every answer of the Worker to /v1/validate has. */
const limited = <T extends object>(responses: Record<string, T>) => Object.fromEntries(Object.entries(responses).map(([status, response]) => [status, { headers: policy, ...response }]))

const all: Record<string, Record<string, unknown>> = {
  schemas: { ...components.schemas, Error: errorSchema },
  headers: {
    "RateLimit-Policy": { description: "The limit: `q` requests in `w` seconds for each client.", schema: { type: "string" }, example: RATE_LIMIT_POLICY },
  },
  examples: {
    ...components.examples,
    ...Object.fromEntries(
      Object.entries({
        "bad-request": "date must be a date like 2026-12-31.",
        "too-large": `The request is larger than the allowed ${MAX_BODY / 1024 / 1024} MB.`,
        "limit-exceeded": "Processing the request needs too much memory.",
      }).map(([code, message]) => [code, { summary: message, value: { error: { code, message } } }]),
    ),
    health: { summary: "Ready", value: { status: "ok", version: core.version } },
  },
}
const descriptionSchema = {
  type: "object",
  required: ["openapi", "info", "paths"],
  properties: {
    openapi: { type: "string", description: "Version of OpenAPI." },
    info: { type: "object", required: ["title", "version"], properties: { title: { type: "string" }, version: { type: "string", description: "Version of beleglint." } } },
    paths: { type: "object", description: "What the API can do, by address." },
  },
}

/** With the address of the API, which can be relative to that of the description. */
export const describeApi = (url: string) => {
  const described = {
    openapi,
    info: {
      ...info,
      version: core.version,
      description: [
        "Check e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules. Free and without an account. Files are processed in memory and neither stored nor logged: https://beleglint.com/privacy. New properties may be added to answers; ignore those you do not know.",
        `At most ${PER_MINUTE} requests a minute for each client, and ${MAX_BODY / 1024 / 1024} MB for each file. For more, or if invoices must not leave your systems, run the same API yourself: https://beleglint.com/docs/server`,
        "A change that would break a program gets a new address, `/v2/…`. Before an old address is switched off, its answers have the headers `Deprecation` and `Sunset`: https://beleglint.com/docs/api#versions",
      ].join("\n\n"),
    },
    servers: [{ url }],
    security: [], // no account and no key
    paths: {
      "/v1/validate": {
        post: {
          ...post,
          description: "An invalid invoice is a normal answer with status 200 and `valid: false`. There are no rules for Peppol BIS Billing 3: the answer is then `no-matching-rules`.",
          responses: {
            ...limited({
              "200": ok!,
              ...errors("400", "bad-request", "unknown-rule-set"),
              ...errors("413", "too-large"),
              ...errors("415", "unsupported-media-type"),
              ...errors("422", "not-an-invoice", "no-matching-rules", "limit-exceeded"),
              ...errors("500", "internal"),
            }),
            "429": {
              description: "`rate-limited`: try again after `Retry-After` seconds",
              headers: {
                ...policy,
                RateLimit: { description: "No requests are left (`a=0`) for the next `w` seconds.", schema: { type: "string" }, example: RATE_LIMIT_REACHED },
                "Retry-After": { description: "Seconds", schema: { type: "integer" } },
              },
              content: { "application/json": anError },
            },
            "503": { description: "Checking the file took too much time or memory. This answer comes from Cloudflare and is not JSON." },
          },
        },
      },
      "/health": { get: { ...paths["/health"].get, description: "Checks no invoice and does not count towards the limit.", responses: { "200": paths["/health"].get.responses["200"] } } },
      "/openapi.json": {
        get: {
          ...paths["/openapi.json"].get,
          description: "Every address, parameter and answer of this API, for tools that create a client from it.",
          responses: { "200": { description: "OpenAPI 3.1", content: { "application/json": { schema: descriptionSchema } } } },
        },
      },
    },
  }

  /** Only what is referred to. */
  const used: Record<string, Record<string, unknown>> = {}
  const collect = (value: unknown) => {
    for (const [, kind, name] of JSON.stringify(value).matchAll(/"#\/components\/(\w+)\/([\w-]+)"/g) as Iterable<[string, string, string]>) {
      if (used[kind]?.[name]) continue
      ;(used[kind] ??= {})[name] = all[kind]![name]
      collect(all[kind]![name])
    }
  }
  collect(described)
  return { ...described, components: used }
}
