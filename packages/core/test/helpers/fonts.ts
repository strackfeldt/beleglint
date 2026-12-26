// The smallest fonts in the formats Type 1 and CFF: the letter A, 500 wide, without a drawing. Text has one byte for
// each character here.
const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const textOf = (b: ReadonlyArray<number>) => String.fromCharCode(...b)

const encrypt = (text: string, key: number) =>
  Buffer.from(
    bytesOf(`\0\0\0\0${text}`).map((b) => {
      const c = b ^ (key >> 8)
      key = ((c + key) * 52845 + 22719) & 0xffff
      return c
    }),
  ).toString("latin1")
/** `0 500 hsbw endchar` */
const GLYPH = encrypt(textOf([139, 248, 136, 13, 14]), 4330)
const HEADER = "%!PS-AdobeFont-1.0: Small\n8 dict begin\n/FontType 1 def\n/FontName /Small def\n/FontMatrix [0.001 0 0 0.001 0 0] readonly def\n/FontBBox {0 0 500 700} readonly def\n/PaintType 0 def\n/Encoding StandardEncoding def\ncurrentdict end\n"
const glyph = (name: string) => `/${name} ${GLYPH.length} RD ${GLYPH} ND\n`
const HINTS = "[ systemdict /internaldict known {1183615869 systemdict /internaldict get exec} if [ {} {} {} ] {pop 3} ]"

/** `header` and `inner` change the readable and the encrypted part. */
export const type1 = ({ header = (s: string) => s, inner = (s: string) => s } = {}) =>
  `${header(HEADER)}currentfile eexec\n${encrypt(
    inner(
      `dup /Private 9 dict dup begin\n/RD {string currentfile exch readstring pop} executeonly def\n/ND {noaccess def} executeonly def\n/NP {noaccess put} executeonly def\n/MinFeature {16 16} def\n/password 5839 def\n/BlueValues [] def\n/OtherSubrs ${HINTS} noaccess def\n/Subrs 1 array\ndup 0 ${GLYPH.length} RD ${GLYPH} NP\nND\n` +
        `2 index /CharStrings 2 dict dup begin\n${glyph(".notdef")}${glyph("A")}end\nend\nreadonly put\nnoaccess put\ndup /FontName get exch definefont pop\nmark currentfile closefile\n`,
    ),
    55665,
  )}\n${"0".repeat(64)}\ncleartomark\n`

const index = (items: ReadonlyArray<string>, change = (offsets: number[]) => offsets) => {
  if (!items.length) return "\0\0"
  const offsets = change(items.reduce<number[]>((all, s) => [...all, all.at(-1)! + s.length], [1]))
  return `\0${textOf([items.length, 1, ...offsets])}${items.join("")}`
}
const long = (n: number) => textOf([29, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255])

/** `top` and `inner` add entries to the dictionaries of the font. */
export const cff = ({ top = "", inner = "", charset = "\0\0\x22", strings = ["Small"], glyphs = (offsets: number[]) => offsets } = {}) => {
  const program = index(["\x0e", textOf([248, 136, 14])], glyphs)
  const own = `${textOf([139, 20, 139, 21])}${inner}`
  const front = (at: number) => {
    const [charsets, programs, privates] = [at, at + charset.length, at + charset.length + program.length]
    const dictionary = `${top}${long(charsets)}\x0f${long(programs)}\x11${long(own.length)}${long(privates)}\x12`
    return `\x01\0\x04\x01${index(["Small"])}${index([dictionary])}${index(strings)}${index([])}`
  }
  return `${front(front(0).length)}${charset}${program}${own}`
}
