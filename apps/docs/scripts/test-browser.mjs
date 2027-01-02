// Checks what the built website answers to agents (check-agents.mjs), then opens it in Chromium and uses the invoice checker and the rule reference like a visitor. CI has Chrome; elsewhere, install the
// browser first: pnpm exec playwright-core install chromium-headless-shell
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { checkAgents } from "./check-agents.mjs"

const root = join(import.meta.dirname, "..")
const valid = readFileSync(join(root, "public/samples/valid.xml"), "utf8")
const file = (name, content) => ({ name, mimeType: "application/xml", buffer: Buffer.from(content) })
const withoutReference = valid.replace(/<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>/, "")
assert.notEqual(withoutReference, valid)
const unknown = valid.replace(/(<cbc:CustomizationID>)[^<]*/, "$1urn:example:unknown")

const probe = createServer().listen(0, "127.0.0.1")
await once(probe, "listening")
const { port } = probe.address()
await new Promise((resolve) => probe.close(resolve))
const url = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: root, stdio: ["ignore", "ignore", "inherit"] })
let browser
try {
  for (let attempt = 0; !(await fetch(url).then((r) => r.ok, () => false)); attempt++) {
    assert.ok(attempt < 100 && server.exitCode === null, "the website did not start")
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  await checkAgents(url)
  browser = await chromium.launch(process.env.CI ? { channel: "chrome" } : {})

  for (const [path, words] of [["/checker", { valid: "Valid", invalid: "Invalid" }], ["/de/checker", { valid: "Gültig", invalid: "Ungültig" }]]) {
    const page = await browser.newPage()
    page.on("pageerror", (error) => console.error(error))
    await page.goto(url + path, { waitUntil: "networkidle" })
    const verdict = page.locator("#checker .result.wide [aria-live]")
    const details = page.locator("#checker details.how")
    const ruleSet = details.locator("select")
    const date = details.locator("input[type=date]")
    /** That there are no rules for the date. */
    const notInForce = page.locator("#checker .profile-note")
    const open = (invoice) => page.locator("#checker input[type=file]:not([webkitdirectory])").first().setInputFiles(invoice)
    const shows = (text) => verdict.getByText(text, { exact: true }).first().waitFor({ timeout: 20_000 })

    await open(file("valid.xml", valid))
    await shows(words.valid)
    assert.equal(await details.evaluate((e) => e.open), false)

    // Other rules and another date start a new check. The controls must stay open, with the keyboard on them.
    await details.locator("summary").click()
    await ruleSet.focus()
    await ruleSet.selectOption("en16931-ubl-invoice")
    await details.locator("dd code", { hasText: /^en16931-ubl-invoice@/ }).waitFor()
    assert.ok(await ruleSet.evaluate((e) => e === document.activeElement), "the rule set lost the keyboard focus")
    await date.focus()
    await date.fill("2016-12-01")
    await notInForce.waitFor()
    await shows(words.valid)
    assert.ok(await date.evaluate((e) => e === document.activeElement), "the date lost the keyboard focus")
    assert.ok(await details.evaluate((e) => e.open))
    // A half-typed date has no value, but the browser shows it.
    await date.fill("")
    await date.pressSequentially("1")
    assert.ok(await date.evaluate((e) => e.validity.badInput))

    // The rules of EN 16931 do not ask for the buyer reference, those of XRechnung do.
    await open(file("without-reference.xml", withoutReference))
    await shows(words.invalid)
    await verdict.getByText("BR-DE-15").first().waitFor()
    assert.equal(await notInForce.count(), 0)
    assert.equal(await date.evaluate((e) => e.validity.badInput), false, "the half-typed date is still there")
    assert.deepEqual([await ruleSet.inputValue(), await date.inputValue()], ["", ""], "the choice for the last invoice is still there")
    console.log(`ok ${path}: rules chosen for one invoice are not used for the next`)

    await open(file("unknown.xml", unknown))
    await page.waitForFunction(() => document.querySelector("#checker details.how")?.open)
    await ruleSet.selectOption("xrechnung-ubl-invoice")
    await shows(words.valid)
    console.log(`ok ${path}: rules can be chosen for an unknown specification`)
    await page.close()
  }

  // A pasted report leads to the pages of its rules and is sent to nobody. The choice between UBL and CII stays for the next page.
  for (const [path, label] of [["/rules", "Paste your report"], ["/de/rules", "Füg deinen Prüfbericht ein"]]) {
    const page = await browser.newPage()
    page.on("pageerror", (error) => console.error(error))
    await page.goto(url + path, { waitUntil: "networkidle" })
    const sent = []
    page.on("request", (r) => sent.push(r.url() + (r.postData() ?? "")))
    await page.getByLabel(label).fill("Rechnung geheim-4711\n[BR-CO-15]-Invoice total amount…\ncvc-type.3.1.3: The value '' …")
    const found = page.getByRole("status").getByRole("link")
    await found.first().waitFor()
    assert.deepEqual(await found.allInnerTexts(), ["BR-CO-15", "cvc-datatype-valid.1.2.1"])
    assert.ok(!sent.some((text) => text.includes("geheim")), "the report was sent")
    await found.first().click()
    await page.waitForURL(`${url}${path}/BR-CO-15`)
    await page.goBack()
    await found.nth(1).click()
    await page.waitForURL(`${url}${path}/cvc-datatype-valid.1.2.1`)
    await page.goBack()
    await found.first().click()
    await page.waitForURL(`${url}${path}/BR-CO-15`)
    await page.getByRole("tab", { name: /CII/ }).click()
    const blocks = page.getByRole("tabpanel").filter({ hasText: "ram:GrandTotalAmount" }).locator("figure")
    await blocks.nth(1).waitFor()
    // Both at the same moment, because the page can still be scrolling.
    const gap = await blocks.evaluateAll(([wrong, right]) => right.getBoundingClientRect().top - wrong.getBoundingClientRect().bottom)
    assert.ok(gap >= 8, `the two examples touch: ${gap}`)
    await page.goto(`${url}${path}/BR-CO-16`, { waitUntil: "networkidle" })
    await page.getByText("ram:DuePayableAmount").first().waitFor()
    // Syntax rules are reachable from the main rules directory through their categorized subindexes and link back cleanly.
    await page.goto(url + path, { waitUntil: "networkidle" })
    await page.locator(`a[href="${path}/syntax/ubl-cr"]`).first().click()
    await page.waitForURL(`${url}${path}/syntax/ubl-cr`)
    await page.locator(`a[href="${path}/UBL-CR-001"]`).first().click()
    await page.waitForURL(`${url}${path}/UBL-CR-001`)
    await page.locator(`a[href^="${path}/syntax/ubl-cr"]`).first().click()
    await page.waitForURL((u) => u.pathname === `${path}/syntax/ubl-cr`)
    // Long XML names must not be cut off on phones. The page hides what is too wide, so its own width says nothing.
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto(`${url}${path}/syntax/cii-dt`)
    const cut = await page.locator("article").evaluate((article) => {
      const edge = article.getBoundingClientRect().right
      return [...article.querySelectorAll("dd")].filter((dd) => {
        const range = document.createRange()
        range.selectNodeContents(dd)
        return range.getBoundingClientRect().right > edge
      }).map((dd) => dd.textContent)
    })
    assert.deepEqual(cut, [])
    console.log(`ok ${path}: a report leads to its rules and syntax subindexes link through`)
    await page.close()
  }

  // The API reference shows the description, and has nothing that could send an invoice.
  for (const [path, words] of [["/docs/api-reference", { title: "Check an invoice", text: "Only error makes an invoice invalid.", answer: "Response Body" }], ["/de/docs/api-reference", { title: "Rechnung prüfen", text: "Nur error macht eine Rechnung ungültig.", answer: "Antwort" }]]) {
    const page = await browser.newPage()
    const problems = []
    page.on("pageerror", (error) => problems.push(error))
    page.on("request", (r) => new URL(r.url()).origin === url || problems.push(r.url()))
    await page.goto(url + path, { waitUntil: "networkidle" })
    const article = page.locator("article")
    await article.getByRole("heading", { name: words.title }).waitFor()
    await article.getByRole("heading", { name: words.answer }).first().waitFor()
    await article.getByText("curl --data-binary @invoice.xml").waitFor()
    await article.locator("button", { hasText: /^object$/ }).nth(2).click() // findings
    await page.getByText(words.text).waitFor()
    assert.equal(await page.locator("input[type=file], form, [type=submit]").count(), 0)
    assert.deepEqual(problems, [])
    console.log(`ok ${path}: shows the description of the API`)
    await page.close()
  }

  // ---- Asking for a correction ----
  for (const [path, words] of [["/checker", { request: "Request a correction", subject: /^Please correct invoice / }], ["/de/checker", { request: "Korrektur anfordern", subject: /^Bitte um Korrektur: Rechnung / }]]) {
    const page = await browser.newPage()
    const requests = []
    page.on("request", (r) => r.method() !== "GET" && requests.push(r.url()))
    await page.goto(url + path, { waitUntil: "networkidle" })
    await page.locator("#checker input[type=file]:not([webkitdirectory])").first().setInputFiles(file("without-reference.xml", withoutReference))
    // The checker hands the file over, so nobody has to choose it twice.
    await page.locator("#checker .toolbar").getByRole("link", { name: words.request }).click()
    const body = page.locator("textarea")
    await body.waitFor({ timeout: 20_000 })
    await page.waitForFunction(() => /BR-DE-15/.test(document.querySelector("textarea")?.value ?? ""))
    assert.match(await page.locator("section input:not([type=email])").inputValue(), words.subject)
    const link = page.locator('a[href^="mailto:"]')
    assert.match(decodeURIComponent(await link.getAttribute("href")), /https:\/\/beleglint\.com\/(de\/)?rules\/BR-DE-15/)
    await body.fill("My own words")
    assert.match(await link.getAttribute("href"), /body=My%20own%20words$/)
    // Another language has its own text. What was written stays, and so does the recipient.
    const language = page.locator("section select")
    const first = await language.inputValue()
    await page.locator("section input[type=email]").fill("someone@example.org")
    await language.selectOption(first === "de" ? "en" : "de")
    assert.notEqual(await body.inputValue(), "My own words")
    assert.equal(await page.locator("section input[type=email]").inputValue(), "someone@example.org")
    await language.selectOption(first)
    assert.equal(await body.inputValue(), "My own words")
    const [report] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /report|Prüfbericht/ }).click()])
    assert.match(readFileSync(await report.path(), "utf8"), /BR-DE-15/)
    assert.deepEqual(requests.filter((r) => !r.includes("/_vercel/")), [], "something was sent")
    console.log(`ok ${path}: a correction can be requested`)

    // Rules chosen by hand go along: without them, this file could not be checked at all.
    await page.goto(url + path, { waitUntil: "networkidle" })
    await page.locator("#checker input[type=file]:not([webkitdirectory])").first().setInputFiles(file("unknown.xml", unknown.replace(/<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>/, "")))
    await page.waitForFunction(() => document.querySelector("#checker details.how")?.open)
    await page.locator("#checker details.how select").selectOption("xrechnung-ubl-invoice")
    await page.locator("#checker .toolbar").getByRole("link", { name: words.request }).click()
    await page.waitForFunction(() => /BR-DE-15/.test(document.querySelector("textarea")?.value ?? ""), undefined, { timeout: 20_000 })
    console.log(`ok ${path}: the chosen rules are used for the request`)
    await page.close()
  }
} finally {
  await browser?.close()
  server.kill()
}
