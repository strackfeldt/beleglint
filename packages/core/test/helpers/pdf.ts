// Minimal PDF writer for tests: one empty page plus embedded files (/EmbeddedFiles name tree),
// optionally Flate-compressed. Produces a classic xref table with correct offsets.
import { openPdf } from "../../src/pdf/document.ts"

const enc = new TextEncoder()

const deflate = async (bytes: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer())

export const makePdf = async (files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, opts: { compress?: boolean; brokenXref?: boolean } = {}): Promise<Uint8Array> => {
  const objects: Array<Uint8Array> = []
  const add = (parts: Array<string | Uint8Array>) => {
    const chunks = parts.map((p) => (typeof p === "string" ? enc.encode(p) : p))
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
    let o = 0
    for (const c of chunks) (out.set(c, o), (o += c.length))
    objects.push(out)
    return objects.length
  }
  const catalog = add([]) // placeholder, filled below
  const pages = add(["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"])
  add([`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 595 842] >>`])
  const specs: number[] = []
  for (const f of files) {
    const data = opts.compress ? await deflate(f.bytes) : f.bytes
    const stream = add([`<< /Type /EmbeddedFile /Length ${data.length}${opts.compress ? " /Filter /FlateDecode" : ""} >>\nstream\n`, data, "\nendstream"])
    specs.push(add([`<< /Type /Filespec /F (${f.name}) /UF (${f.name}) /AFRelationship /Alternative /EF << /F ${stream} 0 R /UF ${stream} 0 R >> >>`]))
  }
  const names = specs.map((s, i) => `(${files[i]!.name}) ${s} 0 R`).join(" ")
  objects[catalog - 1] = enc.encode(`<< /Type /Catalog /Pages ${pages} 0 R /Names << /EmbeddedFiles << /Names [${names}] >> >> /AF [${specs.map((s) => `${s} 0 R`).join(" ")}] >>`)

  const parts: Uint8Array[] = [enc.encode("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")]
  let offset = parts[0]!.length
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(offset)
    const chunk = new Uint8Array([...enc.encode(`${i + 1} 0 obj\n`), ...body, ...enc.encode("\nendobj\n")])
    parts.push(chunk)
    offset += chunk.length
  })
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(opts.brokenXref ? o + 7 : o).padStart(10, "0")} 00000 n \n`).join("")}`
  parts.push(enc.encode(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${offset}\n%%EOF\n`))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) (out.set(p, o), (o += p.length))
  return out
}

export interface ShownText {
  readonly text: string
  readonly x: number
  /** From the bottom of the page. */
  readonly y: number
  readonly size: number
  readonly bold: boolean
}

/** The pieces of text on each page of a PDF from createInvoicePdf, as a reader copies them: with the character maps of its fonts. */
export const shownText = async (pdf: Uint8Array): Promise<ShownText[][]> => {
  const { doc } = (await openPdf(pdf))!
  const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b)
  const utf16 = (hex: string) => String.fromCharCode(...hex.match(/.{4}/g)!.map((h) => parseInt(h, 16)))
  const pages: ShownText[][] = []
  const maps = new Map<string, Map<string, string>>()
  for (const ref of doc.array(doc.dict(doc.dict(doc.root)!.get("Pages"))!.get("Kids"))!) {
    const page = doc.dict(ref)!
    for (const [name, font] of doc.dict(doc.dict(page.get("Resources"))!.get("Font"))!)
      if (!maps.has(name)) maps.set(name, new Map([...latin1(await doc.decode(doc.stream(doc.dict(font)!.get("ToUnicode"))!)).matchAll(/^<(\w{4})> <(\w+)>$/gm)].map((m) => [m[1]!, utf16(m[2]!)])))
    const content = latin1(await doc.decode(doc.stream(page.get("Contents"))!))
    pages.push(
      [...content.matchAll(/\/(F\d) ([\d.]+) Tf ([-\d.]+) ([-\d.]+) Td <(\w*)> Tj/g)].map(([, font, size, x, y, hex]) => ({
        text: (hex!.match(/.{4}/g) ?? []).map((id) => maps.get(font!)!.get(id)!).join(""),
        x: Number(x),
        y: Number(y),
        size: Number(size),
        bold: font === "F2",
      })),
    )
  }
  return pages
}
