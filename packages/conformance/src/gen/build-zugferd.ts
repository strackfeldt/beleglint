// Builds mutated-zugferd/: broken invoices for the ZUGFeRD profiles, to compare in cli.ts.
//
//   1. From the XML Schema: an invoice with every element and attribute that a profile's schema allows,
//      then the same with wrong values, without attributes, and with the elements of one level left
//      out or repeated. This reaches the rules on which elements, attributes and codes are allowed.
//   2. From official samples: every VAT category, then one fault after the other (delete, repeat,
//      wrong value, random mutations). This reaches the business rules.
//
// A change stays only if the invoice is still valid against the XML Schema (otherwise no Schematron rule
// runs), and a file only if it makes an assert hold or fail that no file before it did. So one file has
// many faults. Our engine is only the guide here; the publisher's compiled rules have the say in
// cli.ts. Deterministic; one process per profile. Usage:
//   node --conditions=source src/gen/build-zugferd.ts
import { spawn } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Document, Element } from "slimdom"
import type { RuleSet } from "beleglint"
import { assertKeys, coverageKey, loadManifest, RULES_DIR, runOurs } from "../compare.ts"
import { upstreamInvoices } from "../corpus.ts"
import { PROFILES, ZUGFERD, zugferdCorpus } from "../zugferd.ts"
import { mutateOnce, parse, seeded, serialize } from "./mutate.ts"

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../../mutated-zugferd")
const RANDOM_STEPS = 400
const MAX_BYTES = 40_000
const manifest = loadManifest()
const config = ZUGFERD
const ruleSets = PROFILES.map((p) => manifest.ruleSets.find((r) => r.id === p.id && r.spec === config)!)
const profileOf = (rs: RuleSet) => PROFILES.find((p) => p.id === rs.id)!

