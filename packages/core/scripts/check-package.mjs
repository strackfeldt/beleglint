// Installs the packed packages into an empty project, as a user would, and checks what only shows up
// there: Effect is neither installed nor needed, the types stand alone, and the README example and the command run.
// Build first. Needs network access for the npm install.
import assert from "node:assert/strict"
import { execFile, execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { build } from "esbuild"
import { limits } from "./limits.mjs"

const core = join(import.meta.dirname, "..")
const dir = mkdtempSync(join(tmpdir(), "beleglint-package-"))
const run = (cmd, args, cwd = dir) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
const sizeOf = (path) => (statSync(path).isDirectory() ? readdirSync(path).reduce((n, f) => n + sizeOf(join(path, f)), 0) : statSync(path).size)

try {
  const tarballs = [core, join(core, "../rules")].map((pkg) => {
    const before = new Set(readdirSync(dir))
    run("pnpm", ["pack", "--pack-destination", dir], pkg)
    return "./" + readdirSync(dir).find((f) => f.endsWith(".tgz") && !before.has(f))
  })
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true }))
  run("npm", ["install", "--no-audit", "--no-fund", ...tarballs])

  assert.ok(!existsSync(join(dir, "node_modules/effect")), "effect is installed")
  const mb = sizeOf(join(dir, "node_modules")) / 1e6
  assert.ok(mb < 12, `node_modules is ${mb.toFixed(1)} MB`)

  // Every declaration file the main entry reaches must do without Effect.
  const dist = join(dir, "node_modules/beleglint/dist")
  const seen = new Set()
  const visit = (file) => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(join(dist, file), "utf8")
    assert.doesNotMatch(text, /from ["']effect|import\(["']effect/, `${file} refers to effect`)
    for (const [, dep] of text.matchAll(/from ["']\.\/([^"']+)\.js["']/g)) visit(`${dep}.d.ts`)
  }
  visit("index.d.ts")
  visit("create.d.ts")
  visit("read.d.ts")
  visit("pdf.d.ts")
  visit("peppol.d.ts")

  // Calls of users in TypeScript, against the packed types.
  copyFileSync(join(core, "scripts/consumer.ts"), join(dir, "consumer.mts"))
  run("node", [join(core, "node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--target", "es2022", "--module", "nodenext", "--types", "", "--ignoreConfig", "consumer.mts"])

  // Creating an invoice, as in the README.
  const create = /```js\n([^`]*createInvoice\([^`]*)```/.exec(readFileSync(join(core, "README.md"), "utf8"))?.[1]
  assert.ok(create, "no createInvoice example in README.md")
  writeFileSync(join(dir, "create.mjs"), create)
  assert.equal(run("node", ["create.mjs"]), "1140.00 216.60 1356.60\n")

  // Reading an invoice, as in the README, and without loading what validates one.
  const read = /```js\n([^`]*readInvoice\([^`]*)```/.exec(readFileSync(join(core, "README.md"), "utf8"))?.[1]
  assert.ok(read, "no readInvoice example in README.md")
  writeFileSync(join(dir, "read.mjs"), read)
  copyFileSync(join(core, "test/fixtures/en16931.ubl.xml"), join(dir, "invoice.xml"))
  assert.equal(run("node", ["read.mjs"]), "INV/2026/99 Lieferant e.K. 9319.09\n")
  for (const entry of ["read.js", "workerd/read.js"]) {
    const { metafile } = await build({ absWorkingDir: dist, entryPoints: [entry], bundle: true, splitting: true, format: "esm", write: false, metafile: true, outdir: "out", external: ["node:*", "#*", "*.wasm"], logLevel: "error" })
    const main = Object.values(metafile.outputs).find((o) => o.entryPoint === entry)
    const loaded = main.imports.filter((i) => i.kind === "import-statement" && !i.external).reduce((n, i) => n + metafile.outputs[i.path].bytes, main.bytes)
    // The reader is about 180 kB. With the full XML parser, the smallest part it must not load, it would be over 215 kB.
    assert.ok(loaded < 195_000, `${entry} loads ${loaded} bytes at once`)
  }

  // The quick start of the README, on the valid fixture and with the change the README suggests.
  const example = /```js\n(.*?validate\(.*?)```/s.exec(readFileSync(join(core, "README.md"), "utf8"))?.[1]
  assert.ok(example, "no example in README.md")
  writeFileSync(join(dir, "check.mjs"), example)
  copyFileSync(join(core, "test/fixtures/en16931.ubl.xml"), join(dir, "invoice.xml"))
  assert.match(run("node", ["check.mjs", "invoice.xml"]), /^Valid/)
  const broken = readFileSync(join(dir, "invoice.xml"), "utf8").replace(/(<cbc:PayableAmount[^>]*>)[^<]+/, (_, tag) => `${tag}9999.99`)
  writeFileSync(join(dir, "broken.xml"), broken)
  assert.match(run("node", ["check.mjs", "broken.xml"]), /BR-CO-16/)

  // What is only loaded when it is needed: libxml2, fontoxpath and the full XML parser.
  assert.ok(readdirSync(join(dist, "images")).length > 0, "no images of the rule files")
  const xml = readFileSync(join(dir, "invoice.xml"), "utf8")
  writeFileSync(
    join(dir, "rare.mjs"),
    `import { validate } from "beleglint"
const [bogus, letters, malformed] = JSON.parse(process.argv[2])
console.log((await validate(bogus)).findings[0].ruleId)
console.log((await validate(letters)).complete)
console.log(await validate(malformed).catch((e) => e.name))
`,
  )
  const letters = xml.replace(/(<cbc:PayableAmount[^>]*>)[^<]+/, "$1x")
  const rare = JSON.stringify([xml.replace("<cbc:ID>", "<cbc:Bogus/><cbc:ID>"), letters, xml.slice(0, -5)])
  assert.equal(run("node", ["rare.mjs", rare]), "XSD\nfalse\nbeleglint/InputError\n")

  // The same from a single file, where what is loaded on demand is part of the file.
  const inMemory = `import { readFileSync } from "node:fs"
const read = (path) => readFileSync("node_modules/@beleglint/rules/" + path)
const manifest = JSON.parse(read("manifest.json"))
const paths = [...manifest.ruleSets, ...manifest.publisherRuleSets].flatMap((r) => r.steps.flatMap((s) => (s.kind === "xsd" ? [s.schema, ...s.files] : [s.file, ...s.includes])))
const rules = rulesFromMemory(manifest, Object.fromEntries(paths.map((p) => [p, read("data/" + p)])))`
  writeFileSync(join(dir, "bundled.mjs"), readFileSync(join(dir, "rare.mjs"), "utf8").replace('import { validate } from "beleglint"', `import { createValidator, rulesFromMemory } from "beleglint"
${inMemory}
const { validate } = createValidator({ rules })`))
  for (const platform of ["browser", "node"]) {
    await build({ absWorkingDir: dir, entryPoints: ["bundled.mjs"], bundle: true, format: "esm", platform, external: ["node:*"], outfile: "single.mjs", allowOverwrite: true, logLevel: "error" })
    assert.equal(run("node", ["single.mjs", rare]), "XSD\nfalse\nbeleglint/InputError\n", `bundled for ${platform}`)
  }

  // Limits, each with a document over it as the first one that a process sees.
  copyFileSync(join(core, "scripts/limits.mjs"), join(dir, "limits.mjs"))
  const first = (rules) => `import * as beleglint from "beleglint"
import { outcome } from "./limits.mjs"
${rules}
console.log(await outcome(beleglint, { rules }, process.argv[2], readFileSync("invoice.xml", "utf8")))`
  writeFileSync(join(dir, "limits-installed.mjs"), first(`import { readFileSync } from "node:fs"\nconst rules = undefined`))
  writeFileSync(join(dir, "limits-bundled.mjs"), first(`const { rulesFromMemory } = beleglint\n${inMemory}`))
  await build({ absWorkingDir: dir, entryPoints: ["limits-bundled.mjs"], bundle: true, format: "esm", platform: "browser", external: ["node:*"], outfile: "limits-browser.mjs", logLevel: "error" })
  for (const file of ["limits-installed.mjs", "limits-browser.mjs"])
    await Promise.all(
      Object.entries(limits).map(async ([name, [, expected]]) => {
        const { stdout } = await promisify(execFile)("node", [file, name], { cwd: dir })
        assert.equal(stdout, `${expected}\n`, `${file}: ${name}`)
      }),
    )

  // A ZUGFeRD PDF: created, given another invoice, and checked, also from a single file.
  copyFileSync(join(core, "test/fixtures/xrechnung.cii.xml"), join(dir, "cii.xml"))
  writeFileSync(
    join(dir, "pdf.mjs"),
    `import { readFileSync, writeFileSync } from "node:fs"
import { createInvoicePdf, embedInvoice } from "beleglint/pdf"
const xml = readFileSync("cii.xml")
const { pdf } = await createInvoicePdf(xml, { language: "de" })
const again = await embedInvoice(pdf, xml)
writeFileSync("cii.pdf", again.pdf)
console.log(again.pdfa, again.fileName)
`,
  )
  for (const bundle of [undefined, "browser"]) {
    if (bundle) await build({ absWorkingDir: dir, entryPoints: ["pdf.mjs"], bundle: true, format: "esm", platform: bundle, external: ["node:*"], outfile: "single.mjs", allowOverwrite: true, logLevel: "error" })
    assert.equal(run("node", [bundle ? "single.mjs" : "pdf.mjs"]), "PDF/A-3b xrechnung.xml\n")
    assert.match(run("npx", ["--no", "--", "beleglint", "cii.pdf"]), /^cii\.pdf: valid\n/)
  }

  // Reading a directory with the Peppol rules: only in Node, and nothing of Node is in the other builds.
  writeFileSync(join(dir, "peppol.mjs"), `import { readPeppolRules } from "beleglint/peppol"
console.log(await readPeppolRules("no-rules").catch((e) => e._tag + ": " + e.message))
`)
  assert.equal(run("node", ["peppol.mjs"]), 'beleglint/RuleFileError: "no-rules" does not exist\n')
  for (const conditions of [[], ["workerd"]]) {
    // Without external modules: any of Node would fail the build.
    await build({ absWorkingDir: dir, entryPoints: ["peppol.mjs"], bundle: true, format: "esm", platform: "browser", conditions, outfile: "single.mjs", allowOverwrite: true, logLevel: "error" })
    assert.match(run("node", ["single.mjs"]), /^beleglint\/RuleFileError: readPeppolRules needs Node\.js/)
  }

  // The command, through the link npm made for it.
  const { version } = JSON.parse(readFileSync(join(core, "package.json"), "utf8"))
  assert.equal(run("npx", ["--no", "--", "beleglint", "--version"]), `${version}\n`)
  assert.match(run("npx", ["--no", "--", "beleglint", "invoice.xml"]), /^invoice\.xml: valid\n/)
  assert.throws(
    () => run("npx", ["--no", "--", "beleglint", "broken.xml"]),
    (e) => e.status === 1 && /^broken\.xml: invalid\n[^]*\/rules\/BR-CO-16\n$/.test(e.stdout),
  )

  run("npx", ["--no", "--", "beleglint", "read", "invoice.xml", "-o", "invoice.json"])
  assert.equal(JSON.parse(readFileSync(join(dir, "invoice.json"), "utf8")).invoice.number, "INV/2026/99")
  assert.match(run("npx", ["--no", "--", "beleglint", "convert", "--to", "cii", "--allow-differences", "invoice.xml"]), /CrossIndustryInvoice/)

  run("npx", ["--no", "--", "beleglint", "convert", "--to", "pdf", "--language", "en", "--allow-differences", "invoice.xml", "-o", "drawn.pdf"])
  run("npx", ["--no", "--", "beleglint", "convert", "--to", "pdf", "--pages", "drawn.pdf", "cii.xml", "-o", "embedded.pdf"])
  assert.match(run("npx", ["--no", "--", "beleglint", "embedded.pdf"]), /^embedded\.pdf: valid\n/)

  console.log(`package ok: ${mb.toFixed(1)} MB installed, without effect`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
