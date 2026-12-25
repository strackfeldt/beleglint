// The viewer must not hide anything a file says. This renders many invoices in both languages and looks
// for every value that readInvoice has found. Give it folders to check other invoices, too.
import assert from "node:assert/strict"
import { globSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { build } from "esbuild"
import { readInvoice, type ReadResult } from "beleglint/read"
import { CREDIT_NOTE_CODES as CREATED_CREDIT_NOTES } from "../../../packages/core/src/create/codes.ts"
import { formats, iban, percentage, sameNumber } from "../src/components/viewer/format.ts"
import { safeFileName, webAddress, withoutInvisible } from "../src/components/viewer/untrusted.ts"
import type { InvoiceView } from "../src/components/viewer/invoice-view.tsx"

const root = join(import.meta.dirname, "..")
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { renderToStaticMarkup } from "react-dom/server"
      import { InvoiceView } from "./src/components/viewer/invoice-view"
      export * from "./src/components/viewer/text"
      export const render = (props) => renderToStaticMarkup(<InvoiceView {...props} />)`,
    loader: "tsx",
    resolveDir: root,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  logLevel: "error",
})
const module = { exports: {} as typeof import("../src/components/viewer/text.ts") & { render: (props: Parameters<typeof InvoiceView>[0]) => string } }
new Function("module", "exports", "require", outputFiles[0]!.text)(module, module.exports, process.getBuiltinModule("module").createRequire(import.meta.url))
const { render, text, kindOf, unitOf, termOf, CREDIT_NOTE_CODES } = module.exports

const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "\u0001")
    .replace(/&(lt|gt|quot|amp|#x27);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', amp: "&", "#x27": "'" })[name]!)

/** Values that are shown as a word, by the name of their field. */
const words = (key: string, value: string, result: ReadResult, locale: "en" | "de"): ReadonlyArray<string> => {
  const t = text[locale]
  const f = formats(locale)
  const own = (list: Readonly<Record<string, string>>) => (Object.hasOwn(list, value) ? [list[value]!] : [])
  if (key === "typeCode") return [kindOf(value, result.document.syntax, locale)]
  if (key === "category") return [...own(t.categories), ...own(t.shortCategories)]
  if (key === "method" && result.invoice.payment?.code !== undefined) return [""] // the code says it
  if (key === "method" || key === "code") return [...own(t.method), ...own(t.codes), ...(value === "30" || value === "48" ? [t.method.transfer!, t.method.card!] : [])]
  if (key === "unit") return [unitOf(value, "1", locale), unitOf(value, "2", locale)]
  if (key === "country" || key === "originCountry") return [f.country(value)]
  if (key === "currency") return [f.currency(value), f.money("0", value).replace(/[\d.,\s]/g, "")]
  if (key === "subjectCode") return own(t.subjects)
  if (key === "taxPointEvent") return own(t.taxPointEvent)
  if (key === "creditorIdOwner") return own(t.creditorOwner)
  if (key === "iban" || key === "debtorIban") return [iban(value)]
  if (key === "syntax") return own(t.syntaxes)
  if (key === "scheme" && value === "EM") return [""]
  if (key === "term") return [termOf(value, locale) ?? value]
  if (key === "reason") return value === "no-field" ? [""] : own(t.reasons)
  if (key === "priceBaseQuantity" && sameNumber(value, "1")) return [""]
  if (key === "source" || key === "location") return [""] // how it was read, not what it says
  return []
}

const seen = new Set<string>()
const hidden: string[] = []
const check = (result: ReadResult, name: string) => {
  for (const locale of ["en", "de"] as const) {
    const f = formats(locale)
    const page = textOf(render({ result, name, locale }))
    assert.ok(!/\bundefined\b|\[object|\bNaN\b/.test(page), `${name}: ${/.{40}(undefined|\[object|NaN).{20}/s.exec(page)?.[0]}`)
    const visit = (value: unknown, path: ReadonlyArray<string>) => {
      const key = path.at(-1)!
      if (value instanceof Uint8Array) return assert.ok(page.includes(f.bytes(value.length)), `${name}: size of ${path.join(".")}`)
      if (typeof value === "object" && value !== null) return Object.entries(value).forEach(([k, v]) => visit(v, [...path, k]))
      if (typeof value !== "string") return
      seen.add(path.filter((k) => !/^\d+$/.test(k)).join("."))
      const forms = [value, ...words(key, value, result, locale), f.number(value), f.amount(value), f.money(value, result.invoice.currency), f.money(value, result.invoice.taxCurrency?.currency), f.date(value)]
      if (!forms.some((form) => page.includes(form))) hidden.push(`${name} (${locale}): ${path.join(".")} = ${JSON.stringify(value)}`)
    }
    visit(result, [])
  }
}

const folders = process.argv.slice(2)
const files = globSync([join(root, "public/samples/*.xml"), join(root, "../../packages/conformance/{generated,targeted}/**/*.xml"), join(root, "../../packages/core/test/fixtures/*.xml"), ...folders.map((folder) => join(folder, "**/*.{xml,pdf}"))])
let count = 0
for (const file of files) {
  const result = await readInvoice(readFileSync(file)).catch(() => undefined)
  if (!result) continue
  check(result, file.split("/").at(-1)!)
  count++
}
assert.ok(count > 100)
assert.deepEqual(CREDIT_NOTE_CODES, CREATED_CREDIT_NOTES)

// Values nobody expects, in a file someone wrote to do harm.
const hostile: ReadResult = {
  document: { source: "pdf", syntax: "cii", attachment: "<b>.xml", otherFiles: ["../../x.exe"], specificationId: "constructor" },
  invoice: {
    number: "<img src=x onerror=alert(1)>",
    typeCode: "constructor",
    currency: "toString",
    issueDate: "2026-02-28",
    notes: [{ text: "</script><script>alert(1)</script>", subjectCode: "__proto__" }],
    seller: { name: "constructor", address: { country: "toString" } },
    payment: { method: "other", code: "valueOf" },
    attachments: [
      { id: "1", url: "javascript:alert(1)", filename: "bill.pdf.exe", mimeType: "application/pdf", content: new Uint8Array(3) },
      { id: "2", url: "https://user@evil.test/" },
      { id: "3", url: "https://good.test/a" },
    ],
    lines: [{ name: "x", unit: "constructor", quantity: `${"9".repeat(40)}.${"1".repeat(30)}`, vat: { category: "S", rate: "19" } }],
  },
  totals: { lines: [{}], vatBreakdown: [{ category: "constructor", rate: "1" }], due: "-0.00" },
  unmapped: [{ location: "/Q{http://a/b}x[1]/y[2]/@z", value: "<i>", reason: "constructor" as never, term: "toString", attributes: { constructor: "1" } }],
}
check(hostile, "hostile")
const html = render({ result: hostile, name: "x", locale: "en" })
assert.ok(!/<(img|script|i)\b/.test(html))
assert.deepEqual([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((href) => href !== "#viewer-rest"), ["https://good.test/a"])
render({ result: { document: { source: "xml", syntax: "cii" }, invoice: { lines: [] }, totals: { lines: [], vatBreakdown: [] }, unmapped: [] }, name: "empty", locale: "de" })

// What there is to do depends on who owes the money, and a negative allowance has only one sign.
const payment = (typeCode: string, due: string) =>
  textOf(render({
    result: {
      document: { source: "xml", syntax: "cii" },
      invoice: { typeCode, currency: "EUR", payee: { name: "Factor" }, payment: { method: "sepa-direct-debit" }, lines: [{ allowances: [{ amount: "-10" }] }] },
      totals: { lines: [{}], vatBreakdown: [], due },
      unmapped: [],
    },
    name: "x",
    locale: "en",
  }))
for (const [typeCode, due, owes] of [["380", "5", true], ["380", "0.00", false], ["380", "-5", false], ["381", "5", false], ["381", "-5", true]] as const) {
  const page = payment(typeCode, due)
  assert.ok(page.includes("Factor"))
  assert.equal(page.includes(text.en.otherPayee), owes, `${typeCode} ${due}`)
  assert.equal(page.includes(text.en.collected), owes, `${typeCode} ${due}`)
  assert.ok(page.includes("−€10.00") && !page.includes("−−"))
}
assert.deepEqual(hidden, [], "Not shown")
console.log(`Viewer: ${count} invoices, ${seen.size} different fields`)

assert.equal(formats("de").money("1234567.891", "EUR"), "1.234.567,891\u00a0€")
assert.equal(formats("en").money("100.5", "EUR"), "€100.50")
assert.equal(formats("en").money("12345678901234567890.12", "EUR"), "€12,345,678,901,234,567,890.12")
assert.equal(formats("de").money("5", undefined), "5,00")
assert.equal(formats("de").date("2026-12-01"), "1. Dezember 2026")
assert.equal(iban("DE02120300000000202051"), "DE02 1203 0000 0000 2020 51")
assert.equal(formats("de").number("-1.5"), "−1,5")
assert.equal(percentage("2.5", "10.20"), "0.26")
assert.equal(percentage("100", "-100.29"), "-100.29")
assert.equal(percentage("0", "5"), "0.00")

const names: ReadonlyArray<readonly [name: string | undefined, type: string | undefined, safe: string]> = [
  ["Stundenzettel März.pdf", "application/pdf", "Stundenzettel März.pdf"],
  ["bill.pdf.exe", "application/pdf", "bill.pdf.exe.pdf"],
  ["page.html", "text/html", "page.html.bin"],
  ["run.exe", undefined, "run.exe.bin"],
  ["../../etc/passwd", "text/csv", "etc passwd.csv"],
  ["C:\\a\\b.PNG", "image/png; x=1", "C a b.png"],
  ["con.xml", "application/xml", "_con.xml"],
  ["fdp\u202Eexe.pdf", "application/pdf", "fdpexe.pdf"],
  [" .. ", "image/jpeg", "attachment.jpg"],
  [undefined, "constructor", "attachment.bin"],
  ["a\nb.csv", "text/csv", "a b.csv"],
]
for (const [name, type, safe] of names) assert.equal(safeFileName(name, type), safe)
assert.equal(safeFileName("😀".repeat(300), "application/pdf"), `${"😀".repeat(100)}.pdf`)

for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//evil.test", "https://bank.test@evil.test/", "mailto:a@b.test", "text"]) assert.equal(webAddress(bad), undefined)
assert.equal(webAddress(" https://a.test/x "), "https://a.test/x")
assert.deepEqual(withoutInvisible({ a: ["1\u202E2\u0000", { "b\u200F": "x\ny" }] }), { a: ["12", { b: "x\ny" }] })
console.log("Untrusted values: ok")
if (folders.length) console.log([...seen].sort().join(" "))
