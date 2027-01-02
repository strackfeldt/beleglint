// Runs after `next build`: every page must link to the legal notice and the privacy policy, also the pages for
// errors, and a test build must be recognisable as one. Search engines and link previews must find what they need. "Open in GitHub" must lead to a file that exists.
import assert from "node:assert/strict"
import { existsSync, globSync, readFileSync } from "node:fs"
import { join } from "node:path"

const build = join(import.meta.dirname, "../.next")
// On Vercel, its adapter for Next.js moves the pages from "server" to "output" at the end of `next build`.
const isMoved = !existsSync(join(build, "server/app/index.html"))
const folder = join(build, isMoved ? "output" : "server")
// Next.js builds app/_global-error.html only to copy it to pages/500.html, unless there is a page of our own.
const pages = globSync(isMoved ? ["functions/**/*.html", "static/**/*.html"] : ["app/**/*.html", "pages/**/*.html"], { cwd: folder }).filter((page) => !/(^|\/)_global-error\./.test(page))
const isTestBuild = process.env.OPERATOR_TEST_VALUES === "1"
const paths = { en: ["/legal-notice", "/privacy"], de: ["/de/legal-notice", "/de/privacy"] }

const sources = new Set<string>()
const titles = new Map<string, string>()
/** For https://ogp.me and https://developers.google.com/search/docs/appearance/structured-data/breadcrumb */
const checkSearch = (page: string, html: string) => {
  const [, title] = /<title>(.*?)<\/title>/s.exec(html)!
  assert.ok(!titles.has(title!), `${page} and ${titles.get(title!)} have the same title: ${title}`)
  titles.set(title!, page)
  const [, canonical] = /<link rel="canonical" href="([^"]*)"/.exec(html)!
  const og = Object.fromEntries([...html.matchAll(/<meta property="og:([\w:]+)" content="([^"]*)"/g)].map(([, name, content]) => [name, content]))
  assert.equal(og.url, canonical, page)
  assert.equal(og.locale, /<html[^>]* lang="de"/.test(html) ? "de_DE" : "en_US", page)
  for (const name of ["title", "description", "type", "site_name", "image", "image:alt"]) assert.ok(og[name], `${page} has no og:${name}`)

  const data = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(([, json]) => JSON.parse(json!))
  const { pathname } = new URL(canonical!)
  if (/^(\/de)?\/(docs|rules)(\/|$)/.test(pathname)) {
    const crumbs = data.find((item) => item["@type"] === "BreadcrumbList").itemListElement as ReadonlyArray<{ position: number; name: string; item: string }>
    assert.ok(crumbs.length >= 2 && crumbs.every(({ position, name }, i) => position === i + 1 && name), page)
    assert.equal(crumbs.at(-1)!.item, canonical, page)
  }
  if (/^\/(de)?$/.test(pathname)) assert.equal(data.find((item) => item["@type"] === "WebSite").url, new URL("/", canonical).href, page)
}
for (const page of pages) {
  // The menu with the link is closed, so the link is only in the data for the page's code.
  for (const [, file] of readFileSync(join(folder, page), "utf8").matchAll(/\/blob\/[^/"\\]+\/(apps\/docs\/content\/docs\/[^"\\]+)/g)) sources.add(decodeURI(file!))
  // Not the data for the page's code, which mentions the links, too.
  const withScripts = readFileSync(join(folder, page), "utf8")
  const html = withScripts.replace(/<script\b.*?<\/script>/gs, "")
  const isError = /(^|\/)(_not-found|404|500)\.(prerender-fallback\.)?html$/.test(page)
  if (!isError) checkSearch(page, withScripts)
  const wanted = isError ? [...paths.en, ...paths.de] : /<html[^>]* lang="de"/.test(html) ? paths.de : paths.en
  for (const path of wanted) assert.ok(html.includes(`href="${path}"`), `${page} does not link to ${path}`)
  if (/(^|\/)500\.html$/.test(page)) continue // shows nothing about the operator
  assert.equal(html.includes("data-test-build"), isTestBuild, `${page}: the note about a test build`)
  if (isTestBuild) assert.match(html, /<meta name="robots" content="noindex/, page)
  else assert.doesNotMatch(html, /TEST BUILD|TODO: /, page)
}
const missing = [...sources].filter((file) => !existsSync(join(import.meta.dirname, "../../..", file)))
assert.deepEqual(missing, [], "links to GitHub without a file")
assert.equal(sources.size, globSync("**/*.mdx", { cwd: join(import.meta.dirname, "../content/docs") }).length, "each guide links to its file on GitHub")
const wantedPages = isMoved
  ? [...["index", "de", "legal-notice", "de/privacy"].map((name) => `functions/${name}.prerender-fallback.html`), "static/404.html", "static/500.html"]
  : ["app/index.html", "app/de.html", "app/_not-found.html", "pages/404.html", "pages/500.html", "app/legal-notice.html", "app/de/privacy.html"]
for (const page of wantedPages) assert.ok(pages.includes(page), `${page} was not built`)

const { headers } = JSON.parse(readFileSync(join(build, "routes-manifest.json"), "utf8")) as { headers: ReadonlyArray<{ headers: ReadonlyArray<{ key: string }> }> }
const isSent = (name: string) => headers.some((h) => h.headers.some(({ key }) => key === name))
assert.ok(isSent("Referrer-Policy"))
assert.equal(isSent("X-Robots-Tag"), isTestBuild, "the header that keeps search engines out")
console.log(`${pages.length} pages link to the legal notice and the privacy policy${isTestBuild ? ", marked as a test build" : ""}`)
