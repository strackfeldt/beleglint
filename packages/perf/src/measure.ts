// One measurement in a process of its own; prints milliseconds.
//
//   node src/measure.ts <validator> <first|small|large> <invoice.xml>
//   node src/measure.ts <validator> growth <smaller.xml> <larger.xml>
import { readFileSync } from "node:fs"
import { VALIDATORS, type Validator } from "./validators.ts"

const [validator, what, ...files] = process.argv.slice(2) as [Validator, string, string, string?]
const invoices = files.map((f) => new Uint8Array(readFileSync(f!)))

const started = performance.now()
const validate = await VALIDATORS[validator]()
const time = async (invoice: Uint8Array) => {
  const start = performance.now()
  const valid = await validate(invoice)
  const ms = performance.now() - start
  // A wrong answer is not worth comparing, however fast.
  if (!valid) throw new Error(`${validator} rejects a valid invoice`)
  return ms
}
const median = (ms: number[]) => ms.sort((a, b) => a - b)[ms.length >> 1]!
/** The median of up to `n` runs, fewer if they take seconds. */
const repeat = async (invoice: Uint8Array, n: number) => {
  const ms: number[] = []
  const start = performance.now()
  while (ms.length < n && performance.now() - start < 2000) ms.push(await time(invoice))
  return median(ms)
}

const [invoice, larger] = invoices as [Uint8Array, Uint8Array?]
const results: number[] = []
if (what === "first") {
  await time(invoice)
  results.push(performance.now() - started)
} else if (what === "small") {
  await repeat(invoice, 100)
  results.push(await repeat(invoice, 51))
} else if (what === "large") {
  await repeat(invoice, 2)
  results.push(await repeat(invoice, 5))
} else {
  await repeat(invoice, 20)
  await repeat(larger!, 2)
  results.push(await repeat(invoice, 21), await repeat(larger!, 5))
}
console.log(results.join(" "))
process.exit(0)
