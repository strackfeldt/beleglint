// The sRGB colour profile, written out from its definition (IEC 61966-2-1) as an ICC 4.2 profile:
// three primaries adapted to D50 and one transfer curve.

const tag = (type: string, ...body: number[][]): number[] => {
  const bytes = [...ascii(type), 0, 0, 0, 0, ...body.flat()]
  while (bytes.length % 4) bytes.push(0)
  return bytes
}
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0))
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
/** Fixed point with 16 bits after the point. */
const fixed = (n: number) => u32(Math.round(n * 65536))
const xyz = (...v: number[]) => tag("XYZ ", v.flatMap(fixed))
const localised = (s: string) => tag("mluc", u32(1), u32(12), ascii("enUS"), u32(s.length * 2), u32(28), Array.from(s).flatMap((c) => [0, c.charCodeAt(0)]))

export const sRgbProfile = (): Uint8Array => {
  const curve = tag("para", [0, 3, 0, 0], [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045].flatMap(fixed))
  const tags: Array<[string, number[]]> = [
    ["desc", localised("sRGB")],
    ["cprt", localised("No copyright, use freely")],
    ["wtpt", xyz(0.9642, 1, 0.8249)],
    ["chad", tag("sf32", [1.0478112, 0.0228866, -0.050127, 0.0295424, 0.9904844, -0.0170491, -0.0092345, 0.0150436, 0.7521316].flatMap(fixed))],
    ["rXYZ", xyz(0.4360747, 0.2225045, 0.0139322)],
    ["gXYZ", xyz(0.3850649, 0.7168786, 0.0971045)],
    ["bXYZ", xyz(0.1430804, 0.0606169, 0.7141733)],
    ["rTRC", curve],
    ["gTRC", curve],
    ["bTRC", curve],
  ]
  const directory: number[] = [...u32(tags.length)]
  const data: number[] = []
  const placed = new Map<number[], number>()
  for (const [name, body] of tags) {
    if (!placed.has(body)) {
      placed.set(body, 128 + 4 + tags.length * 12 + data.length)
      data.push(...body)
    }
    directory.push(...ascii(name), ...u32(placed.get(body)!), ...u32(body.length))
  }
  const size = 128 + directory.length + data.length
  const header = [
    ...u32(size), 0, 0, 0, 0, 4, 0x20, 0, 0, ...ascii("mntrRGB XYZ "),
    0x07, 0xea, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, // 1 January 2026
    ...ascii("acsp"), ...Array.from({ length: 28 }, () => 0),
    ...[0.9642, 1, 0.8249].flatMap(fixed), ...Array.from({ length: 48 }, () => 0),
  ] // prettier-ignore
  return Uint8Array.from([...header, ...directory, ...data])
}

export interface IccHeader {
  readonly deviceClass: string
  readonly space: "RGB" | "CMYK" | "Gray" | "Lab"
  readonly components: number
}

/** Whether the list of tags and everything it points to is inside the profile, and whether it says how to convert colours. */
const isWhole = (b: Uint8Array, space: IccHeader["space"]) => {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const size = view.getUint32(0)
  const count = view.getUint32(128)
  const start = 132 + count * 12
  // Something may follow the profile, but it must not claim more than there is.
  if (size > b.length || count < 1 || count > 200 || start > size) return false
  const tags = new Set<string>()
  for (let o = 132; o < start; o += 12) {
    const [at, length] = [view.getUint32(o + 4), view.getUint32(o + 8)]
    if (at < start || length < 8 || at + length > size) return false
    tags.add(String.fromCharCode(...b.subarray(o, o + 4)))
  }
  const curves = { RGB: ["rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC"], Gray: ["kTRC"], CMYK: ["A2B0"], Lab: ["A2B0"] }[space]
  return tags.has("A2B0") || curves.every((name) => tags.has(name))
}

/** Undefined unless PDF/A allows the profile. */
export const readIcc = (b: Uint8Array): IccHeader | undefined => {
  const at = (o: number) => String.fromCharCode(...b.subarray(o, o + 4))
  const space = ({ "RGB ": ["RGB", 3], CMYK: ["CMYK", 4], GRAY: ["Gray", 1], "Lab ": ["Lab", 3] } as const)[at(16)]
  if (b.length < 132 || at(36) !== "acsp" || !space || b[8]! >= 5 || !["prtr", "mntr", "scnr", "spac"].includes(at(12)) || !isWhole(b, space[0])) return undefined
  return { deviceClass: at(12), space: space[0], components: space[1] }
}
