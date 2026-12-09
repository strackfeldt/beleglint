// Minimal PDF writer for tests: one empty page plus embedded files (/EmbeddedFiles name tree),
// optionally Flate-compressed. Produces a classic xref table with correct offsets.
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
