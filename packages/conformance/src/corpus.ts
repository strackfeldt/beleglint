// The comparison corpus: upstream samples and test suites, plus "retargeted" variants of each
// invoice (its specification identifier set to every KoSIT scenario of its syntax), so every
// invoice is checked by EN 16931 *and* XRechnung (standard, extension, CVD) rules.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import type { RuleSet } from "beleglint"
import { createInvoice } from "beleglint/create"
import { full, minimal, peppol, peppolFull, randomCoreInvoice, randomExtendedInvoice, randomInvoice, randomPeppolInvoice } from "../../core/test/helpers/invoices.ts"

export const CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../corpus")

export interface CorpusItem {
  /** Stable name, e.g. "xrechnung-testsuite/standard/01.01a-INVOICE_ubl.xml" or "…#xrechnung_3.0". */
  readonly name: string
  readonly origin: "upstream" | "retargeted" | "generated" | "mutated" | "targeted" | "created" | "unusual" | "malformed" | "names" | "identifiers"
  readonly bytes: Uint8Array
}

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f)
    return statSync(p).isDirectory() ? walk(p) : f.toLowerCase().endsWith(".xml") ? [p] : []
  })

const enc = new TextEncoder()
const dec = new TextDecoder()

const ZUGFERD_DIR = join(CORPUS_DIR, "zugferd")
/** The official ZUGFeRD samples, which are compared with the publisher's rules and not with KoSIT. */
export const zugferdSamples = (): CorpusItem[] =>
  walk(ZUGFERD_DIR)
    .sort()
    .map((p) => ({ name: relative(CORPUS_DIR, p), origin: "upstream" as const, bytes: readFileSync(p) }))

/** Upstream invoices: the XRechnung test suite, EN 16931 examples and test files (not the unit-test sets). */
export const upstreamInvoices = (): CorpusItem[] =>
  walk(CORPUS_DIR)
    .filter((p) => !p.startsWith(ZUGFERD_DIR) && !/\/test\/(Invoice|CreditNote)-unit-UBL\//.test(p) && !/\/test\/cii\//.test(p))
    .map((p) => ({ name: relative(CORPUS_DIR, p), origin: "upstream" as const, bytes: readFileSync(p) }))
    .filter((i) => /<(\w+:)?(Invoice|CreditNote|CrossIndustryInvoice)\b/.test(dec.decode(i.bytes.subarray(0, 4000))))

/** Specification identifiers that KoSIT scenarios match on, per syntax (read from the match XPaths). */
export const scenarioIds = (ruleSets: ReadonlyArray<RuleSet>): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>()
  for (const rs of ruleSets) {
    if (rs.origin.kind !== "kosit-scenario") continue
    const id = /'(urn:[^']+)'/.exec(rs.match.xpath)?.[1]
    if (!id) continue
    const syn = rs.syntax === "cii" ? "cii" : "ubl"
    out.set(syn, (out.get(syn) ?? new Set()).add(id))
  }
  return out
}

/** The same for each root element: not all scenarios exist for credit notes, and a document without one is not checked at all. */
export const scenarioIdsByRoot = (ruleSets: ReadonlyArray<RuleSet>): Map<string, Set<string>> =>
  new Map([...new Set(ruleSets.map((rs) => rs.syntax))].map((root) => [root, new Set([...scenarioIds(ruleSets.filter((rs) => rs.syntax === root)).values()].flatMap((ids) => [...ids]))]))

const UBL_ID = /(<(?:\w+:)?CustomizationID(?:\s[^>]*)?>)([^<]*)(<\/(?:\w+:)?CustomizationID>)/
const CII_ID = /(<(?:\w+:)?GuidelineSpecifiedDocumentContextParameter\b[^>]*>\s*<(?:\w+:)?ID(?:\s[^>]*)?>)([^<]*)(<\/(?:\w+:)?ID>)/

export const syntaxOfText = (text: string): "ubl" | "cii" | undefined =>
  /<(\w+:)?CrossIndustryInvoice\b/.test(text) ? "cii" : /<(\w+:)?(Invoice|CreditNote)\b/.test(text) ? "ubl" : undefined

/** Set the specification identifier (CustomizationID / guideline ID). Undefined if not present. */
export const retarget = (bytes: Uint8Array, specId: string): Uint8Array | undefined => {
  const text = dec.decode(bytes)
  const re = syntaxOfText(text) === "cii" ? CII_ID : UBL_ID
  if (!re.test(text)) return undefined
  return enc.encode(text.replace(re, (_m, a: string, _old: string, c: string) => a + specId + c))
}