const buildProfile = (rs: RuleSet) => {
  const enc = new TextEncoder()
  const dec = new TextDecoder()
  const run = (xml: string) => {
    const coverage = new Map<string, { pass: number; fail: number }>()
    const r = runOurs(enc.encode(xml), config, manifest, { coverage })
    const facts = [...coverage].flatMap(([k, c]) => [...(c.pass ? [`${k}|held`] : []), ...(c.fail ? [`${k}|failed`] : [])])
    return { usable: r.scenario === rs.id && r.schematron.some(Boolean) && r.problems.length === 0, facts }
  }
  const seen = new Set<string>()
  const all = [...assertKeys(manifest, config)].filter((k) => k.startsWith(coverageKey(rs, "")))
  const reach = () => all.filter((k) => seen.has(`${k}|held`) && seen.has(`${k}|failed`)).length
  let files = 0
  const save = (name: string, xml: string, always = false) => {
    const fresh = run(xml).facts.filter((f) => !seen.has(f))
    if (fresh.length === 0 && !always) return
    for (const f of fresh) seen.add(f)
    writeFileSync(join(OUT, `${rs.id}-${String(files++).padStart(2, "0")}-${name}.cii.xml`), xml)
    console.log(`${rs.id} ${name}: ${fresh.length} new, ${xml.length} bytes, reach ${reach()}/${all.length}`)
  }

  const pool = zugferdCorpus(upstreamInvoices(), [profileOf(rs)]).flatMap((i) => {
    const xml = dec.decode(i.bytes)
    const r = run(xml)
    if (!r.usable) return []
    for (const f of r.facts) seen.add(f)
    return !i.name.endsWith("-2.0") && xml.length <= MAX_BYTES ? [{ name: i.name, xml, names: new Set([...xml.matchAll(/<([\w:]+)/g)].map((m) => m[1]!)).size }] : []
  })
  console.log(`${rs.id}: ${pool.length} samples, reach ${reach()}/${all.length}`)

  type Change = (doc: Document) => void
  const elementsOf = (doc: Document) => doc.getElementsByTagName("*") as Element[]
  /** Makes all changes with which the invoice stays usable: all at once, or else each half on its own. */
  const applyAll = (xml: string, changes: ReadonlyArray<Change>): string => {
    if (changes.length === 0) return xml
    const doc = parse(xml)
    for (const c of changes) c(doc)
    const next = serialize(doc)
    if (run(next).usable) return next
    if (changes.length === 1) return xml
    const half = changes.length >> 1
    return applyAll(applyAll(xml, changes.slice(0, half)), changes.slice(half))
  }

  // --- 1. from the XML Schema --------------------------------------------------------------------
  const xsd = rs.steps.find((s) => s.kind === "xsd")!
  const types = new Map<string, Element>()
  const namespaces = new Map<string, string>()
  const targets = new Map<Element, string>()
  for (const f of xsd.files) {
    const schema = parse(readFileSync(join(RULES_DIR, "data", f), "utf8")).documentElement!
    const target = schema.getAttribute("targetNamespace")!
    for (const c of schema.children) if (c.localName.endsWith("Type")) types.set(`{${target}}${c.getAttribute("name")}`, c)
    for (const a of schema.attributes) if (a.prefix === "xmlns") namespaces.set(a.localName, a.value)
    targets.set(schema, target)
  }
  const prefixes = new Map([...namespaces].map(([p, uri]) => [uri, p]))
  const typeOf = (e: Element): Element | undefined => {
    const name = e.getAttribute("type") ?? e.getAttribute("base")
    if (!name) return e.children.find((c) => c.localName.endsWith("Type"))
    const [prefix, local] = name.split(":")
    return types.get(`{${namespaces.get(prefix!)}}${local}`)
  }
  const inside = (e: Element | undefined, name: string): Element[] => (e?.getElementsByTagNameNS("http://www.w3.org/2001/XMLSchema", name) ?? []) as Element[]
  const valueOf = (type: Element | undefined, builtin: string): string => {
    const codes = inside(type, "enumeration")
    if (codes.length) return codes[0]!.getAttribute("value")!
    const base = type ? (inside(type, "extension")[0] ?? inside(type, "restriction")[0]) : undefined
    if (base) return valueOf(typeOf(base), base.getAttribute("base")!)
    return ({ "xs:decimal": "1", "xs:boolean": "true", "xs:base64Binary": "QUJD", "xs:date": "2026-01-02", "xs:dateTime": "2026-01-02T00:00:00" } as Record<string, string>)[builtin] ?? "1"
  }
  const ATTRIBUTES: Record<string, string> = { format: "102", currencyID: "EUR", mimeCode: "application/pdf", unitCode: "C62", schemeID: "0088" }
  const VALUES: Record<string, string> = { DateTimeString: "20260102", DateString: "20260102", InvoiceCurrencyCode: "EUR", CountryID: "DE", CategoryCode: "S", "ExchangedDocument/TypeCode": "380" }
  /** @param required only what the schema requires */
  const write = (decl: Element, parents: ReadonlyArray<string>, indicator: string, required: boolean): string => {
    const local = decl.getAttribute("name")!
    const schema = decl.ownerDocument!.documentElement!
    const tag = `${prefixes.get(targets.get(schema)!)}:${local}`
    // Types that contain themselves end after one round.
    if (parents.filter((p) => p === local).length > 1) return ""
    const type = typeOf(decl)
    const group = type?.children.find((c) => c.localName === "sequence" || c.localName === "choice")
    const attributes = (group ? [] : inside(type, "attribute"))
      .filter((a) => !required || a.getAttribute("use") === "required")
      .map((a) => ` ${a.getAttribute("name")}="${ATTRIBUTES[a.getAttribute("name")!] ?? "1"}"`)
      .join("")
    const path = [...parents, local]
    if (decl.getAttribute("minOccurs") === "0") optional.add(path.join("/"))
    if (type?.localName === "complexType" && type.children.length === 0) return `<${tag}/>`
    if (!group) {
      const text = local === "Indicator" ? indicator : local === "ID" && parents.at(-1) === "GuidelineSpecifiedDocumentContextParameter" ? profileOf(rs).guidelines[0] : local === "TypeCode" && parents.at(-1)!.endsWith("Tax") ? "VAT" : (VALUES[local] ?? VALUES[`${parents.at(-1)}/${local}`] ?? valueOf(type, decl.getAttribute("type") ?? ""))
      return `<${tag}${attributes}>${text.replaceAll("&", "&amp;")}</${tag}>`
    }
    const content = (value: string) =>
      (group.localName === "choice" ? group.children.slice(0, 1) : group.children)
        .filter((c) => !required || (c.getAttribute("minOccurs") ?? "1") !== "0")
        .map((c) => write(c, path, value, required))
        .join("")
    // Rules distinguish allowances from charges, so there is one of each.
    const both = !required && decl.getAttribute("maxOccurs") !== null && decl.getAttribute("maxOccurs") !== "1" && group.children.some((c) => c.getAttribute("name") === "ChargeIndicator")
    return (both ? ["false", "true"] : [indicator]).map((v) => `<${tag}${attributes}>${content(v)}</${tag}>`).join("")
  }
  const rootDecl = inside(parse(readFileSync(join(RULES_DIR, "data", xsd.schema), "utf8")).documentElement!, "element")[0]!
  targets.set(rootDecl.ownerDocument!.documentElement!, namespaces.get("rsm")!)
  const complete = (required: boolean) => write(rootDecl, [], "false", required).replace(/^<rsm:CrossIndustryInvoice/, (t) => `${t} ${["rsm", "ram", "udt", "qdt"].map((p) => `xmlns:${p}="${namespaces.get(p)}"`).join(" ")}`)
  const optional = new Set<string>()
  const depthOf = (e: Element): number => (e.parentElement ? 1 + depthOf(e.parentElement) : 0)

  // Some elements together make a business rule raise an error, and then the reference reports nothing.
  let full = serialize(parse(complete(false)))
  const values = (xml: string) => elementsOf(parse(xml)).filter((e) => e.children.length === 0).length
  const possible = values(full)
  if (!run(full).usable) {
    // The reference must report that error too.
    writeFileSync(join(OUT, `${rs.id}-${String(files++).padStart(2, "0")}-complete.cii.xml`), full)
    // Take whole branches from a usable invoice with the least content upwards.
    const small = pool.toSorted((a, b) => a.xml.length - b.xml.length)[0]!.xml
    const from = parse(full)
    const order = new Map<string, number>()
    const pathOf = (e: Element): string => (e.parentElement ? `${pathOf(e.parentElement)}/${e.localName}` : e.localName)
    elementsOf(from).forEach((e, i) => order.has(pathOf(e)) || order.set(pathOf(e), i))
    const strip = (e: Element, path: string) => {
      for (const c of [...e.children]) optional.has(`${path}/${c.localName}`) ? e.removeChild(c) : strip(c, `${path}/${c.localName}`)
    }
    let xml = small
    for (let depth = 1; depth < 16; depth++) {
      const wanted = [...new Map(elementsOf(from).filter((e) => depthOf(e) === depth).map((e) => [pathOf(e), e])).values()]
      // First with all that is in them. Where that raises an error, with what the schema requires.
      for (const required of [false, true]) xml = applyAll(
        xml,
        wanted.map((e): Change => {
          const path = pathOf(e)
          return (doc) => {
            for (const parent of elementsOf(doc).filter((p) => path === `${pathOf(p)}/${e.localName}`)) {
              const old = parent.children.find((c) => c.localName === e.localName)
              if (old) {
                for (const a of e.attributes) if (!old.hasAttribute(a.name)) old.setAttribute(a.name, a.value)
                continue
              }
              // Both the allowance and the charge, where there are two.
              const copies = e.parentElement!.children.filter((c) => c.localName === e.localName).map((c) => doc.importNode(c, true) as Element)
              if (required) for (const c of copies) strip(c, path)
              const next = parent.children.find((c) => (order.get(pathOf(c)) ?? 0) > order.get(path)!)
              for (const c of copies) parent.insertBefore(c, next ?? null)
              break
            }
          }
        }),
      )
    }
    full = xml
  }
  console.log(`${rs.id}: ${values(full)} of ${possible} values in the largest invoice`)
  save("all", full)
  /** One change for every element; elements keep their number, since the last ones come first. */
  const each = (when: (e: Element) => boolean, change: (e: Element) => void): Change[] => {
    const at = elementsOf(parse(full)).flatMap((e, i) => (when(e) ? [i] : []))
    return at.reverse().map((i) => (doc) => {
      const elements = elementsOf(doc)
      const e = elements[i]
      if (e && e !== doc.documentElement) change(e)
    })
  }
  const leaf = (e: Element) => e.children.length === 0
  for (const wrong of ["ZZZZ", "", "1.23456"]) save(`value-${wrong || "none"}`, applyAll(full, each((e) => leaf(e) && e.localName !== "Indicator", (e) => (e.textContent = wrong))))
  save("attributes-wrong", applyAll(full, each((e) => e.attributes.length > 0, (e) => e.attributes.forEach((a) => (a.value = "ZZZZ")))))
  save("attributes-none", applyAll(full, each((e) => e.attributes.length > 0, (e) => [...e.attributes].forEach((a) => e.removeAttributeNS(a.namespaceURI, a.localName)))))
  // With the same currency twice, two rules are for the same amount, and only the first may fire.
  save("currency", full.replace(/(<ram:(?:Invoice|Tax)CurrencyCode[^>]*>)[^<]*/g, "$1ZZZZ").replace(/currencyID="[^"]*"/g, 'currencyID="ZZZZ"'), true)
  // Every VAT category with values that its rules object to, and with values that they want.
  const CATEGORIES = ["S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B"]
  for (const category of CATEGORIES) {
    const of = (xml: string) => xml.replace(/(<ram:CategoryCode[^>]*>)[^<]*/g, `$1${category}`)
    save(`tax-${category}`, of(full))
    const zero = of(full).replace(/(<ram:(?:RateApplicablePercent|CalculatedAmount|TaxTotalAmount)[^>]*>)[^<]*/g, "$10").replace(/schemeID="[^"]*"/g, 'schemeID="VA"')
    save(`tax-${category}-zero`, zero)
    save(`tax-${category}-reason`, applyAll(zero, [(doc) => elementsOf(doc).filter((e) => e.localName.startsWith("ExemptionReason")).forEach((e) => e.parentNode!.removeChild(e))]))
  }
  for (let depth = 12; depth > 0; depth--) {
    const level = (e: Element) => depthOf(e) === depth
    save(`without-${depth}`, applyAll(full, each(level, (e) => e.parentNode!.removeChild(e))))
    save(`twice-${depth}`, applyAll(full, each(level, (e) => e.parentNode!.insertBefore(e.cloneNode(true), e))))
  }

  // --- 2. from samples ---------------------------------------------------------------------------
  const WRONG = ["", "0", "-1.005", "1.23456", "19", "DE", "VA", "FC"]
  const breaks: ReadonlyArray<(e: Element) => void> = [
    (e) => e.parentNode!.removeChild(e),
    (e) => e.parentNode!.insertBefore(e.cloneNode(true), e),
    ...WRONG.map((v) => (e: Element) => {
      if (leaf(e)) e.textContent = v
    }),
    (e) => [...e.attributes].forEach((a) => (a.value = "FC")),
  ]
  const donors = pool.map((p) => parse(p.xml))
  const rnd = seeded(1)
  const best = pool.toSorted((a, b) => b.names - a.names || a.name.localeCompare(b.name))
  for (const [n, category] of CATEGORIES.entries()) {
    let xml = best[n % Math.min(3, best.length)]!.xml.replace(/(<ram:CategoryCode[^>]*>)[^<]*/g, `$1${category}`)
    const known = new Set(seen)
    const attempt = (change: Change) => {
      const doc = parse(xml)
      change(doc)
      const next = serialize(doc)
      if (next === xml || next.length > MAX_BYTES * 1.5) return
      const r = run(next)
      const fresh = r.usable ? r.facts.filter((f) => !known.has(f)) : []
      if (fresh.length === 0) return
      // A later fault may hide an earlier one, so keep what is there and go on from it.
      const lost = run(xml).facts.filter((f) => !seen.has(f) && !r.facts.includes(f))
      if (lost.length > 0) save(`category-${category}`, xml)
      for (const f of fresh) known.add(f)
      xml = next
    }
    const done = new Set<string>()
    const size = elementsOf(parse(xml)).length
    for (let i = 1; i < size; i++) {
      const path: string[] = []
      for (let e = elementsOf(parse(xml))[i] ?? null; e; e = e.parentElement) path.push(e.localName)
      if (path.length === 0 || done.has(path.join("/"))) continue
      done.add(path.join("/"))
      for (const b of breaks)
        attempt((doc) => {
          const e = elementsOf(doc)[i]
          if (e?.localName === path[0]) b(e!)
        })
    }
    for (let i = 0; i < RANDOM_STEPS; i++)
      attempt((doc) => {
        for (let k = 1 + Math.floor(rnd() * 2); k > 0; k--) mutateOnce(doc, rnd, donors)
      })
    save(`category-${category}`, xml)
  }
  const missing = (what: string) => all.filter((k) => !seen.has(`${k}|${what}`))
  console.log(`${rs.id}: reach ${reach()}/${all.length}; never failed ${missing("failed").length}, never held ${missing("held").length}`)
}

/** Removes files, the largest first, that show nothing the other files and the samples do not. */
const prune = () => {
  const facts = (bytes: Uint8Array) => {
    const coverage = new Map<string, { pass: number; fail: number }>()
    runOurs(bytes, config, manifest, { coverage })
    return [...coverage].flatMap(([k, c]) => [...(c.pass ? [`${k}|held`] : []), ...(c.fail ? [`${k}|failed`] : [])])
  }
  const samples = new Set(zugferdCorpus(upstreamInvoices()).flatMap((i) => facts(i.bytes)))
  const files = readdirSync(OUT).filter((f) => f.endsWith(".xml")).map((name) => ({ name, bytes: readFileSync(join(OUT, name)) }))
  const count = new Map<string, number>()
  const own = new Map(files.map((f) => [f.name, facts(f.bytes).filter((x) => !samples.has(x))]))
  for (const list of own.values()) for (const f of list) count.set(f, (count.get(f) ?? 0) + 1)
  for (const { name } of files.sort((a, b) => b.bytes.length - a.bytes.length || a.name.localeCompare(b.name))) {
    if (/-(complete|currency)\./.test(name) || own.get(name)!.some((f) => count.get(f) === 1)) continue
    for (const f of own.get(name)!) count.set(f, count.get(f)! - 1)
    rmSync(join(OUT, name))
  }
  const kept = readdirSync(OUT).filter((f) => f.endsWith(".xml")).sort()
  writeFileSync(join(OUT, "index.json"), JSON.stringify(kept, null, 1) + "\n")
  console.log(`kept ${kept.length} of ${files.length} files`)
}

const only = process.argv[2]
if (only === "--prune") prune()
else if (only) buildProfile(ruleSets.find((r) => r.id === only)!)
else {
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const codes = await Promise.all(
    ruleSets.map((r) => new Promise<number | null>((done) => spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), r.id], { stdio: "inherit" }).on("exit", done))),
  )
  if (codes.some((c) => c !== 0)) process.exit(1)
  prune()
}
