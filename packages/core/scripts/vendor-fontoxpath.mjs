// Builds packages/core/vendor/fontoxpath.js: fontoxpath's ESM build with exact numbers and XML's idea of text.
//
// Why: fontoxpath represents xs:decimal and xs:integer as JS doubles, so `0.1 + 0.2 = 0.3` is false and
// 19.0000000000000001 is 19. It also leaves white space, regular expressions and the order of strings
// to JavaScript, which has other rules. KoSIT's validator (Saxon) decides such cases differently, so
// invoices would get findings that they should not have, or none where they should.
//
// How: the places that calculate, compare, cast and take text apart call src/exact.ts instead, which
// src/xpath.ts passes in. packages/conformance/src/expressions.ts compares the result with Saxon.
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

// Each patch: [description, minified target (must occur exactly once), replacement]
//
// In fontoxpath, a value is {type, value} and `v(a, b)` is whether type a is b or derived from it:
// 0 boolean, 1 string, 2 numeric, 3 double, 4 decimal, 5 integer, 6 float, 19 untypedAtomic. `g(x, t)`
// makes a value, `kd(x, t)` casts one. `__bl` is src/exact.ts.
const type = (e) => `(v(${e}.type,5)?5:v(${e}.type,4)?4:v(${e}.type,6)?6:3)`
const numeric = (e) => `{type:${type(e)},value:${e}.value}`
const XPTY = (what) => `Error("XPTY0004: ${what}")`