/** Short unique label for a specification identifier. */
export const variantLabel = (id: string) =>
  id === "urn:cen.eu:en16931:2017"
    ? "en16931"
    : id.includes("extension")
      ? "xrechnung-extension"
      : id.includes("cvd")
        ? "xrechnung-cvd"
        : id.includes("xrechnung")
          ? "xrechnung"
          : id.replace(/[^a-z0-9]+/gi, "_")

export const retargetedVariants = (items: ReadonlyArray<CorpusItem>, ruleSets: ReadonlyArray<RuleSet>): CorpusItem[] => {
  const ids = scenarioIds(ruleSets)
  const out: CorpusItem[] = []
  for (const item of items) {
    const text = dec.decode(item.bytes)
    const syn = syntaxOfText(text)
    if (!syn) continue
    const current = (syn === "cii" ? CII_ID : UBL_ID).exec(text)?.[2]?.trim()
    for (const id of ids.get(syn) ?? []) {
      if (id === current) continue
      const b = retarget(item.bytes, id)
      if (b) out.push({ name: `${item.name}#${variantLabel(id)}`, origin: "retargeted", bytes: b })
    }
  }
  return out
}

/** Invoices written by createInvoice from random input, `count` for each profile and syntax. All must be accepted, also by KoSIT. */
export const createdInvoices = async (count: number): Promise<CorpusItem[]> => {
  const items: CorpusItem[] = []
  for (let seed = 1; seed <= count; seed++)
    for (const syntax of ["ubl", "cii"] as const) {
      const name = `created/${String(seed).padStart(4, "0")}`
      const { xml } = await createInvoice(randomInvoice(seed, syntax), { syntax, validate: false })
      const core = await createInvoice(randomCoreInvoice(seed, syntax), { syntax, profile: "en16931", validate: false })
      items.push({ name: `${name}.${syntax}.xml`, origin: "created", bytes: enc.encode(xml) }, { name: `${name}.en16931.${syntax}.xml`, origin: "created", bytes: enc.encode(core.xml) })
    }
  return items
}

/** The same for the ZUGFeRD profile EXTENDED, which KoSIT has no rules for: `count` that EN 16931 can hold, too, and `count` with what only EXTENDED has. */
export const createdExtendedInvoices = async (count: number): Promise<CorpusItem[]> =>
  Promise.all(
    [minimal, full, ...Array.from({ length: count }, (_, i) => randomCoreInvoice(i + 1, "cii")), ...Array.from({ length: count }, (_, i) => randomExtendedInvoice(i + 1))].map(async (input, i): Promise<CorpusItem> => {
      const { xml } = await createInvoice<"extended">(input, { syntax: "cii", profile: "extended", validate: false })
      return { name: `created/${String(i).padStart(4, "0")}.extended.cii.xml`, origin: "created", bytes: enc.encode(xml) }
    }),
  )

/** Peppol invoices written by createInvoice: the smallest, those with every field, and `count` from random input. All must be accepted. */
export const createdPeppolInvoices = async (count: number): Promise<CorpusItem[]> => {
  const inputs = [peppol, peppolFull, { ...peppolFull, typeCode: "381" as const }, ...Array.from({ length: count }, (_, i) => randomPeppolInvoice(i + 1))]
  return Promise.all(
    inputs.map(async (input, i): Promise<CorpusItem> => {
      const { xml } = await createInvoice(input, { syntax: "ubl", profile: "peppol", validate: false })
      return { name: `created/${String(i).padStart(4, "0")}.${input.seller.address.country}.peppol.ubl.xml`, origin: "created", bytes: enc.encode(xml) }
    }),
  )
}

