// What the page /docs/api-reference shows: public/openapi.json, in the language of the page and with short code samples.
import type { Document } from "fumadocs-openapi"
import openapi from "../../public/openapi.json" with { type: "json" }
import { germanApiTexts } from "./api-reference.de.ts"
import type { Locale } from "./i18n"

export const apiPath = "/v1/validate"
const url = `${openapi.servers[0]!.url}${apiPath}`

/** Each reads the file from the disk. Samples made from the description would contain a whole invoice. */
export const codeSamples = [
  { id: "curl", lang: "bash", label: "cURL", source: `curl --data-binary @invoice.xml \\
  ${url}` },
  {
    id: "js",
    lang: "js",
    label: "JavaScript",
    source: `import { readFile } from "node:fs/promises"

const response = await fetch("${url}", {
  method: "POST",
  body: await readFile("invoice.xml"),
})
const answer = await response.json()

if (response.ok) console.log(answer.valid, answer.findings)
else console.error(answer.error.code, answer.error.message)`,
  },
  {
    id: "python",
    lang: "python",
    label: "Python",
    source: `import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen

with open("invoice.xml", "rb") as file:
    request = Request("${url}", data=file.read())
try:
    with urlopen(request) as response:
        report = json.load(response)
    print(report["valid"], report["findings"])
except HTTPError as error:
    print(error.code, error.read().decode())`,
  },
]

/** Texts of nothing but \`codes\` are the same in every language. */
const isCode = (text: string) => /^`[^`]+`(, `[^`]+`)*$/.test(text)

/** Calls `translate` for each text that the page shows. Examples are what the API answers, which is in English. */
const translated = (value: unknown, translate: (text: string) => string): unknown => {
  if (Array.isArray(value)) return value.map((item) => translated(item, translate))
  if (typeof value !== "object" || value === null) return value
  // An example of an error has the message as its name.
  if ("value" in value && JSON.stringify(value.value).startsWith('{"error"')) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (key === "value") return [key, item]
      const isText = (key === "summary" || key === "description") && typeof item === "string" && !isCode(item)
      return [key, isText ? translate(item) : translated(item, translate)]
    }),
  )
}

const { post } = openapi.paths[apiPath]
const { examples, ...components } = openapi.components
const { cii: _request, health: _health, ...answers } = examples
const shown = {
  ...openapi,
  info: { title: openapi.info.title, version: openapi.info.version },
  components: { ...components, examples: answers },
  paths: {
    [apiPath]: {
      post: {
        ...post,
        // The description leaves the schema of a file empty, as OpenAPI 3.1 wants it. The page would call that "unknown".
        requestBody: { ...post.requestBody, content: Object.fromEntries(Object.keys(post.requestBody.content).map((type) => [type, { schema: { type: "string", format: "binary" } }])) },
        "x-codeSamples": codeSamples,
      },
    },
  },
}

export const apiDocument = (locale: Locale): Document =>
  translated(shown, (text) => {
    if (locale === "en") return text
    const german = germanApiTexts[text]
    if (german === undefined) throw new Error(`src/lib/api-reference.de.ts has no German for: ${text}`)
    return german
  }) as Document