const patches = [
  // --- Numbers
  ["effective boolean value of a number", `return!isNaN(b)&&0!==b;`, `return __bl.isTrue(b);`],
  ["cast of a number to xs:boolean", `value:0===b||isNaN(b)?wa:va`, `value:__bl.isTrue(b)?va:wa`],
  [
    "cast to xs:decimal",
    `a(6)||a(3)?b=>isNaN(b)||!isFinite(b)?{u:!1,error:Error(\`FOCA0002: Can not cast \${b} to xs:decimal\`)}:Math.abs(b)>Number.MAX_VALUE?{u:!1,error:Error(\`FOAR0002: Can not cast \${b} to xs:decimal, it is out of bounds for JavaScript numbers\`)}:{u:!0,value:g(b,4)}`,
    `a(6)||a(3)?b=>isNaN(b)||!isFinite(b)?{u:!1,error:Error(\`FOCA0002: Can not cast \${b} to xs:decimal\`)}:{u:!0,value:g(__bl.convert(b,3,4),4)}`,
  ],
  ["cast of text to xs:decimal", `const c=parseFloat(b);return!isNaN(c)||isFinite(c)?{u:!0,value:g(c,4)}`, `const c=__bl.readDecimal(b);return void 0!==c?{u:!0,value:g(c,4)}`],
  [
    "cast to xs:double and xs:float",
    `return a(2)?c=>({u:!0,value:c}):a(0)?c=>({u:!0,value:c?1:0}):a(1)||a(19)?c=>{switch(c){case "NaN":return{u:!0,value:NaN};case "INF":case "+INF":return{u:!0,value:Infinity};case "-INF":return{u:!0,value:-Infinity};case "0":case "+0":return{u:!0,value:0};case "-0":return{u:!0,value:-0}}const d=parseFloat(c);return isNaN(d)?{u:!1,error:lc(c,b)}:{u:!0,value:d}}`,
    `const f=a(5)?5:a(4)?4:a(6)?6:3;return a(2)?c=>({u:!0,value:__bl.convert(c,f,b)}):a(0)?c=>({u:!0,value:c?1:0}):a(1)||a(19)?c=>{const d=__bl.readDouble(c);return void 0===d?{u:!1,error:lc(c,b)}:{u:!0,value:__bl.convert(d,3,b)}}`,
  ],
  [
    "cast of a number to xs:integer",
    `const c=Math.trunc(b);return!isFinite(c)||isNaN(c)?{u:!1,error:Error(\`FOCA0002: can not cast \${b} to xs:integer\`)}:Number.isSafeInteger(c)?{u:!0,value:g(c,5)}:{u:!1,error:Error(\`FOAR0002: can not cast \${b} to xs:integer, it is out of bounds for JavaScript numbers.\`)}`,
    `return a(4)?{u:!0,value:g(__bl.convert(b,4,5),5)}:!isFinite(b)?{u:!1,error:Error(\`FOCA0002: can not cast \${b} to xs:integer\`)}:{u:!0,value:g(__bl.convert(b,3,5),5)}`,
  ],
  [
    "cast of text to xs:integer",
    `const c=parseInt(b,10);return isNaN(c)?{u:!1,error:lc(b,5)}:Number.isSafeInteger(c)?{u:!0,value:g(c,5)}:{u:!1,error:Error(\`FOCA0003: can not cast \${b} to xs:integer, it is out of bounds for JavaScript numbers.\`)}`,
    `const c=__bl.readDecimal(b);return void 0===c?{u:!1,error:lc(b,5)}:{u:!0,value:g(c,5)}`,
  ],
  ["cast of xs:decimal to xs:string", `if(a(5)||a(4))return b=>({u:!0,value:(b+"").replace("e","E")});`, `if(a(5)||a(4))return b=>({u:!0,value:__bl.text(b,4)});`],
  [
    "cast of xs:double to xs:string",
    `return b=>isNaN(b)?{u:!0,value:"NaN"}:isFinite(b)?Object.is(b,-0)?{u:!0,value:"-0"}:{u:!0,value:(b+"").replace("e","E").replace("E+","E")}:{u:!0,value:\`\${0>b?"-":""}INF\`}`,
    `{const d=a(6)?6:3;return b=>({u:!0,value:__bl.text(b,d)})}`,
  ],
  ["limits of integer types", `a=c.exec(a+"");`, `a=c.exec(\`\${a}\`);`],
  ["fn:abs", `Dd(e.type,Math.abs(e.value))`, `Dd(e.type,__bl.abs(e))`],
  ["fn:ceiling", `Dd(e.type,Math.ceil(e.value))`, `Dd(e.type,__bl.ceiling(${numeric("e")}))`],
  ["fn:floor", `Dd(e.type,Math.floor(e.value))`, `Dd(e.type,__bl.floor(${numeric("e")}))`],
  [
    "fn:round and fn:round-half-to-even",
    `if(Ud(k.value)<l)return q(k);const n=[5,4,3,6].find(u=>v(k.type,u)),t=kd(k,4);l=Vd(t.value,a,Math.pow(10,l));switch(n)`,
    `const n=${type("k")};l=__bl.round({type:n,value:k.value},l,a);switch(n)`,
  ],
  [
    "fn:format-integer",
    `d=Td.get(e.value);e=a.value;return d?(d=d(e),w.m(g(d,1))):w.m(g(e.toString(),1))`,
    `d=Td.get(e.value);return w.m(g(d?d(a.value):__bl.formatInteger(a.value,e.value),1))`,
  ],
  [
    "binary operators on numbers",
    `return"idivOp"===a?Tg(d,l)[0]:(t,u)=>{const {T:z,U:y}=d(t,u);return g(l(z.value,y.value),n)}`,
    `return(t,u)=>{const {T:z,U:y}=d(t,u);const r=__bl.calculate(a,${numeric("z")},${numeric("y")});return g(r.value,r.type)}`,
  ],
  [
    "unary operators",
    `var d=c[0];if(this.type)return c="+"===this.l?+d.value:-d.value,0===d.type&&(c=Number.NaN),w.m(g(c,this.type.type));if(1<c.length)throw Error("XPTY0004: The operand to a unary operator must be a sequence with a length less than one");return v(d.type,19)?(d=kd(d,3).value,w.m(g("+"===this.l?d:-d,3))):v(d.type,2)?"+"===this.l?w.m(d):w.m(g(-1*d.value,gi[d.type])):w.m(g(Number.NaN,3))`,
    `var d=c[0];if(1<c.length)throw Error("XPTY0004: The operand to a unary operator must be a sequence with a length less than one");const u=v(d.type,19);u&&(d=kd(d,3));if(!v(d.type,2))throw ${XPTY("The operand to a unary operator must be a number")};return"+"===this.l?w.m(u?g(d.value+0,3):d):w.m(g(__bl.negative(${numeric("d")}),gi[d.type]))`,
  ],
  ["integer literals", `c=g(parseInt(a,10),b.type)`, `c=g(__bl.readDecimal(a),b.type)`],
  ["decimal and double literals", `case 4:case 3:c=g(parseFloat(a),b.type)`, `case 4:c=g(__bl.readDecimal(a),b.type);break;case 3:c=g(parseFloat(a),b.type)`],
  ["types in fn:sum", `a=Xq(d.N());a=Oi(a);if(!a)throw Error("FORG0006: Incompatible types to be converted to a common type");if(!a.every(f=>v(f.type,2)))`, `a=Xq(d.N());if(!a.every(f=>v(f.type,2)))`],
  ["types in fn:avg", `a=Xq(d.N());a=Oi(a);if(!a)throw Error("FORG0006: Incompatible types to be converted to a common type");if(!a.every(e=>v(e.type,2)))`, `a=Xq(d.N());if(!a.every(e=>v(e.type,2)))`],
  [
    "fn:sum",
    `b=a.reduce((f,h)=>f+h.value,0);return a.every(f=>v(f.type,5))?w.m(g(b,5)):a.every(f=>v(f.type,3))?w.m(g(b,3)):a.every(f=>v(f.type,4))?w.m(g(b,4)):w.m(g(b,6))`,
    `b=a.slice(1).reduce((f,h)=>__bl.calculate("addOp",f,${numeric("h")}),${numeric("a[0]")});return w.m(g(b.value,b.type))`,
  ],
  [
    "fn:avg",
    `b=a.reduce((e,f)=>e+f.value,0)/a.length;return a.every(e=>v(e.type,5)||v(e.type,3))?w.m(g(b,3)):a.every(e=>v(e.type,4))?w.m(g(b,4)):w.m(g(b,6))`,
    `b=__bl.calculate("divOp",a.slice(1).reduce((e,f)=>__bl.calculate("addOp",e,${numeric("f")}),${numeric("a[0]")}),{type:5,value:a.length});return w.m(g(b.value,b.type))`,
  ],
  ["untyped argument of a function on numbers", `if(v(a.type,19)){c=kd(a,b.type);`, `if(v(a.type,19)){c=kd(a,2===b.type?3:b.type);`],
  // --- Comparisons
  ["general comparison of an untyped value with a number", `let t=e[l],u=void 0,z=void 0;`, `let t=e[l],u=void 0,z=void 0;if(v(f.type,19)&&v(t.type,2)||v(f.type,2)&&v(t.type,19)){if(__bl.compareUntyped(a,__blt(f),__blt(t)))return!0;continue}`],
  ["keys of maps", `return isNaN(a.value)&&isNaN(b.value)?!0:a.value===b.value;`, `return a.value!==a.value&&b.value!==b.value?!0:__bl.same(${numeric("a")},${numeric("b")});`],
  [
    "equality of items",
    `if((v(a.type,4)||v(a.type,6))&&(v(b.type,4)||v(b.type,6))){var c=kd(a,6),d=kd(b,6);return c.value===d.value||isNaN(a.value)&&isNaN(b.value)}return(v(a.type,4)||v(a.type,6)||v(a.type,3))&&(v(b.type,4)||v(b.type,6)||v(b.type,3))?(c=kd(a,3),d=kd(b,3),c.value===d.value||isNaN(a.value)&&isNaN(b.value)):`,
    `return v(a.type,2)&&v(b.type,2)?a.value!==a.value&&b.value!==b.value||__bl.same(${numeric("a")},${numeric("b")}):`,
  ],
  ["eq", `return e.value===f.value};`, `return v(e.type,2)?__bl.equal(${numeric("e")},${numeric("f")}):e.value===f.value};`],
  ["ne", `return e.value!==f.value};`, `return v(e.type,2)?!__bl.equal(${numeric("e")},${numeric("f")}):e.value!==f.value};`],
  ["lt", `return e.value<f.value};`, `return 0>__bl.order(__blt(e),__blt(f))};`],
  ["le", `return e.value<=f.value};`, `return 0>=__bl.order(__blt(e),__blt(f))};`],
  ["gt", `return e.value>f.value};`, `return 0<__bl.order(__blt(e),__blt(f))};`],
  ["ge", `return e.value>=f.value}}}`, `return 0<=__bl.order(__blt(e),__blt(f))}}}`],
  [
    "fn:max",
    `a=Yq(d.N());return w.m(a.reduce((e,f)=>e.value<f.value?f:e))`,
    `return w.m(Yq(d.N()).reduce((e,f)=>ui("ltOp",e.type,f.type)(e,f,a)?f:e))`,
  ],
  [
    "fn:min",
    `a=Yq(d.N());return w.m(a.reduce((e,f)=>e.value>f.value?f:e))`,
    `return w.m(Yq(d.N()).reduce((e,f)=>ui("gtOp",e.type,f.type)(e,f,a)?f:e))`,
  ],
  ["NaN in fn:max and fn:min", `if(a.some(b=>Number.isNaN(b.value)))`, `if(a.some(b=>b.value!==b.value))`],
  ["fn:sort of text", `Jf(e[0].type)?d[0].value<e[0].value:`, `Jf(e[0].type)?0>__bl.compareText(d[0].value,e[0].value):`],
  ["order by, empty least", `if(isNaN(da.value)&&null!==U&&!isNaN(U.value))`, `if(da.value!==da.value&&null!==U&&U.value===U.value)`],
  ["order by, empty greatest", `if(isNaN(U.value)&&null!==da&&!isNaN(da.value))`, `if(U.value!==U.value&&null!==da&&da.value===da.value)`],
  // --- Text
  ["fn:upper-case", `g(e.value.toUpperCase(),1))}`, `g(__bl.upperCase(e.value),1))}`],
  ["fn:lower-case", `g(e.value.toLowerCase(),1))}`, `g(__bl.lowerCase(e.value),1))}`],
  ["fn:matches", `k=(0,Cd.compile)(h,{language:"xpath"})`, `k=__bl.matcher(h,m=>(0,Cd.compile)(m,{language:"xpath"}))`],
  ["fn:index-of", `ui("eqOp",h.type,f.type)(h,f,a)?g(k+1,5)`, `__bls(h,f,()=>ui("eqOp",h.type,f.type)(h,f,a))?g(k+1,5)`],
  ["fn:compare", `return a>e?w.m(g(1,5)):a<e?w.m(g(-1,5)):w.m(g(0,5))`, `return w.m(g(__bl.compareText(a,e),5))`],
  ["fn:normalize-space", `a=d.first().value.trim();return w.m(g(a.replace(/\\s+/g," "),1))`, `return w.m(g(__bl.normalizeSpace(d.first().value),1))`],
  [
    "fn:tokenize",
    `e=ge(e);e.lastIndex=0;b=[];c=e.exec(a);for(d=0;c;)b.push(a.slice(d,c.index)),d=e.lastIndex,c=e.exec(a);b.push(a.slice(d));return w.create(b.map(f=>g(f,1)))`,
    `return w.create(__bl.tokenize(a,e).map(f=>g(f,1)))`,
  ],
  [
    "fn:replace",
    `if(l.includes("$0"))throw Error("Using $0 in fn:replace to replace substrings with full matches is not supported.");l=l.split(/((?:\\$\\$)|(?:\\\\\\$)|(?:\\\\\\\\))/).map(n=>{switch(n){case "\\\\$":return"$$";case "\\\\\\\\":return"\\\\";case "$$":throw Error('FORX0004: invalid replacement: "$$"');default:return n}}).join("");k=ge(k);h=h.replace(k,l);return w.m(g(h,1))`,
    `return w.m(g(__bl.replace(h,k,l),1))`,
  ],
  [
    "fn:substring",
    `g(Array.from(n.value).slice(Math.max(t.value-1,0),f?t.value+u.value-1:void 0).join(""),1)`,
    `g(__bl.substring(n.value,t.value,f?u.value:void 0),1)`,
  ],
  ["fn:string-to-codepoints", `e=e?e.value.split(""):[];return 0===e.length`, `e=e?Array.from(e.value):[];return 0===e.length`],
  // --- Dates that no calendar has
  [
    "xs:dateTime",
    `[9,function(a){return/^`,
    `[9,function(a){return __bl.isDay(a)&&/^`,
  ],
  [
    // Date.UTC takes the years 0 to 99 for 1900 to 1999.
    "years before 100",
    `return new Date(Date.UTC(a.v,a.h-1,a.o,a.l-b.getHours(),a.s-b.getMinutes(),a.D,1E3*a.ma))`,
    `const c=new Date(0);c.setUTCFullYear(a.v,a.h-1,a.o);c.setUTCHours(a.l-b.getHours(),a.s-b.getMinutes(),a.D,__bl.milliseconds(a.ma));return c`,
  ],
  ["fractions of a second", `l=b[8]?parseFloat(b[8]):0`, `l=b[8]?__bl.fraction(b[8]):0`],
  ["difference of dates", `a=(Nb(a,c).getTime()-Nb(b,c).getTime())/1E3;return new zb(a)`, `__bl.isWhole(a.ma,b.ma);a=(Nb(a,c).getTime()-Nb(b,c).getTime())/1E3;return new zb(a)`],
  ["xs:date", `[7,function(a){return/^`, `[7,function(a){return __bl.isDay(a)&&/^`],
  ["xs:gMonthDay", `[13,function(a){return/^`, `[13,function(a){return __bl.isDay(a)&&/^`],
  // --- Bytes
  ["cast of xs:base64Binary to xs:hexBinary", `c+=Number(b.charCodeAt(d)).toString(16)`, `c+=Number(b.charCodeAt(d)).toString(16).padStart(2,"0")`],
  ["cast of text to xs:hexBinary", `a(1)||a(19)?b=>({u:!0,value:g(b,22)})`, `a(1)||a(19)?b=>({u:!0,value:g(b.toUpperCase(),22)})`],
  [
    // Bundlers for the browser (Turbopack) reduce the test to `window`, which a Web Worker lacks.
    "global object without window",
    `call(typeof window === 'undefined' ? undefined : window`,
    `call(globalThis`,
  ],
]
for (const [what, target, replacement] of patches) {
  // The minifier breaks long lines anywhere.
  const pattern = new RegExp([...target].map((c) => c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("\n?"), "g")
  const count = [...src.matchAll(pattern)].length
  if (count !== 1) throw new Error(`vendor-fontoxpath: patch "${what}": target found ${count} times (expected 1)`)
  src = src.replace(pattern, () => replacement)
}

// All types with a date or time except xs:dateTime, which is the first one: like Saxon, also with a zone up to 14:59.
let zones = 0
src = src.replace(/\|14\n?:\n?0\n?0\)\)\?\$\//g, (zone) => (zones++ ? "|14:[0-5][0-9]))?$/" : zone))
if (zones !== 8) throw new Error(`vendor-fontoxpath: ${zones} types with a time zone (expected 8)`)

