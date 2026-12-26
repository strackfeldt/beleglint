// What page content uses: fonts with the text they show, colours, images and graphics states. Follows
// content into forms, patterns, Type 3 fonts and annotations, and reports what PDF/A-3 forbids there.
import { concat, isDict, latin1, nameOf, Parser, type PdfDict, type PdfDocument, PdfName, PdfRef, PdfString, type Stream, type Value, writeValue } from "./document.ts"
import type { PdfValue } from "./extract.ts"
import { type FontUse, isDifferences, validName } from "./fonts.ts"
import { type IccHeader, readIcc } from "./icc.ts"
import { Budget } from "./limits.ts"
import type { PdfProblemCode } from "./types.ts"
import { table } from "./table.ts"

export type DeviceSpace = "RGB" | "CMYK" | "Gray"

export interface Usage {
  readonly fonts: Map<PdfDict, FontUse>
  /** Resource dictionaries of the content that uses each device colour space. */
  readonly device: Readonly<Record<DeviceSpace, Set<PdfDict>>>
  /** CMYK with a profile, with which PDF/A does not allow overprinting in mode 1. */
  iccCmyk: boolean
  overprint: boolean
  overprintMode1: boolean
  text: boolean
}

/**
 * How a check ended: it looked at everything, or it said what is wrong. Every check has to return one,
 * so the compiler does not accept one that stops early and says nothing.
 */
export type Verdict = "checked" | "reported"
export type Report = (code: PdfProblemCode, message: string, page: number | undefined) => Verdict

const OPERATORS = new Set(
  "b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EMC ET EX f F f* G g gs h i j J K k l m M MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' \"".split(" "),
)
/** Operators that take nothing but numbers, and how many. */
const NUMBERS: Readonly<Record<string, number>> = table({
  c: 6, cm: 6, d0: 2, d1: 6, g: 1, G: 1, i: 1, j: 1, J: 1, k: 4, K: 4, l: 2, m: 2, M: 1, re: 4, rg: 3, RG: 3, Tc: 1, Td: 2, TD: 2, TL: 1, Tm: 6, Tr: 1, Ts: 1, Tw: 1, Tz: 1, v: 4, w: 1, y: 4,
}) // prettier-ignore
const INTENTS = new Set(["RelativeColorimetric", "AbsoluteColorimetric", "Perceptual", "Saturation"])
const BLEND_MODES = new Set(
  "Normal Compatible Multiply Screen Overlay Darken Lighten ColorDodge ColorBurn HardLight SoftLight Difference Exclusion Hue Saturation Color Luminosity".split(" "),
)
const DEVICE: Readonly<Record<string, DeviceSpace>> = table({ DeviceRGB: "RGB", DeviceCMYK: "CMYK", DeviceGray: "Gray" })
/** Short names, which only images in page content may use. */
const INLINE_SPACES: Readonly<Record<string, string>> = table({ RGB: "DeviceRGB", CMYK: "DeviceCMYK", G: "DeviceGray" })
const INLINE_FILTERS = new Set(["ASCIIHexDecode", "ASCII85Decode", "FlateDecode", "RunLengthDecode", "CCITTFaxDecode", "DCTDecode", "AHx", "A85", "Fl", "RL", "CCF", "DCT"])

/** `]`, `>`, `)`, `{` and `}` cannot begin a value. */
const BRACKETS = new Set([0x5d, 0x3e, 0x29, 0x7b, 0x7d])

/** Notices what PDF/A does not accept and the plain parser repairs or skips. */
class ContentParser extends Parser {
  badHex = false
  badBracket = false
  badReference = false
  override hexString(): PdfString {
    const start = this.pos + 1
    const s = super.hexString()
    const digits = latin1(this.b.subarray(start, this.pos - 1)).replace(/[\0\t\n\f\r ]/g, "")
    if (digits.length % 2 || /[^0-9A-Fa-f]/.test(digits)) this.badHex = true
    return s
  }
  override value(): PdfValue | PdfString {
    this.skipWs()
    if (BRACKETS.has(this.b[this.pos]!)) this.badBracket = true
    const v = super.value()
    if (v instanceof PdfRef) this.badReference = true
    return v
  }
}

interface TextState {
  readonly font: PdfDict | undefined
  readonly mode: number
}

