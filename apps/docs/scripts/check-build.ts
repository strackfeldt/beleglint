// Runs after `next build`: every page must link to the legal notice and the privacy policy, also the pages for
// errors, and a test build must be recognisable as one. Search engines and link previews must find what they need.
// "Open in GitHub" must lead to a file that exists. Every current business rule, schema error and syntax rule is
// reachable via ordinary HTML links from /rules and /de/rules with matching locale URLs and valid in-page anchors.
import assert from "node:assert/strict"
import { existsSync, globSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { RuleData } from "./generate-rules.ts"
import { retired } from "../src/lib/rule-changes.ts"
import { schemaErrors } from "../src/lib/schema-errors.ts"
import { syntaxCategorySlugs } from "../src/lib/syntax-categories.ts"
import { isSyntaxRule } from "../src/lib/syntax-help.ts"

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
  ? [...["index", "de", "legal-notice", "de/privacy", "rules", "de/rules", "rules/syntax", "de/rules/syntax"].map((name) => `functions/${name}.prerender-fallback.html`), "static/404.html", "static/500.html"]
  : ["app/index.html", "app/de.html", "app/_not-found.html", "pages/404.html", "pages/500.html", "app/legal-notice.html", "app/de/privacy.html", "app/rules.html", "app/de/rules.html", "app/rules/syntax.html", "app/de/rules/syntax.html"]
for (const page of wantedPages) assert.ok(pages.includes(page), `${page} was not built`)

// ---- Crawlability and locale correctness of the rules directory and syntax subindexes ----

const { rules } = JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated/rules.json"), "utf8")) as RuleData
const businessIds = new Set(rules.filter((r) => !isSyntaxRule(r)).map((r) => r.id))
const syntaxIds = new Set(rules.filter(isSyntaxRule).map((r) => r.id))
const validRuleTargets = new Set([...rules.map((r) => r.id), ...schemaErrors.map((e) => e.id), ...Object.keys(retired)])
const validSlugs = new Set(syntaxCategorySlugs)

const htmlOf = (route: string) => {
  const rel = route.replace(/^\//, "")
  const file = isMoved ? `functions/${rel}.prerender-fallback.html` : `app/${rel}.html`
  assert.ok(existsSync(join(folder, file)), `missing built HTML for /${rel} (${file})`)
  return readFileSync(join(folder, file), "utf8").replace(/<script\b.*?<\/script>/gs, "")
}
const anchorHrefs = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]!)
const elementIds = (html: string) => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!))

