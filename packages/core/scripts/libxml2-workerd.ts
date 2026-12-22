// Rolldown plugin: makes libxml2-wasm load on Cloudflare Workers.
//
// libxml2-wasm keeps its WebAssembly binary inside a JavaScript string and compiles it when the
// module loads. Workers forbids compiling WebAssembly at run time; it accepts only .wasm files that
// are uploaded with the script. So we write the binary to libxml2.wasm, cut the string out of the
// loader, and hand over the precompiled module through Emscripten's `instantiateWasm` hook.
//
// Emscripten also generates a small module at run time for every JavaScript callback it registers
// (`addFunction`), one shape per signature. libxml2-callbacks.wasm holds all shapes libxml2-wasm uses.
//
// Every edit checks its target, so a libxml2-wasm upgrade cannot silently break the build.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"

const LOADER = /libxml2-wasm[\\/]lib[\\/]libxml2raw\.mjs$/
const WASM_FILE = "libxml2.wasm"
const CALLBACKS_FILE = "libxml2-callbacks.wasm"

/** Load libxml2-wasm once and record the binary it compiles. */
const captureBinary = async (): Promise<Uint8Array> => {
  const original = WebAssembly.instantiate
  let binary: Uint8Array | undefined
  WebAssembly.instantiate = ((bytes: Uint8Array<ArrayBuffer>, imports: WebAssembly.Imports) => {
    binary = bytes.slice()
    return original(bytes, imports)
  }) as typeof WebAssembly.instantiate
  try {
    await import("libxml2-wasm")
  } finally {
    WebAssembly.instantiate = original
  }
  if (!binary || !WebAssembly.validate(binary as Uint8Array<ArrayBuffer>)) throw new Error("libxml2-workerd: libxml2-wasm did not compile a WebAssembly binary while loading")
  return binary
}
let captured: Promise<Uint8Array> | undefined

const replaceOnce = (source: string, what: string, target: string, replacement: string) => {
  const count = source.split(target).length - 1
  if (count !== 1) throw new Error(`libxml2-workerd: ${what}: target found ${count} times (expected 1). Re-check the patch for this libxml2-wasm version.`)
  return source.replace(target, () => replacement)
}

/** Remove the string literal holding the binary: `pa??=ea('…');return` → `return`. */
const cutBinary = (source: string) => {
  const start = /\w+\?\?=\w+\('/.exec(source)
  if (!start) throw new Error("libxml2-workerd: embedded binary not found")
  let end = start.index + start[0].length
  while (source[end] !== "'") end += source[end] === "\\" ? 2 : 1
  if (end - start.index < 500_000 || source.slice(end, end + 3) !== "');") throw new Error("libxml2-workerd: unexpected layout around the embedded binary")
  return source.slice(0, start.index) + source.slice(end + 3)
}

/** Signatures passed to `addFunction` anywhere in libxml2-wasm, e.g. "iiii" (result, then parameters; all i32). */
const callbackSignatures = (libDir: string): string[] => {
  const out = new Set<string>()
  for (const file of readdirSync(libDir).filter((f) => f.endsWith(".mjs") && f !== "libxml2raw.mjs")) {
    const calls = readFileSync(join(libDir, file), "utf8").split(/\baddFunction\(/).slice(1)
    for (const call of calls) {
      const signature = /'([a-z]+)'\s*\)/.exec(call)?.[1]
      if (!signature || !/^[vi]i*$/.test(signature)) throw new Error(`libxml2-workerd: cannot read a callback signature in ${file}`)
      out.add(signature)
    }
  }
  if (!out.size) throw new Error("libxml2-workerd: no callbacks found")
  return [...out].sort()
}

/** A module that imports one function per signature (`e.<signature>`) and exports it again under the same name. */
const callbacksModule = (signatures: ReadonlyArray<string>): Uint8Array => {
  const I32 = 0x7f
  const name = (s: string) => [s.length, ...new TextEncoder().encode(s)]
  const section = (id: number, items: number[][]) => {
    const body = [items.length, ...items.flat()]
    if (body.length > 127) throw new Error("libxml2-workerd: section too long for a one-byte length")
    return [id, body.length, ...body]
  }
  const params = (s: string) => Array<number>(s.length - 1).fill(I32)
  const bytes = new Uint8Array([
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, signatures.map((s) => [0x60, s.length - 1, ...params(s), ...(s[0] === "v" ? [0] : [1, I32])])), // types
    ...section(2, signatures.map((s, i) => [...name("e"), ...name(s), 0x00, i])), // imports
    ...section(7, signatures.map((s, i) => [...name(s), 0x00, i])), // exports
  ])
  if (!WebAssembly.validate(bytes)) throw new Error("libxml2-workerd: generated an invalid callbacks module")
  return bytes
}

const GENERATED_WRAPPER =
  'c=Uint8Array.of(0,97,115,109,1,0,0,0,1,...ob([1,96,...qb(c.slice(1)),...qb("v"===c[0]?"":c[0])]),2,7,1,1,101,1,102,0,0,7,5,1,1,102,0,0);c=new WebAssembly.Module(c);c=(new WebAssembly.Instance(c,{e:{f:a}})).exports.f;'

export const libxml2Workerd = () => {
  let signatures: string[] = []
  return {
    name: "libxml2-workerd",
    load(id: string) {
      if (!LOADER.test(id)) return null
      signatures = callbackSignatures(dirname(id))
      let code = cutBinary(readFileSync(id, "utf8"))
      // Workers can look like Node (nodejs_compat), but has no file URLs or node:fs for the loader to use.
      code = replaceOnce(code, "Node detection", 'globalThis.process?.versions?.node&&"renderer"!=globalThis.process?.type', "false")
      code = code.replaceAll("import.meta.url", '""')
      code = replaceOnce(code, "callback wrapper", GENERATED_WRAPPER, "c=wrapCallback(c,a);")
      code = replaceOnce(
        code,
        "default export",
        "export default Module;",
        `import wasm from "./${WASM_FILE}";
import callbacks from "./${CALLBACKS_FILE}";
const noop = () => 0;
const wrapCallback = (signature, fn) => {
  const e = Object.fromEntries(${JSON.stringify(signatures)}.map((s) => [s, s === signature ? fn : noop]));
  if (e[signature] !== fn) throw new Error("beleglint: no WebAssembly wrapper for callback signature " + signature);
  return new WebAssembly.Instance(callbacks, { e }).exports[signature];
};
export default () => Module({
  instantiateWasm(imports, done) {
    done(new WebAssembly.Instance(wasm, imports), wasm);
    return {};
  },
});`,
      )
      return { code, moduleType: "js" as const }
    },
    resolveId(id: string) {
      return id === `./${WASM_FILE}` || id === `./${CALLBACKS_FILE}` ? { id, external: true } : null
    },
    async generateBundle(this: { emitFile: (f: { type: "asset"; fileName: string; source: Uint8Array }) => string }) {
      this.emitFile({ type: "asset", fileName: WASM_FILE, source: await (captured ??= captureBinary()) })
      this.emitFile({ type: "asset", fileName: CALLBACKS_FILE, source: callbacksModule(signatures) })
    },
  }
}
