// The CSV of the page for many invoices holds file names and texts from strangers. No spreadsheet may run them.
import assert from "node:assert/strict"
import { toCsv } from "../src/components/batch/csv.ts"

const cell = (value: string | number, separator: "," | ";" = ";") => toCsv([[value]], separator).replace(/^\uFEFF/, "").replace(/\r\n$/, "")

for (const formula of ["=1+1", "+1", "-1", "@SUM(1)", "\t=1", "\r=1", "  =1", "\u200B=1", "\uFF1D1", '"=1']) assert.match(cell(formula), /^"'/, JSON.stringify(formula))
// Split at the wrong separator, a cell can begin in the middle of a text.
assert.equal(cell("a,=1.xml"), `"a,'=1.xml"`)
assert.equal(cell("a;=1.xml", ","), `"a;'=1.xml"`)
assert.equal(cell('a,"=1.xml'), `"a,'""=1.xml"`)

// Two files may differ only in spaces.
assert.equal(cell(" invoice.xml"), '" invoice.xml"')
assert.equal(cell("invoice .xml "), '"invoice .xml "')
assert.equal(cell("  =1.xml"), `"'  =1.xml"`)

// Ordinary values stay as they are.
assert.equal(cell("2026/RE-0042, Teil 2.xml"), '"2026/RE-0042, Teil 2.xml"')
assert.equal(cell('the "unit"'), '"the ""unit"""')
assert.equal(cell("two\r\nlines"), '"two lines"')
assert.equal(cell(3), "3")
assert.ok(cell("x".repeat(40_000)).length < 32_767)
assert.equal(toCsv([["a", 1], ["b", 2]], ","), '\uFEFF"a",1\r\n"b",2\r\n')
console.log("CSV: ok")
