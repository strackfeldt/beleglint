// EARLY VERSION: only PNG with 8 bits, for the pictures of the proposal.
import { dict, pdfName, type PdfDocument, type PdfRef } from "../document.ts"
import { decodeStream } from "../extract.ts"
import { Budget } from "../limits.ts"

export interface Logo { readonly width: number; readonly height: number; readonly add: (doc: PdfDocument) => Promise<PdfRef> }
export const readLogo = async (b: Uint8Array): Promise<Logo> => {
  const v = new DataView(b.buffer, b.byteOffset, b.length)
  const [width, height, type] = [v.getUint32(16), v.getUint32(20), b[25]!]
  const parts: Uint8Array[] = []
  for (let at = 8; at < b.length; at += v.getUint32(at) + 12) if (v.getUint32(at + 4) === 0x49444154) parts.push(b.subarray(at + 8, at + 8 + v.getUint32(at)))
  const data = new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer())
  const raw = await decodeStream(dict({ Filter: pdfName("FlateDecode") }), data, (x) => x, new Budget(1e8))
  const ch = type === 6 ? 4 : 3
  const stride = width * ch
  const px = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!
    for (let i = 0; i < stride; i++) {
      const [a, u, c] = [i >= ch ? px[y * stride + i - ch]! : 0, y ? px[(y - 1) * stride + i]! : 0, y && i >= ch ? px[(y - 1) * stride + i - ch]! : 0]
      const p = a + u - c
      const [pa, pu, pc] = [Math.abs(p - a), Math.abs(p - u), Math.abs(p - c)]
      px[y * stride + i] = raw[y * (stride + 1) + 1 + i]! + [0, a, u, (a + u) >> 1, pa <= pu && pa <= pc ? a : pu <= pc ? u : c][f]!
    }
  }
  const rgb = new Uint8Array(width * height * 3)
  const alpha = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i++) {
    rgb.set(px.subarray(i * ch, i * ch + 3), i * 3)
    alpha[i] = ch === 4 ? px[i * 4 + 3]! : 255
  }
  const common = { Type: pdfName("XObject"), Subtype: pdfName("Image"), Width: width, Height: height, BitsPerComponent: 8 }
  return {
    width,
    height,
    add: async (doc) => {
      const mask = ch === 4 ? await doc.addCompressed(dict({ ...common, ColorSpace: pdfName("DeviceGray") }), alpha) : undefined
      return doc.addCompressed(dict({ ...common, ColorSpace: pdfName("DeviceRGB"), SMask: mask }), rgb)
    },
  }
}