export class ContentReader {
  readonly usage: Usage = { fonts: new Map(), device: { RGB: new Set(), CMYK: new Set(), Gray: new Set() }, iccCmyk: false, overprint: false, overprintMode1: false, text: false }
  private readonly doc: PdfDocument
  private readonly report: Report
  private readonly visited = new Map<object, Set<string>>()
  private readonly fontIds = new Map<PdfDict, number>()
  /** Resources of forms, patterns and Type 3 fonts that have none of their own: those of their users. */
  private readonly lent = new Map<PdfDict, { readonly resources: PdfDict; readonly users: Set<PdfDict> }>()
  /** Names that content has looked up, by resource dictionary: "Font F1". */
  private readonly looked = new Map<PdfDict, Set<string>>()
  private readonly separations = new Map<string, { readonly definition: string; readonly space: PdfValue; readonly tint: PdfValue }>()
  page: number | undefined

  constructor(doc: PdfDocument, report: Report) {
    this.doc = doc
    this.report = report
  }

  private problem(code: PdfProblemCode, message: string): Verdict {
    return this.report(code, message, this.page)
  }

  private first(what: object, key = ""): boolean {
    let keys = this.visited.get(what)
    if (!keys) this.visited.set(what, (keys = new Set()))
    if (keys.has(key)) return false
    keys.add(key)
    return true
  }

  // -------------------------------------------------------------------------------------------
  // Colour

  private device(space: DeviceSpace, resources: PdfDict, depth = 0): Promise<Verdict> | Verdict {
    // A default colour space of the resources takes the place of the device's.
    const own = this.look(resources, "ColorSpace", `Default${space}`)
    if (own !== undefined) return this.space(own, resources, false, depth + 1)
    this.usage.device[space].add(resources)
    return "checked"
  }

  private readonly profiles = new Map<PdfDict, IccHeader | undefined>()
  private async profile(stream: Stream): Promise<IccHeader | undefined> {
    if (!this.profiles.has(stream.dict)) this.profiles.set(stream.dict, readIcc(await this.doc.decode(stream).catch(() => new Uint8Array())))
    return this.profiles.get(stream.dict)
  }

  async space(v: Value | undefined, resources: PdfDict, inline = false, depth = 0): Promise<Verdict> {
    const { doc } = this
    if (depth > 8) return this.problem("color", "A colour space is defined by itself.")
    const s = doc.get(v)
    let name = nameOf(s)
    if (name !== undefined) {
      if (inline) name = INLINE_SPACES[name] ?? name
      const device = DEVICE[name]
      if (device) return this.device(device, resources, depth)
      if (name === "Pattern") return "checked"
      const named = this.look(resources, "ColorSpace", name)
      if (named === undefined || doc.name(named) === name) return this.problem("content", `The colour space ${name} is not defined.`)
      return this.space(named, resources, false, depth + 1)
    }
    if (!Array.isArray(s)) return this.problem("color", "A colour space could not be read.")
    if (!inline && !this.first(s, String(this.resourceId(resources)))) return "checked"
    const kind = doc.name(s[0])
    if (s.length === 1 && kind) return this.space(s[0], resources, false, depth + 1)
    if (kind === "CalRGB" || kind === "CalGray" || kind === "Lab") return "checked"
    if (kind === "Indexed" || (inline && kind === "I") || kind === "Pattern") return this.space(s[1], resources, inline, depth + 1)
    if (kind === "ICCBased") {
      const stream = doc.stream(s[1])
      const icc = stream && (await this.profile(stream))
      if (!icc || icc.components !== doc.number(stream!.dict.get("N"))) return this.problem("color", "An embedded colour profile is damaged or of a kind that PDF/A-3 does not allow.")
      if (icc.space === "CMYK") this.usage.iccCmyk = true
      return "checked"
    }
    if (kind === "Separation" || kind === "DeviceN") {
      const names = kind === "Separation" ? [doc.name(s[1])] : (doc.array(s[1]) ?? []).map((n) => doc.name(n))
      if (names.some((n) => n === undefined || !validName(n))) this.problem("color", "The name of a spot colour is not UTF-8.")
      if (kind === "Separation") {
        const definition = this.definition([s[2]!, s[3]!])
        const known = this.separations.get(names[0] ?? "")
        if (!known) this.separations.set(names[0] ?? "", { definition, space: s[2] as PdfValue, tint: s[3] as PdfValue })
        else if (known.definition !== definition) this.problem("color", `The spot colour ${names[0]} is defined in different ways.`)
        // The same, but maybe stored in other parts. Some programs, such as veraPDF, take that for a difference.
        else [s[2], s[3]] = [known.space, known.tint]
      } else {
        const colorants = doc.dict(doc.dict(s[4])?.get("Colorants"))
        if (names.length > 32) this.problem("color", "A colour space has more than 32 colorants.")
        if (names.some((n) => n && !["Cyan", "Magenta", "Yellow", "Black", "None"].includes(n) && !colorants?.has(n))) this.problem("color", "A spot colour of a DeviceN colour space is not described.")
        for (const c of colorants?.values() ?? []) await this.space(c, resources, false, depth + 1)
        const process = doc.dict(doc.dict(s[4])?.get("Process"))?.get("ColorSpace")
        if (process !== undefined) await this.space(process, resources, false, depth + 1)
      }
      return this.space(s[2], resources, false, depth + 1)
    }
    return this.problem("color", `The colour space ${kind ?? "without a name"} is not allowed.`)
  }