const party = (name: string) => ({
  name,
  vatId: "DE123456789",
  address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" },
  electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
  contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
})
/** What can be wrong with one of many VAT rates or lines. */
const RATE_FAULTS: Readonly<Record<string, (xml: string) => string>> = {
  valid: (xml) => xml,
  "taxable-amount": (xml) => nth(xml, /(<(?:cbc:TaxableAmount|ram:BasisAmount)\b[^>]*>)[^<]*/g, 7, "$11.00"),
  "line-amount": (xml) => nth(xml, /(<(?:cbc:LineExtensionAmount|ram:LineTotalAmount)\b[^>]*>)[^<]*/g, 20, "$11.00"),
  "rate-differs": (xml) => nth(xml, /(<(?:cbc:Percent|ram:RateApplicablePercent)>)[^<]*/g, 30, "$199"),
  "rate-missing": (xml) => nth(xml, /<(cbc:Percent|ram:RateApplicablePercent)>[^<]*<\/\1>/g, 30, ""),
  "rate-unreadable": (xml) => nth(xml, /(<(?:cbc:Percent|ram:RateApplicablePercent)>)[^<]*/g, 30, "$1x"),
  "rate-very-long": (xml) => nth(xml, /(<(?:cbc:Percent|ram:RateApplicablePercent)>[^<]*)/g, 30, "$1.0000000000000000000000001"),
  "rates-written-differently": (xml) => xml.replace(/(<(?:cbc:Percent|ram:RateApplicablePercent)>)(\d+)(?=<)/g, (_, tag: string, rate: string) => `${tag}${+rate % 2 ? ` 0${rate}.00 ` : `+${rate}.`}`),
}
const nth = (xml: string, pattern: RegExp, n: number, by: string) => {
  let i = 0
  return xml.replace(pattern, (match) => (++i === n ? match.replace(new RegExp(pattern.source), by) : match))
}
/** What can be wrong with one of many exemption reasons, which only the profile EXTENDED compares as well. */
const REASON_FAULTS: Readonly<Record<string, (xml: string) => string>> = {
  valid: (xml) => xml,
  "reason-differs": (xml) => nth(xml, /(<ram:ExemptionReason>)[^<]*/g, 30, "$1Other"),
  "reason-missing": (xml) => nth(xml, /<ram:ExemptionReason>[^<]*<\/ram:ExemptionReason>/g, 30, ""),
  "reason-written-differently": (xml) => nth(xml, /(<ram:ExemptionReason>)Reason/g, 30, "$1  Reason \n"),
  "code-differs": (xml) => nth(xml, /(<ram:ExemptionReasonCode>)[^<]*/g, 20, "$1VATEX-EU-O"),
  "code-missing": (xml) => nth(xml, /<ram:ExemptionReasonCode>[^<]*<\/ram:ExemptionReasonCode>/g, 20, ""),
  "standard-rated": (xml) => xml.replaceAll("<ram:CategoryCode>E<", "<ram:CategoryCode>S<"),
}
/** One rate for all, 0 %, but a VAT breakdown for each exemption reason. */
const withReasons = (cii: string) => {
  const net = /<ram:TaxBasisTotalAmount>([^<]*)/.exec(cii)![1]!
  return cii.replace(/(<ram:TaxTotalAmount\b[^>]*>)[^<]*/, "$10.00").replace(/(<ram:(?:GrandTotalAmount|DuePayableAmount)>)[^<]*/g, `$1${net}`).replace(/<ram:(ApplicableTradeTax|CategoryTradeTax)>[^]*?<\/ram:\1>/g, (tax) => {
    const rate = Number(/<ram:RateApplicablePercent>([^<]*)/.exec(tax)?.[1] ?? 0)
    return tax
      .replace(/(<ram:CalculatedAmount>)[^<]*/, "$10.00")
      .replace(/<\/ram:TypeCode>/, `$&<ram:ExemptionReason>Reason ${rate >> 1}</ram:ExemptionReason>`)
      .replace(/<ram:CategoryCode>[^<]*<\/ram:CategoryCode>/, `<ram:CategoryCode>E</ram:CategoryCode>${rate % 2 ? "<ram:ExemptionReasonCode>VATEX-EU-132</ram:ExemptionReasonCode>" : ""}`)
      .replace(/(<ram:RateApplicablePercent>)[^<]*/, "$10")
  })
}
const changesOf = (group: string, syntax: string, xml: string, faults: typeof RATE_FAULTS): CorpusItem[] =>
  Object.entries(faults).map(([name, change]) => {
    const changed = change(xml)
    if (changed === xml && name !== "valid") throw new Error(`${name} changes nothing in ${syntax}`)
    return { name: `${group}/${name}.${syntax}.xml`, origin: "targeted", bytes: enc.encode(changed) }
  })
