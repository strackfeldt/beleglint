// embedInvoice: an existing PDF and a CII invoice become a hybrid invoice.
import { within } from "../advice.ts"
import { bytes as file, checkedLater, flag, requireBytes, requireInput, requireOptions, time } from "../arguments.ts"
import type { Document } from "../dom.ts"
import { rootOf } from "../encoding.ts"
import { decodeXml, isPdfInput, parseInput, toBytes } from "../input.ts"
import { withMissing } from "../lazy.ts"
import type { Input } from "../types.ts"
import { conform, conformObjects, filesOf, replaceLzw } from "./conform.ts"
import { dict, isDict, latin1, openPdf, pdfName, type PdfDict, type PdfDocument, PdfRef, PdfString, type Stream, text, type Value } from "./document.ts"
import { PdfConformanceError, PdfInputError } from "./errors.ts"
import { decodeText, extractInvoice, INVOICE_NAMES, isInvoice, isPdf, type PdfValue } from "./extract.ts"
import { MAX_FILES, MAX_STREAM, PdfLimitError } from "./limits.ts"
import { guidelineOf, isZugferd20, profileOf, type ProfileInfo } from "./profile.ts"
import type { EmbedOptions, InvoicePdf, PdfProblem } from "./types.ts"
import { type Description, writeXmp } from "./xmp.ts"
import { table } from "./table.ts"

export interface Invoice {
  readonly bytes: Uint8Array
  readonly doc: Document
  readonly info: ProfileInfo
}

