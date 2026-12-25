// embedInvoice: an existing PDF and a CII invoice become a hybrid invoice.
import type { Document } from "../dom.ts"
import { decodeXml, parseInput, toBytes } from "../input.ts"
import { withMissing } from "../lazy.ts"
import type { Input } from "../types.ts"
import { checkFilters, conform, replaceLzw } from "./conform.ts"
import { dict, isDict, openPdf, pdfName, type PdfDict, type PdfDocument, PdfRef, PdfString, text, type Value } from "./document.ts"
import { PdfConformanceError, PdfInputError } from "./errors.ts"
import { decodeText, INVOICE_NAMES, isPdf, type PdfValue } from "./extract.ts"
import { MAX_FILES, PdfLimitError } from "./limits.ts"
import { guidelineOf, profileOf, type ProfileInfo } from "./profile.ts"
import type { EmbedOptions, InvoicePdf, PdfProblem } from "./types.ts"
import { type Description, writeXmp } from "./xmp.ts"
import { table } from "./table.ts"

export interface Invoice {
  readonly bytes: Uint8Array
  readonly doc: Document
  readonly info: ProfileInfo
}

/** Read the XML and find out its profile. */
export const readInvoice = async (xml: Input): Promise<Invoice> => {
  // A string is written as UTF-8, whatever its declaration says. Bytes are copied before anything is awaited, as
  // the caller may reuse the buffer.
  const source = typeof xml === "string" ? xml.replace(/^(\ufeff?<\?xml\s[^>]*encoding\s*=\s*["'])[^"']+/, "$1UTF-8") : Uint8Array.from(toBytes(xml))
  const parsed = await withMissing(() => parseInput(source))
  if (!parsed.ok) throw new PdfInputError("xml", `The invoice could not be read: ${parsed.error}`)
  const found = guidelineOf(parsed.value.doc)
  if ("root" in found) {
    const ubl = found.root === "Invoice" || found.root === "CreditNote"
    throw new PdfInputError("xml", ubl ? "ZUGFeRD and Factur-X need the invoice as CII, but this one is UBL." : "The XML is not a CII invoice (CrossIndustryInvoice).")
  }
  const info = profileOf(found.guideline)
  if (!info) throw new PdfInputError("xml", `The guideline identifier of the invoice (BT-24) is not a ZUGFeRD or Factur-X profile: ${found.guideline || "it is missing"}`)
  // Bytes as they were given, also in another encoding.
  const bytes = typeof source === "string" ? parsed.value.bytes : source
  return { bytes, doc: parsed.value.doc, info }
}

export const embedInvoice = async (pdf: Uint8Array | ArrayBuffer, xml: Input, options: EmbedOptions = {}): Promise<InvoicePdf> => {
  const bytes = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf)
  if (!isPdf(bytes)) throw new PdfInputError("pdf", "The file is not a PDF.")
  const invoice = await readInvoice(xml)
  const opened = await openPdf(bytes).catch((e: unknown) => tooLarge(e instanceof PdfLimitError ? e : undefined))
  if (opened?.encrypted) throw new PdfInputError("encrypted", "The PDF is encrypted. Remove the encryption first; PDF/A does not allow it.")
  if (!opened) throw new PdfInputError("pdf", "The PDF is damaged and could not be read.")
  try {
    return await finish(opened.doc, invoice, options)
  } catch (e) {
    if (e instanceof PdfLimitError) tooLarge(e)
    // What the runtime throws for something that is too long or nested too deeply.
    if (e instanceof RangeError) throw new PdfInputError("pdf", `The PDF could not be processed: ${e.message}`)
    throw e
  }
}

const tooLarge = (e: PdfLimitError | undefined): undefined => {
  if (e) throw new PdfInputError("size", `${e.message[0]!.toUpperCase()}${e.message.slice(1)}.`)
}

/** Add everything that makes a document a hybrid invoice, and write it. */
export const finish = async (doc: PdfDocument, invoice: Invoice, options: EmbedOptions, description: Partial<Description> = {}): Promise<InvoicePdf> => {
  if (isSigned(doc)) throw new PdfInputError("signed", "The PDF is signed, and adding the invoice would break the signature. Add the invoice first and sign afterwards.")
  await replaceLzw(doc)
  const { info } = invoice
  const root = doc.dict(doc.root)!
  const date = options.date ?? new Date()
  const changes: string[] = []
  const warnings: string[] = []

  const { others, replaced, mentions } = existingFiles(doc)
  if (replaced) changes.push("Replaced the invoice that was already embedded.")
  const conformance = await conform(doc, options.outputProfile)
  const problems: PdfProblem[] = [...conformance.problems]
  changes.push(...conformance.changes)
  if (!conformance.text) warnings.push("The pages show no text, only images or drawings. ZUGFeRD requires the invoice to be readable as text (BR-HYBRID-21).")
  for (const file of others) {
    const { name } = file
    if (!/\.(pdf|txt|gif|tiff?|jpe?g|csv|xml|json|xlsx?|ods)$/i.test(name)) warnings.push(`The attached file ${name} has a format that ZUGFeRD does not allow (BR-HYBRID-19).`)
  }

  const stream = await doc.addCompressed(
    dict({ Type: pdfName("EmbeddedFile"), Subtype: pdfName("text/xml"), Params: dict({ ModDate: text(pdfDate(date)) as unknown as PdfValue, Size: invoice.bytes.length }) }),
    invoice.bytes,
  )
  const spec = doc.add(
    dict({
      Type: pdfName("Filespec"),
      F: text(info.fileName),
      UF: text(info.fileName),
      AFRelationship: pdfName(info.relationship),
      Desc: text("Factur-X/ZUGFeRD invoice"),
      EF: dict({ F: stream, UF: stream }),
    }),
  )
  // More would make a file that beleglint itself does not read.
  if (others.length >= MAX_FILES) throw new PdfInputError("size", `The PDF has ${others.length} attached files. With the invoice, there may be ${MAX_FILES}.`)
  // Icons on a page that open the invoice now open the new one.
  for (const v of mentions) v.set("FS", spec)
  attach(doc, root, [...others, { key: text(info.fileName), name: info.fileName, spec }])

  for (const filter of new Set(checkFilters(doc))) problems.push({ code: "structure", message: `The PDF uses the compression ${filter}, which PDF/A-3 does not allow.` })
  const old = await oldXmp(doc, root)
  // Parts that were not read because of a limit look damaged so far.
  tooLarge(doc.exceeded)
  const pdfa = problems.length === 0
  if (!pdfa && !options.allowNonConformant) throw new PdfConformanceError(problems)

  const described = { ...describe(doc, old, date), ...description }
  root.set("Metadata", doc.add(dict({ Type: pdfName("Metadata"), Subtype: pdfName("XML") }), new TextEncoder().encode(writeXmp(described, info, pdfa))))
  return { pdf: doc.write(), pdfa: pdfa ? "PDF/A-3b" : undefined, problems, changes, warnings, profile: info.profile, fileName: info.fileName }
}

const isSigned = (doc: PdfDocument) => doc.used().some((n) => signature(doc.objects.get(n)!.value))
const signature = (v: Value): boolean => (isDict(v) ? v.has("ByteRange") || [...v.values()].some(signature) : Array.isArray(v) && v.some(signature))

// ---------------------------------------------------------------------------------------------
// Embedded files

interface File {
  readonly key: PdfString
  readonly name: string
  readonly spec: PdfRef
}

/** All embedded files, made to follow PDF/A-3. An invoice among them is taken out of the document. */
const existingFiles = (doc: PdfDocument): { readonly others: File[]; readonly replaced: boolean; readonly mentions: PdfDict[] } => {
  const keys = new Map<PdfDict, PdfString>()
  const nodes = new Set<PdfDict>()
  const visit = (v: Value | undefined, depth: number) => {
    const node = doc.dict(v)
    if (!node || depth > 30 || nodes.has(node)) return
    nodes.add(node)
    const names = doc.array(node.get("Names")) ?? []
    for (let i = 0; i + 1 < names.length; i += 2) {
      const key = doc.get(names[i])
      const spec = doc.dict(names[i + 1])
      if (key instanceof PdfString && spec) keys.set(spec, key)
    }
    for (const kid of doc.array(node.get("Kids")) ?? []) visit(kid, depth + 1)
  }
  visit(doc.dict(doc.dict(doc.root)!.get("Names"))?.get("EmbeddedFiles"), 0)

  const numbers = new Map([...doc.objects].map(([n, o]) => [o.value, n]))
  const others: File[] = []
  const removed = new Set<PdfDict>()
  const seen = new Set<PdfDict>()
  /** A file written where it is used becomes an object of its own, so that the document can list the same one. */
  const place = (v: PdfValue): PdfValue => {
    collect(v)
    return (isDict(v) && placed.get(v)) || v
  }
  const placed = new Map<PdfDict, PdfRef>()
  const collect = (v: Value) => {
    if (Array.isArray(v)) return v.forEach((x, i) => (v[i] = place(x)))
    if (!isDict(v) || seen.has(v)) return
    seen.add(v)
    const files = doc.dict(v.get("EF"))
    if (!files) return v.forEach((x, key) => v.set(key, place(x)))
    const name = (decodeText(doc.get(v.get("UF"))) ?? decodeText(doc.get(v.get("F"))) ?? decodeText(keys.get(v)) ?? "attachment").trim() || "attachment"
    if (INVOICE_NAMES.includes(name.toLowerCase())) return void removed.add(v)
    v.set("F", text(name) as unknown as PdfValue)
    v.set("UF", text(name) as unknown as PdfValue)
    if (!v.has("Type")) v.set("Type", pdfName("Filespec"))
    if (doc.name(v.get("AFRelationship")) === undefined) v.set("AFRelationship", pdfName("Unspecified"))
    for (const file of files.values()) {
      const entries = doc.stream(file)?.dict
      if (entries && !/^[-\w+.]+\/[-\w+.]+$/.test(doc.name(entries.get("Subtype")) ?? "")) entries.set("Subtype", pdfName(TYPES[/\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream"))
    }
    const number = numbers.get(v)
    const spec = number === undefined ? doc.add(v) : new PdfRef(number, 0)
    if (number === undefined) placed.set(v, spec)
    others.push({ key: keys.get(v) ?? text(name), name, spec })
  }
  for (const n of doc.used()) collect(doc.objects.get(n)!.value)
  const mentions: PdfDict[] = []
  if (removed.size)
    for (const v of seen) {
      if (v.has("AF")) v.set("AF", (doc.array(v.get("AF")) ?? []).filter((x) => !removed.has(doc.dict(x)!)))
      if (removed.has(doc.dict(v.get("FS"))!)) mentions.push(v)
    }
  return { others, replaced: removed.size > 0, mentions }
}

const TYPES: Readonly<Record<string, string>> = table({
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv", xml: "text/xml", json: "application/json", gif: "image/gif", tif: "image/tiff", tiff: "image/tiff", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ods: "application/vnd.oasis.opendocument.spreadsheet",
}) // prettier-ignore

const attach = (doc: PdfDocument, root: PdfDict, files: ReadonlyArray<File>) => {
  const order = (a: PdfString, b: PdfString) => {
    for (let i = 0; i < Math.min(a.bytes.length, b.bytes.length); i++) if (a.bytes[i] !== b.bytes[i]) return a.bytes[i]! - b.bytes[i]!
    return a.bytes.length - b.bytes.length
  }
  const names: PdfDict = new Map(doc.dict(root.get("Names")))
  names.set("EmbeddedFiles", dict({ Names: [...files].sort((a, b) => order(a.key, b.key)).flatMap((f) => [f.key as unknown as PdfValue, f.spec]) }))
  root.set("Names", names)
  // The invoice comes first, for readers that only look at the first file.
  root.set("AF", [...files].reverse().map((f) => f.spec))
}

// ---------------------------------------------------------------------------------------------
// Description

const two = (n: number) => String(n).padStart(2, "0")
const pdfDate = (d: Date) => `D:${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`
const isoDate = (d: Date) => `${d.toISOString().slice(0, 19)}Z`

/** A PDF date as XMP writes it. Undefined if it is not one. */
const readDate = (s: string | undefined): string | undefined => {
  const m = /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:Z|([+-])(\d\d)'?(\d\d)?)?/.exec(s ?? "")
  if (!m) return undefined
  const [, year, month = "01", day = "01", hour = "00", minute = "00", second = "00", sign, h, min = "00"] = m
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${sign ? `${sign}${h}:${min}` : "Z"}`
  return Number.isNaN(Date.parse(iso)) ? undefined : iso
}

/** Not with a regular expression: it would try each of a million zeros as the beginning of the end. */
const withoutZeros = (s: string) => {
  let end = s.length
  while (s[end - 1] === "\0") end--
  return s.slice(0, end)
}

/** What the document says about itself; the old dictionary wins over the metadata because more programs show it. */
const describe = (doc: PdfDocument, old: Partial<Description>, date: Date): Description => {
  const info = doc.dict(doc.info)
  const read = (key: string) => withoutZeros(decodeText(doc.get(info?.get(key))) ?? "").trim() || undefined
  const created = readDate(read("CreationDate"))
  if (info) {
    info.set("ModDate", text(pdfDate(date)) as unknown as PdfValue)
    if (!created) info.delete("CreationDate")
  }
  return {
    title: read("Title") ?? old.title,
    author: read("Author") ?? old.author,
    subject: read("Subject") ?? old.subject,
    keywords: read("Keywords") ?? old.keywords,
    creator: read("Creator") ?? old.creator,
    producer: read("Producer") ?? old.producer,
    created: created ?? old.created,
    modified: isoDate(date),
  }
}

const oldXmp = async (doc: PdfDocument, root: PdfDict): Promise<Partial<Description>> => {
  const stream = doc.stream(root.get("Metadata"))
  if (!stream) return {}
  try {
    const bytes = await doc.decode(stream)
    if (bytes.length > 2_000_000) return {} // a few kilobytes are usual
    const xml = decodeXml(bytes).replace(/^[^<]*(<\?xpacket[^>]*\?>\s*)?/, "")
    const parsed = await withMissing(() => parseInput(xml.slice(0, xml.lastIndexOf(">", xml.lastIndexOf("<?xpacket")) + 1 || undefined)))
    if (!parsed.ok) return {}
    const all = parsed.value.doc.documentElement!.getElementsByTagNameNS("*", "*")
    const read = (ns: string, name: string) => {
      const element = all.find((e) => e.namespaceURI === ns && e.localName === name)
      const attribute = all.flatMap((e) => (e.localName === "Description" ? e.attributes : [])).find((a) => a.localName === name && a.namespaceURI === ns)
      return (element?.textContent ?? attribute?.value)?.trim() || undefined
    }
    const DC = "http://purl.org/dc/elements/1.1/"
    const PDF = "http://ns.adobe.com/pdf/1.3/"
    const XMP = "http://ns.adobe.com/xap/1.0/"
    const created = read(XMP, "CreateDate")
    return {
      title: read(DC, "title"),
      author: read(DC, "creator"),
      subject: read(DC, "description"),
      keywords: read(PDF, "Keywords"),
      producer: read(PDF, "Producer"),
      creator: read(XMP, "CreatorTool"),
      created: created && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(created) ? created : undefined,
    }
  } catch {
    return {}
  }
}
