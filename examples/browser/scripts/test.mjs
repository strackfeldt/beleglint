// Opens the built page in Chromium and checks real invoices. CI has Chrome; elsewhere, install the browser first:
// pnpm exec playwright-core install chromium-headless-shell
import assert from "node:assert/strict"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { preview } from "vite"

const root = join(import.meta.dirname, "..")
const sample = (name) => join(root, "../../apps/docs/public/samples", name)
const server = await preview({ root, preview: { port: 0, host: "127.0.0.1" } })
const browser = await chromium.launch(process.env.CI ? { channel: "chrome" } : {})
try {
  const page = await browser.newPage()
  page.on("pageerror", (error) => console.error(error))
  await page.goto(server.resolvedUrls.local[0])
  const check = async (file) => {
    await page.setInputFiles("#file", file)
    await page.waitForFunction(() => !["", "Checking …"].includes(document.querySelector("#verdict").textContent))
    return { verdict: await page.textContent("#verdict"), findings: await page.locator("#findings li").allTextContents() }
  }
  const valid = await check(sample("valid.xml"))
  assert.equal(valid.verdict, "Valid", valid.findings.join("\n"))
  const broken = await check(sample("broken.xml"))
  assert.equal(broken.verdict, "Invalid", broken.findings.join("\n"))
  assert.ok(broken.findings.some((text) => text.startsWith("error BR-")))
  assert.equal((await check({ name: "letter.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n") })).verdict, "Cannot be checked")
  console.log("ok valid, invalid and unreadable files")

  const offline = await browser.newPage()
  await offline.route(/worker/, (route) => route.abort())
  await offline.goto(server.resolvedUrls.local[0])
  await offline.waitForFunction(() => document.querySelector("#verdict").textContent.startsWith("The checker could not be started"))
  assert.ok(await offline.isDisabled("#file"))
  console.log("ok worker that cannot be loaded")
} finally {
  await browser.close()
  await server.close()
}