for (const locale of ["en", "de"] as const) {
  const base = locale === "en" ? "/rules" : "/de/rules"
  const otherBase = locale === "en" ? "/de/rules" : "/rules"
  const checkLinks = (route: string, html: string) => {
    assert.match(html, new RegExp(`<html[^>]* lang="${locale}"`), `${route}: wrong <html lang>`)
    const hrefs = anchorHrefs(html)
    for (const href of hrefs) {
      if (href === otherBase || href.startsWith(`${otherBase}/`) || href.startsWith(`${otherBase}#`)) {
        assert.fail(`${route} (${locale}) has cross-locale rule link: ${href}`)
      }
      if (href.startsWith(`${base}/syntax/`)) {
        const [pathPart, hash] = href.slice(`${base}/syntax/`.length).split("#")
        assert.ok(validSlugs.has(pathPart!), `${route}: broken syntax category link ${href}`)
        if (hash) {
          const targetIds = elementIds(htmlOf(`${base}/syntax/${pathPart}`))
          assert.ok(targetIds.has(hash), `${route}: broken anchor ${href}`)
        }
      } else if (href.startsWith(`${base}/`) && !href.startsWith(`${base}/syntax`) && !href.endsWith(".md")) {
        const id = href.slice(`${base}/`.length).split("#")[0]!
        assert.ok(validRuleTargets.has(id), `${route}: broken rule link ${href}`)
      }
    }
    return hrefs
  }

  // Main rules directory links to /rules/syntax, every syntax subindex, every schema error, and every business rule.
  const directoryHtml = htmlOf(base)
  const directoryHrefs = new Set(checkLinks(base, directoryHtml))
  assert.ok(directoryHrefs.has(`${base}/syntax`), `${base} does not link to ${base}/syntax`)
  for (const slug of syntaxCategorySlugs) assert.ok(directoryHrefs.has(`${base}/syntax/${slug}`), `${base} does not link to ${base}/syntax/${slug}`)
  for (const e of schemaErrors) assert.ok(directoryHrefs.has(`${base}/${e.id}`), `${base} does not link to schema error ${e.id}`)
  for (const id of businessIds) assert.ok(directoryHrefs.has(`${base}/${id}`), `${base} does not link to business rule ${id}`)

  // Syntax hub links to /rules and every syntax subindex (and all its section anchors exist).
  const hubHtml = htmlOf(`${base}/syntax`)
  const hubHrefs = new Set(checkLinks(`${base}/syntax`, hubHtml))
  assert.ok(hubHrefs.has(base), `${base}/syntax does not link back to ${base}`)
  assert.match(hubHtml, new RegExp(`<link[^>]*rel="canonical"[^>]*href="[^"]*${base}/syntax"`), `${base}/syntax missing canonical`)
  for (const slug of syntaxCategorySlugs) assert.ok(hubHrefs.has(`${base}/syntax/${slug}`), `${base}/syntax does not link to ${base}/syntax/${slug}`)

  // Crawl all syntax subindexes linked from the main rules directory and verify 100% syntax-rule reachability.
  const reachedSyntax = new Map<string, string>()
  for (const slug of syntaxCategorySlugs) {
    const route = `${base}/syntax/${slug}`
    const html = htmlOf(route)
    const hrefs = checkLinks(route, html)
    const idsOnPage = elementIds(html)
    assert.match(html, new RegExp(`<link[^>]*rel="canonical"[^>]*href="[^"]*${route}"`), `${route} missing canonical`)
    assert.ok(hrefs.includes(base), `${route} does not link back to ${base}`)
    assert.ok(hrefs.includes(`${base}/syntax`), `${route} does not link back to ${base}/syntax`)
    for (const href of hrefs) {
      if (href.startsWith("#")) assert.ok(idsOnPage.has(href.slice(1)), `${route}: broken local anchor ${href}`)
      if (!href.startsWith(`${base}/`) || href.startsWith(`${base}/syntax`) || href.endsWith(".md")) continue
      const id = href.slice(`${base}/`.length).split("#")[0]!
      if (syntaxIds.has(id)) {
        assert.ok(!reachedSyntax.has(id), `${locale}: syntax rule ${id} linked in both ${reachedSyntax.get(id)} and ${slug}`)
        reachedSyntax.set(id, slug)
      }
    }
  }
  const missingSyntax = [...syntaxIds].filter((id) => !reachedSyntax.has(id))
  assert.deepEqual(missingSyntax, [], `${locale}: unreachable syntax rules`)
  assert.equal(reachedSyntax.size, syntaxIds.size, `${locale}: syntax reachability count mismatch`)
}

const { headers } = JSON.parse(readFileSync(join(build, "routes-manifest.json"), "utf8")) as { headers: ReadonlyArray<{ headers: ReadonlyArray<{ key: string }> }> }
const isSent = (name: string) => headers.some((h) => h.headers.some(({ key }) => key === name))
assert.ok(isSent("Referrer-Policy"))
assert.equal(isSent("X-Robots-Tag"), isTestBuild, "the header that keeps search engines out")
console.log(`${pages.length} pages checked; all ${businessIds.size} business rules and ${syntaxIds.size} syntax rules reachable in en and de${isTestBuild ? ", marked as a test build" : ""}`)