const helper = `
/** Whether fn:index-of finds a value: text is no number, and to compare the two is no error. */
const __bls = (h, f, equal) => {
  const text = (e) => v(e.type,1) || v(e.type,19) || v(e.type,20);
  if (v(h.type,2) !== v(f.type,2)) return !1;
  return text(h) || text(f) ? text(h) && text(f) && h.value === f.value : equal();
};
const __blt = (e) => v(e.type,2) ? ${numeric("e")} : e;
`
const anchor = "const fontoxpath = (function (xspattern, prsc) {"
if (!src.includes(anchor)) throw new Error("vendor-fontoxpath: module anchor not found")
src = src.replace(anchor, "let __bl;\n" + anchor + helper) + "\n/** Set what the patched places call. */\nexport const useExact = (x) => { __bl = x };\n"

const out = join(here, "../vendor")
mkdirSync(out, { recursive: true })
writeFileSync(
  join(out, "fontoxpath.js"),
  `/*! fontoxpath ${pkg.version} (MIT, https://github.com/FontoXML/fontoxpath) — patched by beleglint for exact numbers and XML white space. See LICENSE.fontoxpath */\n` + src,
)
copyFileSync(join(pkgDir, "dist/fontoxpath.d.ts"), join(out, "fontoxpath-types.d.ts"))
writeFileSync(
  join(out, "fontoxpath.d.ts"),
  'import * as fontoxpath from "./fontoxpath-types.js"\nexport * from "./fontoxpath-types.js"\n/** Set what the patched places call: src/exact.ts. */\nexport declare const useExact: (exact: object) => void\ndeclare const mod: typeof fontoxpath\nexport default mod\n',
)
copyFileSync(join(pkgDir, "LICENSE.md"), join(out, "LICENSE.fontoxpath"))
console.log(`vendor-fontoxpath: wrote vendor/fontoxpath.js (fontoxpath ${pkg.version}, ${patches.length} patches applied)`)