  private readonly ids = new Map<object, number>()
  private resourceId(o: object) {
    if (!this.ids.has(o)) this.ids.set(o, this.ids.size)
    return this.ids.get(o)!
  }

  private written(v: Value): string {
    const out = writeValue(v, (r) => `${r.num} R`)
    this.doc.work.visit(out.length)
    return out
  }

  /** A number for each text. */
  private readonly texts = new Map<string, number>()
  private textId(text: string): number {
    let id = this.texts.get(text)
    if (id === undefined) {
      this.texts.set(text, (id = this.texts.size))
      this.doc.work.object(text.length)
    } else this.doc.work.visit(text.length)
    return id
  }

  /**
   * The same text for the same definition, wherever its parts are stored. Lists and dictionaries are numbers in it, as
   * written out, a few drawings that use each other would become endless. `known` are objects, until one is changed.
   */
  private definition(v: Value, known = new Map<string, string>(), depth = 0): string {
    if (Array.isArray(v)) return `#${this.textId(`[${v.map((x) => this.definition(x, known, depth)).join(" ")}]`)}`
    if (isDict(v)) return `#${this.textId(`<<${[...v].map(([key, x]) => `${writeValue(new PdfName(key), () => "")} ${this.definition(x, known, depth)}`).join(" ")}>>`)}`
    if (!(v instanceof PdfRef)) return writeValue(v, () => "")
    // Then only the same object counts as the same.
    if (depth > 8) return `… ${v.num}`
    const key = `${v.num} ${depth}`
    let out = known.get(key)
    if (out === undefined) {
      const stream = this.doc.stream(v)
      let data = known.get(`${v.num}`)
      if (stream && data === undefined) known.set(`${v.num}`, (data = ` stream ${this.textId(latin1(stream.data))}`))
      out = this.definition(this.doc.get(v) ?? null, known, depth + 1) + (data ?? "")
      known.set(key, out)
    }
    return out
  }

  // -------------------------------------------------------------------------------------------
  // Resources

  async image(ref: Value, resources: PdfDict, isMask = false): Promise<Verdict> {
    const { doc } = this
    const { dict } = doc.stream(ref)!
    if (!this.first(dict, `${this.resourceId(resources)} ${isMask}`)) return "checked"
    dict.delete("Alternates")
    dict.delete("OPI")
    dict.delete("Interpolate")
    const filter = doc.get(dict.get("Filter"))
    const jpeg2000 = (Array.isArray(filter) ? filter : [filter]).some((f) => doc.name(f) === "JPXDecode")
    if (jpeg2000) this.problem("image", "An image is stored as JPEG 2000, which beleglint cannot check.")
    const intent = dict.get("Intent")
    if (intent !== undefined && !INTENTS.has(doc.name(intent) ?? "")) this.problem("image", "An image has an unknown rendering intent.")
    const mask = isMask || doc.get(dict.get("ImageMask")) === true
    if (dict.has("ImageMask") && typeof doc.get(dict.get("ImageMask")) !== "boolean") this.problem("image", "The settings of an image could not be read.")
    this.bits(doc.get(dict.get("BitsPerComponent")), mask)
    // A mask has no colours. If it names some all the same, no program looks at them.
    if (!mask && !(jpeg2000 && !dict.has("ColorSpace"))) await this.space(dict.get("ColorSpace"), resources)
    for (const key of ["SMask", "Mask"])
      if (doc.stream(dict.get(key))) await this.image(dict.get(key)!, resources, key === "Mask")
      else if (dict.has(key) && !(key === "Mask" && doc.array(dict.get(key))?.every((n) => doc.integer(n) !== undefined))) this.problem("image", "The mask of an image could not be read.")
    return "checked"
  }

