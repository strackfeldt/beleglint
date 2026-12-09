import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { XmlDocument, XsdValidator, XmlBufferInputProvider, xmlRegisterInputProvider, XmlValidateError } from "libxml2-wasm"
const [root, entry, ...files] = process.argv.slice(2)
const data: Record<string, Uint8Array> = {}
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith(".xsd")) data["/beleglint-xsd/k1/" + relative(root!, p)] = readFileSync(p) } }
walk(root!)
console.log(Object.keys(data).length, "xsd files")
xmlRegisterInputProvider(new XmlBufferInputProvider(data))
let t = performance.now()
const url = "/beleglint-xsd/k1/" + entry
const xsdDoc = XmlDocument.fromBuffer(data[url]!, { url })
const v = XsdValidator.fromDoc(xsdDoc)
console.log("schema compiled", (performance.now() - t).toFixed(0), "ms")
for (const f of files) {
  t = performance.now()
  const doc = XmlDocument.fromBuffer(readFileSync(f))
  try { v.validate(doc); console.log(f.split("/").pop(), "valid", (performance.now() - t).toFixed(0), "ms") }
  catch (e) { if (e instanceof XmlValidateError) console.log(f.split("/").pop(), "INVALID", e.details.map(d => `${d.line}:${d.message.trim()}`).slice(0, 3)); else throw e }
  doc.dispose()
}