/** Read the XML and find out its profile. */
export const readInvoice = async (xml: Input, { maxTags }: Pick<EmbedOptions, "maxTags">): Promise<Invoice> => {
  // A string is written as UTF-8, whatever its declaration says. Bytes are copied before anything is awaited, as
  // the caller may reuse the buffer.
  const source = typeof xml === "string" ? xml.replace(/^(\ufeff?<\?xml\s[^>]*encoding\s*=\s*["'])[^"']+/, "$1UTF-8") : Uint8Array.from(toBytes(xml))
  if (isPdfInput(typeof source === "string" ? toBytes(source.slice(0, 1024)) : source)) throw new PdfInputError("xml", "The invoice must be given as XML, but this file is a PDF.")
  const parsed = await withMissing(() => parseInput(source, { maxTags }))
  if (!parsed.ok) throw new PdfInputError(parsed.tooLarge ? "size" : "xml", within("The invoice could not be read: ", { message: parsed.error, ...(parsed.advice ? { advice: parsed.advice } : {}) }))
  const found = guidelineOf(parsed.value.doc)
  if ("root" in found) {
    const ubl = found.root === "Invoice" || found.root === "CreditNote"
    throw new PdfInputError("xml", ubl ? "ZUGFeRD and Factur-X need the invoice as CII, but this one is UBL." : "The XML is not a CII invoice (CrossIndustryInvoice).")
  }
  const info = profileOf(found.guideline)
  if (!info && isZugferd20(found.guideline)) throw new PdfInputError("xml", `The invoice has the guideline identifier (BT-24) of ZUGFeRD 2.0: ${found.guideline}. PDFs are created for the current version; write factur-x.eu:1p0 instead of zugferd.de:2p0 in it.`)
  if (!info) throw new PdfInputError("xml", `The guideline identifier of the invoice (BT-24) is not a ZUGFeRD or Factur-X profile: ${found.guideline || "it is missing"}`)
  // Bytes as they were given, also in another encoding.
  const bytes = typeof source === "string" ? parsed.value.bytes : source
  if (bytes.length > MAX_STREAM) throw new PdfInputError("size", `The invoice is too large for a PDF: its XML has more than ${MAX_STREAM / 1024 / 1024} MB.`)
  return { bytes, doc: parsed.value.doc, info }
}

export const embedInvoice = async (pdf: Uint8Array | ArrayBuffer, xml: Input, options: EmbedOptions = {}): Promise<InvoicePdf> => {
  requireOptions("embedInvoice", options, { allowNonConformant: flag, outputProfile: file, date: time, maxTags: checkedLater })
  requireBytes("embedInvoice", pdf, "the PDF as a Uint8Array or ArrayBuffer")
  requireInput("embedInvoice", xml)
  const bytes = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf)
  if (!isPdf(bytes)) throw new PdfInputError("pdf", "The file is not a PDF.")
  const invoice = await readInvoice(xml, options)
  const opened = await openPdf(bytes).catch((e: unknown) => tooLarge(e instanceof PdfLimitError ? e : undefined))
  if (opened?.encrypted) throw new PdfInputError("encrypted", "The PDF is encrypted. Remove the encryption first; PDF/A does not allow it.")
  if (!opened) throw new PdfInputError("pdf", "The PDF is damaged and could not be read.")
  if (opened.unreadable !== undefined) throw new PdfInputError("pdf", `The PDF is damaged: a part of it (${opened.unreadable}) could not be read, and its content would be lost.`)
  return finish(opened.doc, invoice, options)
}

/** Add everything that makes a document a hybrid invoice, and write it. */
export const finish = async (...document: Parameters<typeof complete>): Promise<InvoicePdf> => {
  try {
    return await complete(...document)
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

const complete = async (doc: PdfDocument, invoice: Invoice, options: EmbedOptions, description: Partial<Description> = {}): Promise<InvoicePdf> => {
  if (isSigned(doc)) throw new PdfInputError("signed", "The PDF is signed, and adding the invoice would break the signature. Add the invoice first and sign afterwards.")
  await replaceLzw(doc)
  const { info } = invoice
  const root = doc.dict(doc.root)!
  const date = options.date ?? new Date()
  const changes: string[] = []
  const warnings: string[] = []

  const { others, mentions, changes: replaced } = await existingFiles(doc)
  changes.push(...replaced)
  const conformance = await conform(doc, options.outputProfile)
  const problems: PdfProblem[] = [...conformance.problems]
  changes.push(...conformance.changes)
  if (!conformance.text) warnings.push("The pages show no text, only images or drawings. ZUGFeRD requires the invoice to be readable as text (BR-HYBRID-21).")
  for (const file of others) {
    const { name } = file
    if (!/\.(pdf|txt|gif|tiff?|jpe?g|csv|xml|json|xlsx?|ods)\s*$/i.test(name)) warnings.push(`The attached file ${name} has a format that ZUGFeRD does not allow (BR-HYBRID-19).`)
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
  attach(doc, root, [...others, { key: undefined, name: info.fileName, spec }])

  const described = { ...describe(doc, await oldXmp(doc, root), date), ...description }
  root.delete("Metadata") // written anew below
  // The last step before the label. Whatever changes the document after it was not checked.
  const objects = conformObjects(doc)
  problems.push(...objects.problems)
  changes.push(...objects.changes)
  // Parts that were not read because of a limit look damaged so far.
  tooLarge(doc.exceeded)
  const pdfa = problems.length === 0
  if (!pdfa && !options.allowNonConformant) throw new PdfConformanceError(problems)

  root.set("Metadata", doc.add(dict({ Type: pdfName("Metadata"), Subtype: pdfName("XML") }), new TextEncoder().encode(writeXmp(described, info, pdfa))))
  const pdf = doc.write()
  // They are no longer needed, and reading the result takes up as much again.
  doc.objects.clear()
  const again = await extractInvoice(pdf)
  if (!again.ok || !isEqual(again.value.bytes, invoice.bytes)) throw new PdfInputError("pdf", `The invoice could not be read from the finished PDF: ${again.ok ? "it is another one" : again.error}`)
  return { pdf, pdfa: pdfa ? "PDF/A-3b" : undefined, problems, changes, warnings, profile: info.profile, fileName: info.fileName }
}

const isEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

const isSigned = (doc: PdfDocument) => {
  /** The bytes that a signature covers are a list of numbers. A drawing or the like can have the name ByteRange, too. */
  const signature = (v: Value): boolean => {
    if (Array.isArray(v)) return v.some(signature)
    if (!isDict(v)) return false
    const range = v.has("ByteRange") && doc.array(v.get("ByteRange"))
    return (range && range.every((n) => doc.number(n) !== undefined)) || [...v.values()].some(signature)
  }
  return doc.used().some((n) => signature(doc.objects.get(n)!.value))
}

// ---------------------------------------------------------------------------------------------
// Embedded files

interface File {
  /** In the list of attached files. */
  readonly key: PdfString | undefined
  readonly name: string
  readonly spec: PdfRef
}

const isReserved = (name: string | undefined) => name !== undefined && INVOICE_NAMES.includes(name.trim().toLowerCase())
/** Also of ZUGFeRD 1. */
const isOldInvoice = (bytes: Uint8Array) => {
  const root = rootOf(bytes)
  return isInvoice(root) || (root?.local === "CrossIndustryDocument" && /^urn:ferd:CrossIndustryDocument:/.test(root.namespace))
}

/** All embedded files, made to follow PDF/A-3. An invoice among them is taken out of the document; every other file stays. */
const existingFiles = async (doc: PdfDocument): Promise<{ readonly others: File[]; readonly mentions: PdfDict[]; readonly changes: string[] }> => {
  const changes = new Set<string>()
  const keys = new Map<PdfDict, PdfString>()
  const nodes = new Set<PdfDict>()
  const open: Array<Value | undefined> = [doc.dict(doc.dict(doc.root)!.get("Names"))?.get("EmbeddedFiles")]
  while (open.length) {
    const node = doc.dict(open.pop())
    if (!node || nodes.has(node)) continue
    nodes.add(node)
    const names = doc.array(node.get("Names")) ?? []
    for (let i = 0; i + 1 < names.length; i += 2) {
      const key = doc.get(names[i])
      const spec = doc.dict(names[i + 1])
      if (key instanceof PdfString && spec) keys.set(spec, key)
      if (!spec || !filesOf(doc, spec).length) changes.add("Removed entries of the list of attached files whose content is missing.")
    }
    for (const kid of doc.array(node.get("Kids")) ?? []) open.push(kid)
  }

  const numbers = new Map([...doc.objects].map(([n, o]) => [o.value, n]))
  const found: Array<{ readonly file: PdfDict; readonly name: string; readonly reserved: boolean; readonly spec: PdfRef }> = []
  const removed = new Set<PdfDict>()
  const seen = new Set<PdfDict>()
  /** A file written where it is used becomes an object of its own, so that the document can list the same one. */
  const place = (v: PdfValue): PdfValue => {
    collect(v)
    return (isDict(v) && placed.get(v)) || v
  }
  const placed = new Map<PdfDict, PdfRef>()
  const copies = new Map<string, PdfRef>()
  /** The same file with a type. A copy, as the PDF may also use the stream for something else, such as a font. */
  const typed = (file: PdfValue, { dict: entries, data }: Stream, type: string): PdfRef => {
    const key = `${(file as PdfRef).num} ${type}`
    let copy = copies.get(key)
    if (!copy) copies.set(key, (copy = doc.add(new Map([...entries, ["Subtype", pdfName(type)]]), data)))
    return copy
  }
  const collect = (v: Value) => {
    if (Array.isArray(v)) return v.forEach((x, i) => (v[i] = place(x)))
    if (!isDict(v) || seen.has(v)) return
    seen.add(v)
    const files = filesOf(doc, v)
    if (!files.length) return v.forEach((x, key) => v.set(key, place(x)))
    const [uf, f] = [decodeText(doc.get(v.get("UF"))), decodeText(doc.get(v.get("F")))]
    const given = uf ?? f ?? decodeText(keys.get(v)) ?? ""
    const name = given.trim() ? given : "attachment"
    v.set("Type", pdfName("Filespec"))
    if (doc.name(v.get("AFRelationship")) === undefined) v.set("AFRelationship", pdfName("Unspecified"))
    const type = TYPES[/\.(\w+)\s*$/.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream"
    const list: PdfDict = new Map(doc.dict(v.get("EF")))
    for (const [key, file] of list) {
      const stream = doc.stream(file)
      if (stream && !/^[-\w+.]+\/[-\w+.]+$/.test(doc.name(stream.dict.get("Subtype")) ?? "")) list.set(key, typed(file, stream, type))
    }
    v.set("EF", list)
    const number = numbers.get(v)
    const spec = number === undefined ? doc.add(v) : new PdfRef(number, 0)
    if (number === undefined) placed.set(v, spec)
    found.push({ file: v, name, reserved: isReserved(name) || isReserved(f), spec })
  }
  for (const n of doc.used()) collect(doc.objects.get(n)!.value)

  const names = new Set(found.map(({ name }) => name.toLowerCase()))
  /** A name that no other file has: "a (2).xml". */
  const another = (name: string) => {
    const [, base, ending] = /^(.*?)(\.[^.]*)?$/s.exec(name)!
    let n = 2
    while (names.has(`${base} (${n})${ending ?? ""}`.toLowerCase())) n++
    const free = `${base} (${n})${ending ?? ""}`
    names.add(free.toLowerCase())
    return free
  }
  const others: File[] = []
  for (const { file, name: given, reserved, spec } of found) {
    if (reserved) {
      const contents = await Promise.all(filesOf(doc, file).map((s) => doc.decode(s).then(isOldInvoice, () => false)))
      if (contents.every((is) => is)) {
        removed.add(file)
        changes.add("Replaced the invoice that was already embedded.")
        continue
      }
    }
    // Programs take a file with this name for the invoice.
    const name = isReserved(given) ? another(given) : given
    if (name !== given) changes.add(`Renamed the attached file ${given} to ${name}, as it is not an invoice.`)
    file.set("F", text(name) as unknown as PdfValue)
    file.set("UF", text(name) as unknown as PdfValue)
    others.push({ key: keys.get(file), name, spec })
  }
  const mentions: PdfDict[] = []
  if (removed.size)
    for (const v of seen) {
      const associated = v.has("AF") && doc.array(v.get("AF"))
      if (associated) v.set("AF", associated.filter((x) => !removed.has(doc.dict(x)!)))
      if (removed.has(doc.dict(v.get("FS"))!)) mentions.push(v)
    }
  return { others, mentions, changes: [...changes] }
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
  // Each key may be there once. Those with a reserved name belong to the invoice, whatever they stood for.
  const taken = new Set<string>()
  const entries = [...files].reverse().map(({ key, name, spec }) => {
    let own = key && !isReserved(decodeText(key)) && key.bytes.length <= 1000 ? key : text(name)
    for (let n = 2; taken.has(latin1(own.bytes)); n++) own = text(`${name} (${n})`)
    taken.add(latin1(own.bytes))
    return { key: own, spec }
  })
  const names: PdfDict = new Map(doc.dict(root.get("Names")))
  names.set("EmbeddedFiles", dict({ Names: entries.sort((a, b) => order(a.key, b.key)).flatMap(({ key, spec }) => [key as unknown as PdfValue, spec]) }))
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