  private bits(bits: Value | undefined, mask: boolean) {
    if (bits !== undefined && !(mask ? [1] : [1, 2, 4, 8, 16]).includes(bits as number)) this.problem("image", `An image has ${typeof bits === "number" ? bits : "an unknown number of"} bits for each colour.`)
  }

  private async graphicsState(state: PdfDict, resources: PdfDict, text: TextState): Promise<TextState> {
    const { doc } = this
    for (const key of ["TR", "TR2"]) {
      const transfer = state.get(key)
      if (transfer === undefined) continue
      if (["Identity", "Default"].includes(doc.name(transfer) ?? "")) state.delete(key)
      else this.problem("content", "The page content uses a transfer function.")
    }
    // Only for the raster of a printing press.
    for (const key of ["HTP", "HT"]) state.delete(key)
    const blend = doc.get(state.get("BM"))
    if (blend !== undefined && (Array.isArray(blend) ? blend : [blend]).some((b) => !BLEND_MODES.has(doc.name(b) ?? ""))) this.problem("content", "The page content uses an unknown blend mode.")
    if (state.has("RI") && !INTENTS.has(doc.name(state.get("RI")) ?? "")) this.problem("content", "The page content uses an unknown rendering intent.")
    if (state.has("OPM") && doc.number(state.get("OPM")) !== 0) this.usage.overprintMode1 = true
    if (["OP", "op"].some((key) => state.has(key) && doc.get(state.get(key)) !== false)) this.usage.overprint = true
    const mask = doc.dict(state.get("SMask"))
    if (mask) await this.form(mask.get("G"), resources, { font: undefined, mode: 0 })
    else if (state.has("SMask") && doc.name(state.get("SMask")) !== "None") this.problem("content", "The page content uses a mask that could not be read.")
    const font = doc.dict(doc.array(state.get("Font"))?.[0])
    if (state.has("Font") && !font) this.problem("content", "The page content uses a font that could not be read.")
    return font ? { ...text, font } : text
  }

  async form(ref: Value | undefined, resources: PdfDict, text: TextState): Promise<Verdict> {
    const { doc } = this
    const stream = doc.stream(ref)
    if (!stream) return this.problem("content", "The page content uses a drawing that could not be read.")
    const { dict } = stream
    dict.delete("OPI")
    if (doc.name(dict.get("Subtype2")) === "PS" || dict.has("PS")) this.problem("content", "The page content contains PostScript.")
    if (dict.has("Ref")) this.problem("content", "The page content refers to another file.")
    const own = this.resourcesOf(dict, resources)
    await this.group(dict, own)
    return this.content(dict, [ref!], own, text)
  }

  /** What a page or a drawing says about how it is laid over others. */
  async group(owner: PdfDict, resources: PdfDict): Promise<Verdict> {
    const group = this.doc.dict(owner.get("Group"))
    if (owner.has("Group") && !group) return this.problem("content", "The settings for transparency could not be read.")
    return group?.has("CS") ? this.space(group.get("CS"), resources) : "checked"
  }

  /** Find a named resource. */
  private look(resources: PdfDict, category: string, name: string): Value | undefined {
    let looked = this.looked.get(resources)
    if (!looked) this.looked.set(resources, (looked = new Set()))
    looked.add(`${category} ${name}`)
    return this.doc.dict(resources.get(category))?.get(name)
  }

  private resourcesOf(owner: PdfDict, user: PdfDict): PdfDict {
    const own = this.doc.dict(owner.get("Resources"))
    if (own) return own
    let lent = this.lent.get(owner)
    if (!lent) this.lent.set(owner, (lent = { resources: new Map(user), users: new Set() }))
    lent.users.add(user)
    return lent.resources
  }

