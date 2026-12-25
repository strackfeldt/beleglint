// Builds packages/core/vendor/fontoxpath.js: fontoxpath's ESM build with exact xs:decimal arithmetic.
//
// Why: fontoxpath represents xs:decimal as a JS double, so `0.1 + 0.2 = 0.3` is false. EN 16931
// rules compare sums of amounts, so plain doubles produce false BR-CO-* errors on real invoices.
//
// How: when both operands are decimal/integer and the result type is xs:decimal, we compute +, -, *
// and div exactly (BigInt on the shortest round-trip decimal string of each operand) and return the
// double nearest to the exact result. Values with more than ~15 significant digits are still
// approximated; invoices don't have those.
//
// The patch is a string replacement on the minified dist and fails loudly if the target changes,
// so a fontoxpath upgrade can never silently drop it. fontoxpath is MIT (licence kept in the output).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const pkgDir = dirname(require.resolve("fontoxpath/package.json"))
const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"))
const EXPECTED_VERSION = "3.34.0"
if (pkg.version !== EXPECTED_VERSION) {
  throw new Error(`vendor-fontoxpath: patch targets fontoxpath ${EXPECTED_VERSION}, found ${pkg.version}. Re-check the patch target.`)
}

let src = readFileSync(join(pkgDir, "dist/fontoxpath.esm.js"), "utf8")

const helper = `
const __blPad = (n, picture) => (/^\\d+$/.test(picture) ? (n < 0 ? "-" : "") + String(Math.abs(n)).padStart(picture.length, "0") : String(n));
const __blDec = (() => {
  const parts = (x) => {
    const m = /^(-?)(\\d+)(?:\\.(\\d+))?(?:e([+-]\\d+))?$/.exec(String(x));
    if (!m) return null;
    const frac = m[3] || "", exp = Number(m[4] || 0);
    let d = BigInt(m[1] + m[2] + frac), s = frac.length - exp;
    if (s < 0) { d *= 10n ** BigInt(-s); s = 0; }
    return [d, s];
  };
  const num = (d, s) => {
    const neg = d < 0n;
    let t = (neg ? -d : d).toString().padStart(s + 1, "0");
    t = s === 0 ? t : t.slice(0, t.length - s) + "." + t.slice(t.length - s);
    return parseFloat((neg ? "-" : "") + t);
  };
  const align = (a, b) => (a[1] === b[1] ? [a[0], b[0], a[1]] : a[1] > b[1] ? [a[0], b[0] * 10n ** BigInt(a[1] - b[1]), a[1]] : [a[0] * 10n ** BigInt(b[1] - a[1]), b[0], b[1]]);
  // globalThis.__beleglintFault: calibration hook of the conformance harness (deliberately broken engine).
  const wrap = (fallback, f) => (x, y) => {
    if (globalThis.__beleglintFault === "float-decimals") return fallback(x, y);
    const a = parts(x), b = parts(y);
    return a && b ? f(a, b) : fallback(x, y);
  };
  const DIV_SCALE = 24;
  return {
    addOp: wrap((x, y) => x + y, (a, b) => { const [p, q, s] = align(a, b); return num(p + q, s); }),
    subtractOp: wrap((x, y) => x - y, (a, b) => { const [p, q, s] = align(a, b); return num(p - q, s); }),
    multiplyOp: wrap((x, y) => x * y, (a, b) => num(a[0] * b[0], a[1] + b[1])),
    divOp: wrap((x, y) => x / y, (a, b) => {
      if (b[0] === 0n) throw Error("FOAR0001: Division by 0");
      return num((a[0] * 10n ** BigInt(DIV_SCALE + b[1])) / (b[0] * 10n ** BigInt(a[1])), DIV_SCALE);
    }),
  };
})();
`

// Each patch: [description, minified target (must occur exactly once), replacement]
const patches = [
  [
    "binary +, -, *, div on xs:decimal",
    `return"idivOp"===a?Tg(d,l)[0]:(t,u)=>{const {T:z,U:y}=d(t,u);return g(l(z.value,y.value),n)}`,
    `return"idivOp"===a?Tg(d,l)[0]:(t,u)=>{const {T:z,U:y}=d(t,u);return g((4===n&&__blDec[a]||l)(z.value,y.value),n)}`,
  ],
  [
    "fn:sum over xs:decimal",
    `b=a.reduce((f,h)=>f+h.value,0);return a.every(f=>v(f.type,5))`,
    `b=a.every(f=>v(f.type,4))?a.reduce((f,h)=>__blDec.addOp(f,h.value),0):a.reduce((f,h)=>f+h.value,0);return a.every(f=>v(f.type,5))`,
  ],
  [
    "fn:avg over xs:decimal",
    `b=a.reduce((e,f)=>e+f.value,0)/a.length;`,
    `b=a.every(e=>v(e.type,4))?__blDec.divOp(a.reduce((e,f)=>__blDec.addOp(e,f.value),0),a.length):a.reduce((e,f)=>e+f.value,0)/a.length;`,
  ],
  [
    // It ignores pictures like '00', which rules use for check digits with a leading zero.
    "leading zeros of fn:format-integer",
    `d=Td.get(e.value);e=a.value;return d?(d=d(e),w.m(g(d,1))):w.m(g(e.toString(),1))`,
    `d=Td.get(e.value);b=e.value;e=a.value;return d?(d=d(e),w.m(g(d,1))):w.m(g(__blPad(e,b),1))`,
  ],
  [
    // Bundlers for the browser (Turbopack) reduce the test to `window`, which a Web Worker lacks.
    "global object without window",
    `call(typeof window === 'undefined' ? undefined : window`,
    `call(globalThis`,
  ],
]
for (const [what, target, replacement] of patches) {
  const count = src.split(target).length - 1
  if (count !== 1) throw new Error(`vendor-fontoxpath: patch "${what}": target found ${count} times (expected 1)`)
  src = src.replace(target, () => replacement)
}

const anchor = "const fontoxpath = (function (xspattern, prsc) {"
if (!src.includes(anchor)) throw new Error("vendor-fontoxpath: module anchor not found")
src = src.replace(anchor, anchor + helper)

const out = join(here, "../vendor")
mkdirSync(out, { recursive: true })
writeFileSync(
  join(out, "fontoxpath.js"),
  `/*! fontoxpath ${pkg.version} (MIT, https://github.com/FontoXML/fontoxpath) — patched by beleglint for exact xs:decimal arithmetic. See LICENSE.fontoxpath */\n` + src,
)
copyFileSync(join(pkgDir, "dist/fontoxpath.d.ts"), join(out, "fontoxpath-types.d.ts"))
writeFileSync(
  join(out, "fontoxpath.d.ts"),
  'import * as fontoxpath from "./fontoxpath-types.js"\nexport * from "./fontoxpath-types.js"\ndeclare const mod: typeof fontoxpath\nexport default mod\n',
)
copyFileSync(join(pkgDir, "LICENSE.md"), join(out, "LICENSE.fontoxpath"))
console.log(`vendor-fontoxpath: wrote vendor/fontoxpath.js (fontoxpath ${pkg.version}, decimal patch applied)`)
