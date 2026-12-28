// Writes what the Worker serves or loads to ./public: the rules, and the description of the API. The latter is that
// of the server (apps/server), reduced to /v1/validate and with the limits of this API.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import core from "../../../packages/core/package.json" with { type: "json" }
import { readConfig } from "../../server/src/config.ts"
import { describe } from "../../server/src/openapi.ts"
import { MAX_BODY, PER_MINUTE } from "../src/limits.ts"

const target = join(import.meta.dirname, "../public")
rmSync(target, { recursive: true, force: true })
mkdirSync(target)
const rules = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
cpSync(join(rules, "manifest.json"), join(target, "rules/manifest.json"))
cpSync(join(rules, "data"), join(target, "rules/data"), { recursive: true })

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

const described = {
  openapi,
  info: {
    ...info,
    version: core.version,
    description: [
      "Check e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules. Free and without an account. Files are processed in memory and neither stored nor logged: https://beleglint.com/privacy. New properties may be added to answers; ignore those you do not know.",
      `At most ${PER_MINUTE} requests a minute for each client, and ${MAX_BODY / 1024 / 1024} MB for each file. For more, or if invoices must not leave your systems, run the same API yourself: https://beleglint.com/docs/server`,
    ].join("\n\n"),
  },
  servers: [{ url: "." }],
  paths: {
    "/v1/validate": {
      post: {
        ...post,
        description: "An invalid invoice is a normal answer with status 200 and `valid: false`. There are no rules for Peppol BIS Billing 3: the answer is then `no-matching-rules`.",
        responses: {
          "200": ok,
          ...errors("400", "bad-request", "unknown-rule-set"),
          ...errors("413", "too-large"),
          ...errors("415", "unsupported-media-type"),
          ...errors("422", "not-an-invoice", "no-matching-rules", "limit-exceeded"),
          "429": {
            description: "`rate-limited`: try again after `Retry-After` seconds",
            headers: { "Retry-After": { description: "Seconds", schema: { type: "integer" } } },
            content: { "application/json": anError },
          },
          ...errors("500", "internal"),
          "503": { description: "Checking the file took too much time or memory. This answer comes from Cloudflare and is not JSON." },
        },
      },
    },
    "/health": { get: { ...paths["/health"].get, responses: { "200": paths["/health"].get.responses["200"] } } },
    "/openapi.json": { get: { ...paths["/openapi.json"].get, responses: { "200": { description: "OpenAPI 3.1", content: { "application/json": { schema: { type: "object" } } } } } } },
  },
}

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
const all: Record<string, Record<string, unknown>> = {
  schemas: { ...components.schemas, Error: errorSchema },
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
writeFileSync(join(target, "openapi.json"), JSON.stringify({ ...described, components: used }))