  /** Write the lent resources down, but only what is needed: a font must not end up in its own resources. */
  lendResources() {
    // What is found here is about several pages.
    this.page = undefined
    let unclear = false
    const lent: Array<readonly [owner: PdfDict, resources: PdfDict, needed: PdfDict]> = []
    const known = new Map<string, string>()
    const usersOf = new Map([...this.lent.values()].map(({ resources, users }) => [resources, users]))
    for (const [owner, { resources }] of this.lent) {
      // A drawing inside another one that was lent its resources gets them from whoever uses that one, such as several pages.
      const found = new Set([resources])
      for (const user of found) {
        this.doc.work.visit(1 + (usersOf.get(user)?.size ?? 0))
        for (const other of usersOf.get(user) ?? []) found.add(other)
      }
      const users = [...found].filter((user) => !usersOf.has(user))
      const needed: PdfDict = new Map()
      for (const entry of this.looked.get(resources) ?? []) {
        const [category, name] = [entry.slice(0, entry.indexOf(" ")), entry.slice(entry.indexOf(" ") + 1)]
        this.doc.work.visit(users.length)
        const values = users.map((user) => this.doc.dict(user.get(category))?.get(name))
        // Where it is missing, it would appear.
        const missing = values.includes(undefined) && values.some((v) => v !== undefined)
        // Mostly the same object, and following it everywhere takes long if drawings use each other.
        const different = new Map(values.map((v) => [v === undefined ? "" : this.written(v), v ?? null]))
        if (missing || (different.size > 1 && new Set([...different.values()].map((v) => this.definition(v, known))).size > 1)) unclear = true
        // The one that was read, and not another one that is the same, but whose own drawings were not lent anything.
        const value = this.doc.dict(resources.get(category))?.get(name)
        if (value === undefined) continue
        let named = needed.get(category) as PdfDict | undefined
        if (!named) needed.set(category, (named = new Map()))
        named.set(name, value)
      }
      lent.push([owner, resources, needed])
    }
    // Then every page keeps showing what it did, without the label.
    if (unclear) return void this.problem("content", "A part of the page content that is used several times does not say which resources it needs.")
    // Only now, as the definitions that are compared can contain each other.
    for (const [owner, resources, needed] of lent) {
      resources.clear()
      for (const [category, values] of needed) resources.set(category, values)
      owner.set("Resources", resources)
    }
  }

  private useFont(text: TextState, strings: ReadonlyArray<Uint8Array>): Verdict {
    const { font, mode } = text
    if (!font) return this.problem("content", "Text is shown without a font.")
    this.usage.text ||= strings.some((s) => s.length > 0)
    let use = this.usage.fonts.get(font)
    if (!use) this.usage.fonts.set(font, (use = { font, page: this.page, shown: new Set(), hidden: new Set() }))
    for (const s of strings) {
      if (s.length > MAX_STRING) continue // reported with the operands
      const key = latin1(s)
      const known = mode === 3 ? use.hidden : use.shown
      if (!s.length || known.has(key)) continue
      this.doc.keep(200 + s.length)
      known.add(key)
    }
    return "checked"
  }

  /** The glyphs of a Type 3 font are content of their own, which is also drawn where other text would be invisible. */
  async type3(font: PdfDict, resources: PdfDict, strings: ReadonlyArray<Uint8Array>): Promise<Verdict> {
    const { doc } = this
    const own = this.resourcesOf(font, resources)
    const glyphs = doc.dict(font.get("CharProcs"))
    if (this.first(font, `glyphs ${this.resourceId(own)}`))
      for (const ref of glyphs?.values() ?? []) {
        const stream = doc.stream(ref)
        if (stream) {
          await this.content(stream.dict, [ref], own, { font: undefined, mode: 0 })
          // They belong to the font, but some programs look for them at the glyph.
          const others = doc.dict(stream.dict.get("Resources"))
          if (others && others !== own) await this.content(stream.dict, [ref], others, { font: undefined, mode: 0 })
        } else this.problem("font", "A Type 3 font has a glyph that could not be read.")
      }
    let known = this.type3Fonts.get(font)
    if (!known) this.type3Fonts.set(font, (known = { names: this.type3Names(font), checked: new Set() }))
    if (!isDifferences(doc, font.get("Encoding"))) return this.problem("font", "The encoding of a Type 3 font could not be read.")
    const first = doc.integer(font.get("FirstChar"))
    const last = doc.integer(font.get("LastChar"))
    const widths = doc.array(font.get("Widths"))
    if (first === undefined || last === undefined || widths?.length !== last - first + 1) return this.problem("font", "A Type 3 font has no complete list of widths.")
    for (const s of strings)
      for (const c of s) {
        const name = known.names[c]
        if (known.checked.has(c)) continue
        known.checked.add(c)
        const ref = name === undefined || name === ".notdef" ? undefined : glyphs?.get(name)
        const stream = doc.stream(ref)
        if (!stream) return this.problem("font", "A Type 3 font has no glyph for a character that is shown.")
        const start = await doc.decode(stream).catch(() => new Uint8Array())
        const width = /^\s*([-+.\d]+)(?:\s+[-+.\d]+){1,5}\s+d[01]\b/.exec(latin1(start.subarray(0, 300)))?.[1]
        const stated = c >= first && c <= last ? (doc.number(widths[c - first]) ?? NaN) : 0
        if (width === undefined || !(Math.abs(Number(width) - stated) <= 1)) return this.problem("font", "The widths of a Type 3 font differ from its glyphs.")
      }
    return "checked"
  }
  private readonly type3Fonts = new Map<PdfDict, { readonly names: ReadonlyArray<string | undefined>; readonly checked: Set<number> }>()
  private type3Names(font: PdfDict) {
    const names: Array<string | undefined> = []
    let code = 0
    for (const v of this.doc.array(this.doc.dict(font.get("Encoding"))?.get("Differences")) ?? []) {
      const x = this.doc.get(v)
      if (typeof x === "number") code = x
      else names[code++] = nameOf(x)
    }
    return names
  }

