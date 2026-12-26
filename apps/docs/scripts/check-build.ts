// Runs after `next build`: every page must link to the legal notice and the privacy policy, also the pages for
// errors, and a test build must be recognisable as one.
import assert from "node:assert/strict"
import { globSync, readFileSync } from "node:fs"
import { join } from "node:path"

const server = join(import.meta.dirname, "../.next/server")
// Next.js builds app/_global-error.html only to copy it to pages/500.html, unless there is a page of our own.
const pages = globSync(["app/**/*.html", "pages/**/*.html"], { cwd: server }).filter((page) => page !== "app/_global-error.html")
const isTestBuild = process.env.OPERATOR_TEST_VALUES === "1"
const paths = { en: ["/legal-notice", "/privacy"], de: ["/de/legal-notice", "/de/privacy"] }

for (const page of pages) {
  // Not the data for the page's code, which mentions the links, too.
  const html = readFileSync(join(server, page), "utf8").replace(/<script\b.*?<\/script>/gs, "")
  const isError = /(^|\/)(_not-found|404|500)\.html$/.test(page)
  const wanted = isError ? [...paths.en, ...paths.de] : /<html[^>]* lang="de"/.test(html) ? paths.de : paths.en
  for (const path of wanted) assert.ok(html.includes(`href="${path}"`), `${page} does not link to ${path}`)
  if (page === "pages/500.html") continue // shows nothing about the operator
  assert.equal(html.includes("data-test-build"), isTestBuild, `${page}: the note about a test build`)
  if (isTestBuild) assert.match(html, /<meta name="robots" content="noindex/, page)
  else assert.doesNotMatch(html, /TEST BUILD|TODO: /, page)
}
for (const page of ["app/index.html", "app/de.html", "app/_not-found.html", "pages/404.html", "pages/500.html", "app/legal-notice.html", "app/de/privacy.html"]) assert.ok(pages.includes(page), `${page} was not built`)

const { headers } = JSON.parse(readFileSync(join(server, "../routes-manifest.json"), "utf8")) as { headers: ReadonlyArray<{ headers: ReadonlyArray<{ key: string }> }> }
const isSent = (name: string) => headers.some((h) => h.headers.some(({ key }) => key === name))
assert.ok(isSent("Referrer-Policy"))
assert.equal(isSent("X-Robots-Tag"), isTestBuild, "the header that keeps search engines out")
console.log(`${pages.length} pages link to the legal notice and the privacy policy${isTestBuild ? ", marked as a test build" : ""}`)
