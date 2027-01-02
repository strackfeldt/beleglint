// What agents get from the website: Markdown if they ask for it, also for errors, and the description of the API.
// Part of test:browser. To check a website that is online: node scripts/check-agents.mjs https://beleglint.com
import assert from "node:assert/strict"

const markdown = "text/markdown"
const html = "text/html"
const browser = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"

export async function checkAgents(url) {
  const get = async (path, accept) => {
    const response = await fetch(url + path, { headers: accept ? { accept } : {} })
    return { status: response.status, type: response.headers.get("content-type") ?? "", vary: (response.headers.get("vary") ?? "").toLowerCase().split(/\s*,\s*/), text: await response.text() }
  }
  const isMarkdown = ({ type, vary, text }, path) => {
    assert.match(type, /^text\/markdown\b/, path)
    assert.ok(vary.includes("accept"), `${path}: Vary is ${vary}`)
    assert.match(text, /^# \S/, path)
  }

  for (const path of ["/", "/de", "/docs", "/docs/api", "/de/docs/mcp", "/rules", "/de/rules", "/rules/syntax", "/de/rules/syntax", "/rules/syntax/ubl-cr", "/de/rules/syntax/ubl-cr", "/rules/BR-CO-16", "/rules/UBL-CR-001"]) {
    for (const accept of [markdown, `${markdown}, ${html};q=0.9, */*;q=0.1`]) {
      const answer = await get(path, accept)
      assert.equal(answer.status, 200, path)
      isMarkdown(answer, path)
    }
    for (const accept of [html, browser, "*/*", `${html}, ${markdown};q=0.5`]) {
      const { status, type, text } = await get(path, accept)
      assert.equal(status, 200, path)
      assert.match(type, /^text\/html\b/, `${path} for ${accept}`)
      assert.match(text, /^<!DOCTYPE html>/i, path)
    }
  }
  const [home, german] = [await get("/", markdown), await get("/de", markdown)]
  assert.match(home.text, /^# beleglint: Check, read and create e-invoices\n/)
  assert.match(german.text, /^# beleglint: E-Rechnungen prüfen, lesen und erstellen\n/)
  // Every page that the Markdown of the home pages leads to exists.
  const links = new Set([home, german].flatMap(({ text }) => [...text.matchAll(/\]\((\/[^)#]*)/g)].map(([, path]) => path)))
  assert.ok(links.size > 30)
  for (const path of links) assert.equal((await get(path)).status, 200, path)

  for (const path of ["/does-not-exist", "/de/does/not/exist", "/docs/does-not-exist", "/de/docs/does-not-exist", "/docs/does-not-exist.md", "/rules/DOES-NOT-EXIST", "/rules/DOES-NOT-EXIST.md", "/rules/syntax/does-not-exist", "/rules/syntax/does-not-exist.md"]) {
    const answer = await get(path, markdown)
    assert.equal(answer.status, 404, path)
    isMarkdown(answer, path)
    assert.ok(answer.text.includes("](/llms.txt)"), path)
  }
  // An address that ends in .md needs no header.
  for (const path of ["/does-not-exist.md", "/docs/does-not-exist.md", "/de/docs/does-not-exist.md", "/de/rules/DOES-NOT-EXIST.md", "/de/rules/syntax/does-not-exist.md"]) {
    const answer = await get(path)
    assert.equal(answer.status, 404, path)
    isMarkdown(answer, path)
  }
  for (const path of ["/does-not-exist", "/docs/does-not-exist", "/rules/DOES-NOT-EXIST"]) {
    const { status, type } = await get(path, browser)
    assert.equal(status, 404, path)
    assert.match(type, /^text\/html\b/, path)
  }

  const described = await get("/openapi.json")
  assert.equal(described.status, 200)
  assert.match(described.type, /^application\/json\b/)
  const openapi = JSON.parse(described.text)
  assert.match(openapi.openapi, /^3\.1\./)
  assert.deepEqual(openapi.servers, [{ url: "https://api.beleglint.com" }]) // not the website
  assert.ok(openapi.paths["/v1/validate"].post)
  for (const [, kind, name] of described.text.matchAll(/"#\/components\/(\w+)\/([\w-]+)"/g)) assert.ok(openapi.components[kind]?.[name], `${kind}/${name}`)
  assert.ok((await get("/llms.txt")).text.includes("](/openapi.json)"))

  for (const path of ["/", "/de"]) {
    const { text } = await get(path, html)
    const data = JSON.parse(text.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])
    assert.deepEqual([data["@type"], data.name], ["SoftwareApplication", "beleglint"])
    const visible = text.replace(/<script\b.*?<\/script>/gs, "").replaceAll("\u2060", "")
    for (const keyword of data.keywords) assert.ok(visible.includes(keyword), `${path} does not mention ${keyword}`)
  }
  for (const [path, title] of [["/docs/api", "beleglint API"], ["/docs/cli", "beleglint CLI"], ["/docs/mcp", "beleglint MCP server"], ["/de/docs/api", "beleglint-API"]]) {
    const { text } = await get(path, html)
    assert.ok(text.includes(`<title>${title}</title>`), path)
    assert.match(text, new RegExp(`<h1[^>]*>${title}</h1>`), path)
  }
  console.log("ok agents: Markdown for pages and errors, the description of the API, and what beleglint is")
}

if (import.meta.main) await checkAgents(process.argv[2].replace(/\/$/, ""))