  // -------------------------------------------------------------------------------------------
  // Operators

  private operand(v: Value) {
    for (const fault of faultsOf(v)) this.problem("content", `The page content has ${fault}.`)
  }

  async content(owner: PdfDict, streams: ReadonlyArray<Value>, resources: PdfDict, text: TextState): Promise<Verdict> {
    const { doc } = this
    if (text.font && !this.fontIds.has(text.font)) this.fontIds.set(text.font, this.fontIds.size)
    if (!this.first(owner, `${this.resourceId(resources)} ${text.mode} ${text.font ? this.fontIds.get(text.font) : ""}`)) return "checked"
    let bytes: Uint8Array
    try {
      const parts: Uint8Array[] = []
      let size = 0
      for (const s of streams) {
        const part = await doc.decode(doc.stream(s)!)
        // The same stream may be listed many times.
        doc.work.unpack(part.length, (size += part.length))
        parts.push(part, Uint8Array.of(10))
      }
      bytes = concat(parts)
      // Operators take longer than other bytes.
      doc.work.visit(4 * size)
    } catch {
      return this.problem("content", "Page content could not be read.")
    }
    const budget = new Budget(bytes.length)
    const parser = new ContentParser(bytes, budget)
    const resource = (category: string, v: Value | undefined): Value | undefined => {
      const name = nameOf(v)
      const found = name === undefined ? undefined : this.look(resources, category, name)
      if (found === undefined || doc.get(found) === undefined) this.problem("content", `The page content uses ${name ?? "something"}, which is not defined (${category}).`)
      return found
    }
    const stack: TextState[] = []
    let operands: Value[] = []
    let pending: Promise<Verdict> | Verdict | undefined
    const strings = (v: Value | undefined): Uint8Array[] => (v instanceof PdfString ? [v.bytes] : Array.isArray(v) ? v.flatMap(strings) : [])
    try {
      for (parser.skipWs(); parser.pos < bytes.length; parser.skipWs()) {
        const op = parser.value()
        if (typeof op !== "string") {
          this.operand(op)
          operands.push(op)
          continue
        }
        const [a] = operands
        const last = operands.at(-1)
        if (!OPERATORS.has(op)) {
          this.problem("content", "The page content has an unknown operator.")
        } else if ((NUMBERS[op] ?? 0) > operands.length || (op in NUMBERS && operands.some((v) => typeof v !== "number"))) {
          this.problem("content", `The page content uses the operator ${op} without the numbers that it needs.`)
        } else if (op === "q") {
          if (stack.length < 1000) stack.push(text)
          if (stack.length > 28) this.problem("content", "The page content nests graphics states more than 28 deep.")
        } else if (op === "Q") text = stack.pop() ?? text
        else if (op === "Tf") {
          const font = doc.dict(resource("Font", a))
          text = { ...text, font }
        } else if (op === "Tr") text = { ...text, mode: typeof a === "number" ? a : 0 }
        else if (op === "Tj" || op === "TJ" || op === "'" || op === '"') {
          this.useFont(text, strings(last))
          if (text.font && doc.name(text.font.get("Subtype")) === "Type3") await this.type3(text.font, resources, strings(last))
        } else if (op === "g" || op === "G") pending = this.device("Gray", resources)
        else if (op === "rg" || op === "RG") pending = this.device("RGB", resources)
        else if (op === "k" || op === "K") pending = this.device("CMYK", resources)
        else if (op === "cs" || op === "CS") await this.space(a, resources)
        else if ((op === "scn" || op === "SCN") && nameOf(last) !== undefined) await this.pattern(resource("Pattern", last), resources)
        else if (op === "sh") {
          const shading = resource("Shading", a)
          if (doc.get(shading) !== undefined) await this.shading(shading, resources)
        }
        else if (op === "gs") {
          const found = resource("ExtGState", a)
          const state = doc.dict(found)
          if (state) text = await this.graphicsState(state, resources, text)
          else if (doc.get(found) !== undefined) this.problem("content", "The page content uses a graphics state that could not be read.")
        } else if (op === "ri") {
          if (!INTENTS.has(nameOf(a) ?? "")) this.problem("content", "The page content uses an unknown rendering intent.")
        } else if (op === "Do") {
          const ref = resource("XObject", a)
          const subtype = doc.name(doc.stream(ref)?.dict.get("Subtype"))
          if (subtype === "Image") await this.image(ref!, resources)
          else if (subtype === "Form") await this.form(ref!, resources, text)
          else if (ref !== undefined) this.problem("content", "The page content contains an object of an unknown type.")
        } else if ((op === "BDC" || op === "DP") && nameOf(last) !== undefined) resource("Properties", last)
        else if (op === "BI") {
          // Its values follow. veraPDF stops at others before it.
          if (operands.length) this.problem("content", "The page content has values before an image that belong to nothing.")
          await this.inlineImage(parser, resources)
        }
        // Only then: a page can have a million of these operators.
        if (typeof pending === "object") await pending
        pending = undefined
        operands = []
        budget.release()
      }
    } catch {
      // Not a fault of the content: the document takes up too much.
      if (budget.exceeded) doc.work.exceeded ??= budget.exceeded
      this.problem("content", "Page content could not be read.")
    }
    if (parser.badBracket) this.problem("content", "The page content has a bracket that closes nothing.")
    if (parser.badReference) this.problem("content", "The page content refers to an object of the PDF.")
    if (parser.badHex) this.problem("content", "The page content has a damaged hexadecimal string.")
    return "checked"
  }

