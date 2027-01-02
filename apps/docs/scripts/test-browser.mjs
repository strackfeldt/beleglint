// Checks what the built website answers to agents (check-agents.mjs), then opens it in Chromium and uses the invoice checker and the rule reference like a visitor. CI has Chrome; elsewhere, install the
// browser first: pnpm exec playwright-core install chromium-headless-shell
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { createInvoice } from "beleglint/create"
import { readInvoice } from "beleglint/read"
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

  // ---- Correcting an invoice ----
  const nothingSent = (page) => {
    const requests = []
    page.on("request", (r) => r.method() !== "GET" && requests.push(r.url()))
    return () => assert.deepEqual(requests.filter((r) => !r.includes("/_vercel/")), [], "something was sent")
  }
  /** From the checker to the start of the tools, which have the file then. */
  const fromChecker = async (page, path, words, xml) => {
    await page.goto(url + path, { waitUntil: "networkidle" })
    await page.locator("#checker input[type=file]:not([webkitdirectory])").first().setInputFiles(file("rechnung.xml", xml))
    await page.locator("#checker .toolbar").getByRole("link", { name: words.correct }).click()
    await page.getByText(words.ready).waitFor({ timeout: 20_000 })
  }
  const languages = [
    ["/checker", { correct: "Correct the invoice", ready: /rechnung\.xml is ready/, request: "Request a correction", resend: "Fix and send again", subject: /^Please correct invoice /, reference: /^Buyer reference/, check: "Correct and check", valid: "The corrected invoice is valid", accept: /I issued this invoice/, save: "Save the corrected invoice", saved: "rechnung-corrected.xml", mail: /Buyer reference: 991-01234-44 \(was missing\)/, help: "Help me choose", mine: "I wrote it", unsent: "I have not sent it yet", others: "Change something else", rejected: "It was rejected", wrong: "Something in it is wrong or missing", no: "No, only something else" }],
    ["/de/checker", { correct: "Rechnung korrigieren", ready: /rechnung\.xml liegt bereit/, request: "Korrektur anfordern", resend: "Korrigieren und erneut senden", subject: /^Bitte um Korrektur: Rechnung /, reference: /^Käuferreferenz/, check: "Korrigieren und prüfen", valid: "Die korrigierte Rechnung ist gültig", accept: /Ich habe diese Rechnung ausgestellt/, save: "Korrigierte Rechnung speichern", saved: "rechnung-korrigiert.xml", mail: /Käuferreferenz: 991-01234-44 \(hat gefehlt\)/, help: "Hilf mir bei der Auswahl", mine: "Ich habe sie geschrieben", unsent: "Ich habe sie noch nicht verschickt", others: "Etwas anderes ändern", rejected: "Sie wurde abgelehnt", wrong: "Etwas ist falsch oder fehlt", no: "Nein, nur etwas anderes" }],
  ]
  for (const [path, words] of languages) {
    const page = await browser.newPage()
    const check = nothingSent(page)
    await fromChecker(page, path, words, withoutReference)
    await page.getByRole("button", { name: words.request }).click()
    const body = page.locator("textarea")
    await body.waitFor({ timeout: 20_000 })
    await page.waitForFunction(() => /BR-DE-15/.test(document.querySelector("textarea")?.value ?? ""))
    assert.match(await page.locator("section input:not([type=email]):not([type=file])").inputValue(), words.subject)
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
    check()
    console.log(`ok ${path}: a correction can be requested`)

    // Rules chosen by hand go along: without them, this file could not be checked at all.
    await page.goto(url + path, { waitUntil: "networkidle" })
    await page.locator("#checker input[type=file]:not([webkitdirectory])").first().setInputFiles(file("unknown.xml", unknown.replace(/<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>/, "")))
    await page.waitForFunction(() => document.querySelector("#checker details.how")?.open)
    await page.locator("#checker details.how select").selectOption("xrechnung-ubl-invoice")
    await page.locator("#checker .toolbar").getByRole("link", { name: words.correct }).click()
    await page.getByRole("button", { name: words.request }).click()
    await page.waitForFunction(() => /BR-DE-15/.test(document.querySelector("textarea")?.value ?? ""), undefined, { timeout: 20_000 })
    console.log(`ok ${path}: the chosen rules are used for the request`)
    await page.close()
  }
  for (const [path, words] of languages) {
    const page = await browser.newPage()
    const check = nothingSent(page)
    await fromChecker(page, path, words, withoutReference)
    // With the questions, which lead to the same tool and keep the file.
    for (const name of [words.help, words.mine, words.rejected, words.wrong, words.no]) await page.getByRole("button", { name, exact: true }).click()
    const field = page.getByLabel(words.reference)
    await field.waitFor({ timeout: 20_000 })
    const submit = page.getByRole("button", { name: words.check })
    assert.equal(await submit.isDisabled(), true, "nothing was changed yet")
    await field.fill(" 991-01234-44 ")
    await submit.click()
    await page.getByRole("heading", { name: words.valid }).waitFor({ timeout: 20_000 })
    const save = page.getByRole("button", { name: words.save })
    assert.equal(await save.isDisabled(), true, "saved without the confirmation")
    await page.getByLabel(words.accept).check()
    const [saved] = await Promise.all([page.waitForEvent("download"), save.click()])
    assert.equal(saved.suggestedFilename(), words.saved)
    const now = readFileSync(await saved.path(), "utf8")
    assert.equal(now.replace(/\s*<cbc:BuyerReference>991-01234-44<\/cbc:BuyerReference>/, ""), withoutReference, "something else changed")
    assert.match(await page.locator("textarea").inputValue(), words.mail)
    // Another value: the result was about the old one.
    await field.fill("1")
    assert.equal(await save.count(), 0)
    check()
    console.log(`ok ${path}: an invoice can be corrected and saved`)
    await page.close()
  }
  for (const [path, words] of languages) {
    const page = await browser.newPage()
    await fromChecker(page, path, words, withoutReference)
    for (const name of [words.help, words.mine, words.unsent]) await page.getByRole("button", { name, exact: true }).click()
    await page.getByLabel(words.reference).fill("991-01234-44")
    // A typo in the IBAN is found before anything else.
    await page.locator("summary", { hasText: words.others }).click()
    const iban = page.getByLabel(/^IBAN/)
    const right = await iban.inputValue()
    await iban.fill(`${right.slice(0, -1)}${(Number(right.at(-1)) + 1) % 10}`)
    assert.equal(await page.getByRole("button", { name: words.check }).isDisabled(), true, "an IBAN with a typo")
    await iban.fill(right)
    await page.getByRole("button", { name: words.check }).click()
    await page.getByRole("button", { name: words.save }).waitFor({ timeout: 20_000 })
    assert.equal(await page.locator("textarea").count(), 0, "nobody has the invoice, so nothing was replaced")
    console.log(`ok ${path}: an invoice that was not sent yet needs no email`)
    await page.close()
  }
  {
    const page = await browser.newPage()
    await page.goto(`${url}/de/correct`, { waitUntil: "networkidle" })
    // Direct path for unsent invoices: fixing only one of two missing fields still leaves errors and blocks saving.
    await page.getByRole("button", { name: "Vor dem Versand korrigieren" }).click()
    await page.locator("input[type=file]").setInputFiles(file("unsent.xml", withoutReference.replace(/<cac:Contact>[^]*?<\/cac:Contact>/, "")))
    await page.getByLabel(/^Käuferreferenz/).fill("991-01234-44")
    await page.getByRole("button", { name: "Korrigieren und prüfen" }).click()
    await page.getByRole("heading", { name: "Die korrigierte Rechnung hat noch Fehler" }).waitFor({ timeout: 20_000 })
    assert.equal(await page.getByRole("button", { name: "Korrigierte Rechnung speichern" }).count(), 0)
    console.log("ok /de/correct: an edit that leaves errors cannot be saved")

    // Missing CII bank account (CII-SR-470) and empty UBL contact (PEPPOL-EN16931-R008) keep the inputs available and clear cleanly.
    const { xml: ciiXml } = await createInvoice((await readInvoice(valid)).invoice, { syntax: "cii", profile: "xrechnung", validate: false })
    await page.locator("input[type=file]").setInputFiles(file("cii-no-iban.xml", ciiXml.replace(/<ram:PayeePartyCreditorFinancialAccount>[^]*?<\/ram:PayeePartyCreditorFinancialAccount>/, "")))
    await page.getByLabel(/^IBAN/).fill("DE75512108001245126199")
    await page.getByRole("button", { name: "Korrigieren und prüfen" }).click()
    await page.getByRole("heading", { name: "Die korrigierte Rechnung ist gültig" }).waitFor({ timeout: 20_000 })

    await page.locator("input[type=file]").setInputFiles(file("empty-contact.xml", valid.replace(/<cac:Contact>[^]*?<\/cac:Contact>/, "<cac:Contact/>")))
    await page.getByLabel(/^Ansprechpartner/).fill("Ada Weiß")
    await page.getByLabel(/^Telefonnummer/).fill("+49 30 999")
    await page.getByLabel(/^E-Mail-Adresse für Rückfragen/).fill("ada@firma.example")
    await page.getByRole("button", { name: "Korrigieren und prüfen" }).click()
    await page.getByRole("heading", { name: "Die korrigierte Rechnung ist gültig" }).waitFor({ timeout: 20_000 })
    console.log("ok /de/correct: missing CII IBAN and empty UBL contact can be repaired")

    // A mistake in an amount is not for this tool, so no edit form is shown.
    await page.locator("input[type=file]").setInputFiles(file("summe.xml", withoutReference.replace(/(<cbc:PayableAmount[^>]*>)[^<]*/, "$11.00")))
    await page.getByText(/hier nicht speichern/).waitFor({ timeout: 20_000 })
    assert.equal(await page.getByRole("button", { name: "Korrigieren und prüfen" }).count(), 0)
    console.log("ok /de/correct: an invoice with unfixable business errors stops upfront")

    // Each error in the format is listed, with the page of its kind.
    await page.locator("input[type=file]").setInputFiles(file("format.xml", valid.replace(/(<cbc:IssueDate>)[^<]*/, "$1gestern").replace(/<cbc:DueDate>[^<]*/, "<cbc:DueDate>morgen")))
    const unfixable = page.locator('section[aria-labelledby="fix"] li').filter({ hasText: "Wert im falschen Format" })
    await unfixable.nth(1).waitFor({ timeout: 20_000 })
    assert.match(await unfixable.nth(0).innerText(), /Zeile \d+/)
    assert.match(await unfixable.nth(0).getByRole("link").getAttribute("href"), /\/de\/rules\/cvc-datatype-valid\.1\.2\.1$/)
    console.log("ok /de/correct: errors in the format lead to their pages")

    // Guide: "ask-first" shows steps first and reveals the editor only on request; "Back" from cancel returns to 384.
    await page.goto(`${url}/de/correct`, { waitUntil: "networkidle" })
    for (const name of ["Hilf mir bei der Auswahl", "Ich habe sie geschrieben", "Der Kunde hat sie", "Etwas ist falsch oder fehlt", "Nein, nur etwas anderes"]) {
      await page.getByRole("button", { name, exact: true }).click()
    }
    assert.equal(await page.locator("input[type=file]").count(), 0, "ask-first does not open the editor immediately")
    await page.getByRole("button", { name: /neue Datei – hier korrigieren/ }).click()
    await page.locator("input[type=file]").waitFor()
    await page.getByRole("button", { name: "Ändern: Nein, nur etwas anderes" }).click()
    await page.getByRole("button", { name: "Ja, eine Pflichtangabe", exact: true }).click()
    await page.getByRole("button", { name: "Storno und neue Rechnung" }).click()
    await page.getByRole("heading", { name: "Storno und neue Rechnung" }).waitFor()
    await page.getByRole("button", { name: "Zurück", exact: true }).click()
    await page.getByRole("heading", { name: "Rechnungskorrektur" }).waitFor()
    console.log("ok /de/correct: ask-first and cancel back navigation behave naturally")
    await page.close()
  }
  // ---- Statistics ----
  {
    const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] })
    const page = await context.newPage()
    // In place of Vercel's script.
    await page.addInitScript(() => {
      window.counted = []
      window.va = (kind, event) => kind === "event" && window.counted.push(event.data ? [event.name, event.data] : [event.name])
    })
    /** Exactly these since the last time, so nothing about the invoice either. */
    const counts = async (...expected) => {
      await page.waitForFunction((n) => window.counted.length >= n, expected.length, { timeout: 20_000 })
      assert.deepEqual(await page.evaluate(() => window.counted.splice(0)), expected)
    }
    const { xml: ciiXml } = await createInvoice((await readInvoice(valid)).invoice, { syntax: "cii", profile: "xrechnung" })
    const upload = (files) => page.locator("input[type=file]:not([webkitdirectory])").first().setInputFiles(files)

    await page.goto(`${url}/viewer`, { waitUntil: "networkidle" })
    await page.getByRole("button", { name: "sample" }).click()
    await page.locator(".validity b.valid").waitFor({ timeout: 20_000 })
    await counts()
    await upload(file("mine.xml", valid))
    await page.locator(".name", { hasText: "mine.xml" }).waitFor()
    await counts(["Invoice view"])
    await page.locator(".convert button", { hasText: "CII" }).click()
    const actions = page.locator(".convert.open .actions button")
    await actions.nth(1).waitFor({ timeout: 20_000 })
    const accept = page.locator(".convert .accept input")
    if (await accept.count()) await accept.check()
    await counts(["Invoice conversion", { to: "cii" }])
    // A PDF is only made of a valid invoice. The statistics must not tell whether it was.
    await Promise.all([page.waitForEvent("download"), actions.first().click()])
    for (const [name, xml] of [["valid.xml", ciiXml], ["invalid.xml", ciiXml.replace(/<ram:BuyerReference>[^<]*<\/ram:BuyerReference>/, "")]]) {
      await upload(file(name, xml))
      await page.locator(".name", { hasText: name }).waitFor()
      await page.locator(".convert button", { hasText: "PDF" }).click()
      await page.locator(".convert.open h3").waitFor({ timeout: 20_000 })
      assert.equal(await page.locator(name === "valid.xml" ? ".convert b.valid" : ".convert b.invalid").count(), 1, name)
      await counts(["Invoice view"], ["Invoice conversion", { to: "pdf" }])
    }

    await page.goto(`${url}/checker`, { waitUntil: "networkidle" })
    await upload([file("a.xml", valid), file("b.xml", withoutReference)])
    await counts(["Invoice check", { files: "many", outcome: "completed" }])
    await page.goto(`${url}/checker`, { waitUntil: "networkidle" })
    await upload(file("unknown.xml", unknown))
    await counts(["Invoice check", { files: "one", outcome: "failed" }])
    // The same invoice with other rules is not another one.
    await page.locator("#checker details.how select").selectOption("xrechnung-ubl-invoice")
    await page.locator("#checker .verdict, #checker [aria-live]").getByText("Valid", { exact: true }).first().waitFor({ timeout: 20_000 })
    await counts()
    await upload(file("broken.xml", withoutReference))
    await counts(["Invoice check", { files: "one", outcome: "completed" }])

    await page.locator("#checker .toolbar").getByRole("link", { name: "Correct the invoice" }).click()
    await page.getByRole("button", { name: "Fix and send again" }).click()
    await counts(["Correction start", { path: "resend", via: "direct" }])
    await page.getByLabel(/^Buyer reference/).fill("991-01234-44")
    await page.getByRole("button", { name: "Correct and check" }).click()
    await counts(["Correction check", { path: "resend" }])
    await page.getByLabel(/I issued this invoice/).check()
    await page.getByRole("button", { name: "Save the corrected invoice" }).click()
    await counts(["Correction save", { path: "resend" }])
    await page.getByRole("button", { name: "Copy the text" }).click()
    await counts(["Correction email", { path: "resend", action: "copy" }])
    await page.goto(`${url}/correct`, { waitUntil: "networkidle" })
    for (const name of ["Help me choose", "I wrote it", "I have not sent it yet"]) await page.getByRole("button", { name, exact: true }).click()
    await counts(["Correction start", { path: "send", via: "guide" }])
    console.log("ok statistics: actions are counted once, and without anything about the invoice")
    await context.close()
  }
} finally {
  await browser?.close()
  server.kill()
}
