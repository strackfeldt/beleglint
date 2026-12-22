// Rolldown plugin: makes one module of libxml2-wasm, for programs that are bundled themselves.
//
// The modules of libxml2-wasm import each other in a circle and wait for the WebAssembly. Loaded on
// demand from a single file made by esbuild, that never finishes. In one module there is no circle.
// The largest file, which has the WebAssembly and imports nothing, stays where it is; as it has to
// fit the others, package.json names an exact version of libxml2-wasm.
//
// scripts/check-package.mjs tries the result in a single file made by esbuild.
import { readFileSync } from "node:fs"

const MODULE = /libxml2-wasm[\\/]lib[\\/](?!libxml2raw)\w+\.mjs$/

export const libxml2Bundled = () => {
  let classes = 0
  return {
    name: "libxml2-bundled",
    resolveId: (id: string) => (id === "./libxml2raw.mjs" ? { id: "libxml2-wasm/lib/libxml2raw.mjs", external: true } : null),
    load(id: string) {
      if (!MODULE.test(id)) return null
      // `let A = (() => { … var A = _classThis = class …` is how TypeScript writes a decorated class.
      // terser, which webpack uses, turns the function into a block and then declares A twice.
      const code = readFileSync(id, "utf8").replace(/\bvar (\w+) = (?=_classThis = class\b)/g, (_, name: string) => {
        classes++
        return `let ${name}; ${name} = `
      })
      return { code, moduleType: "js" as const }
    },
    buildEnd(error?: Error) {
      if (!error && classes === 0) throw new Error("libxml2-bundled: no decorated classes found. Re-check for this libxml2-wasm version.")
    },
  }
}