  private async pattern(ref: Value | undefined, resources: PdfDict): Promise<Verdict> {
    const { doc } = this
    if (doc.get(ref) === undefined) return "reported" // as a name that is not defined
    const stream = doc.stream(ref)
    if (stream) {
      return this.content(stream.dict, [ref!], this.resourcesOf(stream.dict, resources), { font: undefined, mode: 0 })
    }
    const pattern = doc.dict(ref)
    if (!pattern) return this.problem("content", "The page content uses a pattern that could not be read.")
    await this.shading(pattern.get("Shading"), resources)
    const state = doc.dict(pattern.get("ExtGState"))
    if (state) await this.graphicsState(state, resources, { font: undefined, mode: 0 })
    return "checked"
  }

  private async shading(ref: Value | undefined, resources: PdfDict): Promise<Verdict> {
    const shading = this.doc.dict(ref)
    return shading ? this.space(shading.get("ColorSpace"), resources) : this.problem("content", "The page content uses a shading that could not be read.")
  }

  private async inlineImage(parser: Parser, resources: PdfDict): Promise<Verdict> {
    const image: PdfDict = new Map()
    for (;;) {
      const key = parser.value()
      if (key === "ID") break
      const name = nameOf(key)
      if (name === undefined) throw new Error("bad inline image")
      const value = parser.value()
      if (typeof value === "string") throw new Error("bad inline image")
      image.set(name, value as never)
    }
    this.operand(image)
    const { doc } = this
    const entry = (short: string, long: string) => image.get(short) ?? image.get(long)
    const filter = entry("F", "Filter")
    if (filter !== undefined && (Array.isArray(filter) ? filter : [filter]).some((f) => !INLINE_FILTERS.has(nameOf(f) ?? ""))) this.problem("image", "An image in the page content is compressed in a way that PDF/A-3 does not allow.")
    if (image.has("Alternates") || image.has("OPI")) this.problem("image", "An image in the page content refers to other versions of itself.")
    if (entry("I", "Interpolate") === true) this.problem("image", "An image in the page content asks for interpolation.")
    const intent = image.get("Intent")
    if (intent !== undefined && !INTENTS.has(nameOf(intent) ?? "")) this.problem("image", "An image has an unknown rendering intent.")
    const mask = entry("IM", "ImageMask") === true
    this.bits(entry("BPC", "BitsPerComponent"), mask)
    const space = entry("CS", "ColorSpace")
    if (!mask && space !== undefined) await this.space(space, resources, true)
    parser.pos++
    const start = parser.pos
    // Without compression the length follows from the size. Otherwise the data ends at the first EI
    // that is followed by something that reads like content.
    if (filter === undefined) {
      const components = mask ? 1 : await this.componentsOf(space, resources)
      const number = (short: string, long: string) => doc.number(entry(short, long)) ?? 1
      if (components) parser.pos = start + number("H", "Height") * Math.ceil((number("W", "Width") * components * (mask ? 1 : number("BPC", "BitsPerComponent"))) / 8)
      if (!(parser.pos >= start)) throw new Error("inline image of a negative size")
    }
    const b = parser.b
    for (let i = start; i < b.length - 1; i++) {
      if (b[i] !== 0x45 || b[i + 1] !== 0x49 || (i > start && i !== parser.pos && !isSpace(b[i - 1]!)) || (i + 2 < b.length && !isSpace(b[i + 2]!))) continue
      if (i < parser.pos || b.subarray(i + 2, i + 12).some((c) => c > 126 || (c < 32 && !isSpace(c)))) {
        // Probably part of the data. But if another program sees the end here, what follows is content that nobody looked at.
        this.problem("image", "The page content has an image whose end is not clear.")
        continue
      }
      parser.pos = i + 2
      return "checked"
    }
    throw new Error("inline image without an end")
  }

