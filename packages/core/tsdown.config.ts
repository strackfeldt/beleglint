import { defineConfig, type UserConfig } from "tsdown"
import { inlineShipped } from "./scripts/inline-shipped.ts"
import { libxml2Bundled } from "./scripts/libxml2-bundled.ts"
import { libxml2Workerd } from "./scripts/libxml2-workerd.ts"

// Three builds of the same source:
//
//   dist/index.js          Promise API with the used parts of Effect bundled in, so `npm install
//                          beleglint` does not download all of Effect (~88 MB). Rarely needed parts
//                          are chunks of their own, loaded on demand (src/lazy.ts).
//   dist/create.js         Writes invoices. Loads index.js only to validate.
//   dist/read.js           Reads invoices into objects. Loads neither rules nor engine.
//   dist/pdf.js            Writes ZUGFeRD PDFs. Loads neither the rules nor the engine,
//                          so Cloudflare Workers use the same file.
//   dist/peppol.js         Rule sets from OpenPeppol's files, for createValidator.
//   dist/cli.js            The `beleglint` command. Loads index.js only to validate.
//   dist/effect.js         Effect API. Imports the caller's own `effect` (optional peer dependency):
//                          services, layers and errors must come from the caller's copy.
//   dist/workerd/*         Both entries for Cloudflare Workers, which only runs WebAssembly that is
//                          shipped as a .wasm file.
const shared = (name: string) => ({
  name,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  hash: false,
  fixedExtension: false,
  inputOptions: {
    resolve: { mainFields: ["module", "main"] }, // libxml2-wasm has no "exports"
    makeAbsoluteExternalsRelative: false, // keep "./libxml2.wasm" as written
  },
  plugins: [inlineShipped()],
  clean: false, // the builds run in parallel into one directory; the build script empties it first
  // The builds may split off chunks of the same name, so each uses its own prefix.
  outputOptions: { comments: { legal: true, annotation: true, jsdoc: false }, chunkFileNames: `${name}-[name].js`,
    // What the entries share goes into one file: each more costs the first validation about half a millisecond.
    // Not so the types, whose chunks tsdown names itself, what only some validations load, nor what needs Node.
    codeSplitting: { groups: [{ name: "shared", test: /[\\/]core[\\/]src[\\/](?!create|paths|peppol-directory|read[\\/.]|cli|pdf[\\/](?!is-pdf)|.*\.d\.ts)/, minShareCount: 2 }] } },
}) satisfies UserConfig

/** Resolved through package.json "imports" at run time, not at build time. */
const internal = /^#/
/** The package, and a part of it. */
const libxml2 = /^libxml2-wasm(\/|$)/

export default defineConfig([
  {
    ...shared("promise"),
    entry: ["src/index.ts", "src/create.ts", "src/pdf.ts", "src/read.ts", "src/peppol.ts", "src/cli.ts", "src/default-rules-node.ts", "src/default-rules-browser.ts", "src/peppol-files-node.ts", "src/peppol-files-browser.ts"],
    deps: { neverBundle: [internal, /^node:/], alwaysBundle: [/^effect(\/|$)/, libxml2], onlyBundle: ["effect", "libxml2-wasm"], onlyImport: [internal, /^node:/, libxml2] },
    dts: true,
    plugins: [inlineShipped(), libxml2Bundled()],
  },
  {
    ...shared("effect"),
    entry: ["src/effect.ts"],
    deps: { neverBundle: [internal], onlyBundle: [], onlyImport: [internal, libxml2, "effect"] },
    dts: true,
  },
  {
    ...shared("workerd"),
    entry: ["src/index.ts", "src/create.ts", "src/read.ts", "src/peppol.ts"],
    outDir: "dist/workerd",
    deps: { neverBundle: [internal, /\.wasm$/], alwaysBundle: [/^effect(\/|$)/, libxml2], onlyBundle: ["effect", "libxml2-wasm"], onlyImport: [internal, /\.wasm$/] },
    dts: false,
    plugins: [inlineShipped(), libxml2Workerd()],
  },
  {
    ...shared("workerd-effect"),
    entry: ["src/effect.ts"],
    outDir: "dist/workerd",
    deps: { neverBundle: [internal, /\.wasm$/], alwaysBundle: [libxml2], onlyBundle: ["libxml2-wasm"], onlyImport: [internal, /\.wasm$/, "effect"] },
    dts: false,
    plugins: [inlineShipped(), libxml2Workerd()],
  },
])
