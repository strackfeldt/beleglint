// The page about the API: German for every text of its description, and code samples that work.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { once } from "node:events"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { createValidator } from "beleglint"
import { germanApiTexts } from "../src/lib/api-reference.de.ts"
import { apiDocument, apiPath, codeSamples } from "../src/lib/api-reference.ts"

const english = JSON.stringify(apiDocument("en"))
apiDocument("de") // throws if a text is missing
const unused = Object.keys(germanApiTexts).filter((text) => !english.includes(JSON.stringify(text)))
assert.deepEqual(unused, [], "no longer in openapi.json")
console.log("German for the API reference: ok")

// Stands in for the API, with the validator that it uses.
const validator = createValidator()
const server = createServer(async (request, response) => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const isRight = request.method === "POST" && request.url === apiPath
  response.writeHead(isRight ? 200 : 404, { "content-type": "application/json" })
  response.end(JSON.stringify(isRight ? await validator.validate(Buffer.concat(chunks)) : { error: { code: "not-found", message: "" } }))
}).listen(0, "127.0.0.1")
await once(server, "listening")
const folder = mkdtempSync(join(tmpdir(), "beleglint-samples-"))
try {
  copyFileSync(join(import.meta.dirname, "../public/samples/broken.xml"), join(folder, "invoice.xml"))
  const run = { curl: ["bash", "-c"], js: [process.execPath, "--input-type=module", "-e"], python: ["python3", "-c"] } as Record<string, [string, ...string[]]>
  for (const { id, source } of codeSamples) {
    const code = source.replace("https://api.beleglint.com", `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    assert.notEqual(code, source)
    const [program, ...options] = run[id]!
    const { stdout } = await promisify(execFile)(program, [...options, code], { cwd: folder })
    assert.match(stdout, /BR-CO-16/, id)
    console.log(`API sample ${id}: ok`)
  }
} finally {
  rmSync(folder, { recursive: true })
  server.close()
  await validator.dispose()
}