  private async componentsOf(space: Value | undefined, resources: PdfDict): Promise<number | undefined> {
    const { doc } = this
    let s = doc.get(space)
    const name = nameOf(s) && (INLINE_SPACES[nameOf(s)!] ?? nameOf(s)!)
    if (name !== undefined && !DEVICE[name]) s = doc.get(this.look(resources, "ColorSpace", name))
    const device = DEVICE[(name !== undefined && DEVICE[name] ? name : nameOf(s)) ?? ""]
    if (device) return { RGB: 3, CMYK: 4, Gray: 1 }[device]
    if (!Array.isArray(s)) return undefined
    const kind = doc.name(s[0])
    if (kind === "Indexed" || kind === "I" || kind === "CalGray" || kind === "Separation") return 1
    if (kind === "CalRGB" || kind === "Lab") return 3
    return kind === "ICCBased" ? doc.number(doc.stream(s[1])?.dict.get("N")) : undefined
  }
}

/** What PDF/A allows for a string and a name, in bytes (ISO 19005-3, 6.1.13). */
const MAX_STRING = 32767
const MAX_NAME = 127

/** What is wrong with a value and everything in it, wherever it stands. Finds each kind of fault once. */
export const faultsOf = (v: Value, found = new Set<string>()): Set<string> => {
  if (typeof v === "number") {
    if (isOutOfRange(v)) found.add("a number that is too large or too small")
  } else if (v instanceof PdfString) {
    if (v.bytes.length > MAX_STRING) found.add("a text that is too long")
  } else if (v instanceof PdfName) {
    if (v.name.length > MAX_NAME) found.add("a name that is too long")
  } else if (Array.isArray(v)) for (const x of v) faultsOf(x, found)
  else if (isDict(v))
    for (const [key, x] of v) {
      if (key.length > MAX_NAME) found.add("a name that is too long")
      faultsOf(x, found)
    }
  else if (typeof v === "string") found.add("a damaged value")
  return found
}

/** Numbers that PDF/A does not allow. */
export const isOutOfRange = (n: number) => !Number.isFinite(n) || Math.abs(n) > 3.403e38 || (Number.isInteger(n) && (n > 2147483647 || n < -2147483648)) || (n !== 0 && Math.abs(n) < 1.175e-38)

const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 0 || c === 12