/** Invoices with so many lines and VAT rates that the lines of a rate are no longer searched one by one. */
export const manyRates = async (): Promise<CorpusItem[]> => {
  const items: CorpusItem[] = []
  for (const syntax of ["ubl", "cii"] as const) {
    const vat = (i: number) => (i % 13 === 12 ? { category: "Z" as const } : { category: "S" as const, rate: (i % 13) + 1 })
    const extra = (count: number) => Array.from({ length: count }, (_, i) => ({ amount: "1.50", reason: "Pauschale", vat: vat(i) }))
    const { xml } = await createInvoice(
      {
        number: "RE-1",
        issueDate: "2026-12-22",
        dueDate: "2027-01-05",
        buyerReference: "04011000-12345-34",
        seller: party("Muster GmbH"),
        buyer: party("Beispiel AG"),
        payment: { method: "transfer", iban: "DE02120300000000202051" },
        allowances: extra(40),
        charges: extra(45),
        lines: Array.from({ length: 65 }, (_, i) => ({ name: `Leistung ${i + 1}`, quantity: (i % 4) + 1, unit: "HUR", unitPrice: "95.55", vat: vat(i) })),
      },
      { syntax, validate: false },
    )
    items.push(...changesOf("many-rates", syntax, xml, RATE_FAULTS))
    if (syntax === "cii") items.push(...changesOf("many-reasons", syntax, withReasons(xml), REASON_FAULTS))
  }
  return items
}

const DISCOUNT = "#SKONTO#TAGE=14#PROZENT=2.00#"
/** Many lines about a cash discount, attachments and payments, of which one is wrong, or as another one. */
export const manyOfAKind = async (): Promise<CorpusItem[]> => {
  const items: CorpusItem[] = []
  const lines = Array.from({ length: 12 }, () => DISCOUNT)
  const terms: Readonly<Record<string, string>> = {
    valid: `${lines.join("\n")}\n`,
    "crlf": `${lines.join("&#13;\n")}&#13;\n`,
    "blank-lines": `${lines.join(" \n\n  ")}\n`,
    "text-between": `Zahlbar sofort\n${lines.join("\noder\n")}\n`,
    "text-at-the-end": `${lines.join("\n")}\nZahlbar sofort`,
    "no-line-break-at-the-end": lines.join("\n"),
    "only-carriage-returns": `${lines.join("&#13;")}&#13;`,
    "first-wrong": `#SKONTO#\n${lines.join("\n")}\n`,
    "last-wrong": `${lines.join("\n")}\n#SKONTO#TAGE=14#PROZENT=2.0#\n`,
    "two-in-a-line": `${lines.join("\n")}${DISCOUNT}\n`,
  }
  const same = (i: number, last: string) => (i === 11 ? last : `Anlage ${i}.csv`)
  const files: Readonly<Record<string, (i: number) => string>> = { different: (i) => same(i, "Anlage 11.csv"), "one-twice": (i) => same(i, "Anlage 3.csv"), "case-differs": (i) => same(i, "anlage 3.csv") }
  for (const syntax of ["ubl", "cii"] as const) {
    const create = async (attachment: (i: number) => string) =>
      (
        await createInvoice(
          {
            number: "RE-1",
            issueDate: "2026-12-22",
            dueDate: "2027-01-05",
            buyerReference: "04011000-12345-34",
            seller: party("Muster GmbH"),
            buyer: party("Beispiel AG"),
            payment: { method: "transfer", iban: "DE02120300000000202051", reference: "RE-1" },
            paymentTerms: "TERMS",
            attachments: Array.from({ length: 12 }, (_, i) => ({ id: `A${i}`, filename: `${i}.csv`, mimeType: "text/csv", content: new Uint8Array([65]) })),
            lines: [{ name: "Leistung", quantity: 1, unit: "HUR", unitPrice: "95.55", vat: { category: "S", rate: 19 } }],
          },
          { syntax, validate: false },
        )
      ).xml.replace(/filename="(\d+)\.csv"/g, (_, i: string) => `filename="${attachment(+i)}"`)
    const add = (name: string, xml: string) => items.push({ name: `many-of-a-kind/${name}.${syntax}.xml`, origin: "targeted", bytes: enc.encode(xml) })
    const xml = await create(files["different"]!)
    for (const [name, text] of Object.entries(terms)) add(`terms-${name}`, xml.replace("TERMS", () => text))
    for (const [name, attachment] of Object.entries(files)) add(`attachments-${name}`, (await create(attachment)).replace("TERMS", () => terms["valid"]!))
    if (syntax === "cii") continue
    const payments = (last: string) => xml.replace("TERMS", () => terms["valid"]!).replace(/<cac:PaymentMeans>[^]*?<\/cac:PaymentMeans>/, (means) => Array.from({ length: 12 }, (_, i) => (i === 11 ? means.replace("RE-1", last) : means)).join(""))
    add("payments-same", payments("RE-1"))
    add("payments-one-different", payments("RE-2"))
  }
  return items
}
