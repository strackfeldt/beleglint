// Turns a PDF into PDF/A-3b as far as that is possible without changing how it looks, and says what
// stands in the way of the rest. Follows ISO 19005-3 in the reading of veraPDF; what beleglint
// cannot check counts as a problem, so that the PDF/A label is never a guess. A check returns a
// `Verdict`, so it cannot end early without saying why.
//
// test/pdf-verapdf.test.ts compares the result with veraPDF.
import { ContentReader, type DeviceSpace, faultsOf, type Verdict } from "./content.ts"
import { deflate, dict, isDict, latin1, nameOf, pdfName, type PdfDict, type PdfDocument, PdfRef, PdfString, type Stream, text, type Value, writeValue } from "./document.ts"
import { decodeText, type PdfValue } from "./extract.ts"
import { OutputProfileError } from "./errors.ts"
import { checkFont, validName } from "./fonts.ts"
import { readIcc, sRgbProfile } from "./icc.ts"
import type { Budget } from "./limits.ts"
import type { PdfProblem, PdfProblemCode } from "./types.ts"

export interface Conformance {
  readonly problems: ReadonlyArray<PdfProblem>
  readonly changes: ReadonlyArray<string>
  /** Whether the pages show any text. */
  readonly text: boolean
}

const ANNOTATIONS = new Set(
  "Text Link FreeText Line Square Circle Polygon PolyLine Highlight Underline Squiggly StrikeOut Stamp Caret Ink Popup FileAttachment Widget PrinterMark TrapNet Watermark Redact".split(" "),
)
const ACTIONS = new Set(["GoTo", "GoToR", "GoToE", "Thread", "URI", "Named", "SubmitForm"])
const NAMED_ACTIONS = new Set(["NextPage", "PrevPage", "FirstPage", "LastPage"])
const BOXES = ["MediaBox", "CropBox", "BleedBox", "TrimBox", "ArtBox"]

/** What was found and changed, each once. */
const journal = () => {
  const problems = new Map<string, PdfProblem>()
  const changes = new Set<string>()
  const problem = (code: PdfProblemCode, message: string, page?: number): Verdict => {
    const key = `${code} ${message}`
    if (!problems.has(key)) problems.set(key, { code, message, ...(page === undefined ? {} : { page }) })
    return "reported"
  }
  const remove = (from: PdfDict, key: string, change: string) => {
    if (from.delete(key)) changes.add(change)
  }
  return { problems, changes, problem, remove }
}

export const conform = async (doc: PdfDocument, outputProfile?: Uint8Array): Promise<Conformance> => {
  const { problems, changes, problem, remove } = journal()
  const root = doc.dict(doc.root)!
  const reader = new ContentReader(doc, problem)

  // Actions: what remains of a value that may hold a chain of actions.
  const checked = new Map<PdfDict, boolean>()
  const allowed = (v: Value | undefined, depth = 0): boolean => {
    if (doc.get(v) === undefined) return true
    const action = doc.dict(v)
    if (!action) return false
    let result = checked.get(action)
    if (result === undefined) {
      checked.set(action, true) // for a chain that ends in itself
      checked.set(action, (result = depth < 50 && isAllowed(action, depth)))
    }
    return result
  }
  const isAllowed = (action: PdfDict, depth: number): boolean => {
    const kind = doc.name(action.get("S"))
    if (!ACTIONS.has(kind ?? "") || (kind === "Named" && !NAMED_ACTIONS.has(doc.name(action.get("N")) ?? ""))) return false
    const next = doc.get(action.get("Next"))
    // One action or several.
    if ((Array.isArray(next) ? next : [next]).some((n) => !allowed(n as Value, depth + 1))) {
      action.delete("Next")
      changes.add(ACTION)
    }
    return true
  }
  const ACTION = "Removed actions that PDF/A-3 forbids, such as JavaScript."
  const cleanActions = (from: PdfDict, keys: ReadonlyArray<string>) => {
    remove(from, "AA", ACTION)
    // Instead of an action, the document can also name the place where it opens.
    for (const key of keys) if (!(key === "OpenAction" && doc.array(from.get(key))) && !allowed(from.get(key))) remove(from, key, ACTION)
  }

  // --- Catalog -------------------------------------------------------------------------------
  root.set("Type", pdfName("Catalog"))
  cleanActions(root, ["OpenAction"])
  for (const key of ["Version", "Extensions", "Perms"]) root.delete(key)
  remove(root, "Requirements", "Removed the list of requirements for PDF viewers.")
  if (doc.get(root.get("NeedsRendering")) === true) problem("form", "The pages are drawn by an XFA form.")
  root.delete("NeedsRendering")
  const names = doc.dict(root.get("Names"))
  if (names) {
    remove(names, "JavaScript", ACTION)
    remove(names, "AlternatePresentations", "Removed the settings for presentations.")
    remove(names, "Renditions", "Removed media.")
  }
  const outlines = new Set<PdfDict>()
  const outline = [doc.dict(doc.dict(root.get("Outlines"))?.get("First"))]
  while (outline.length) {
    const item = outline.pop()
    if (!item) continue
    if (outlines.has(item)) {
      problem("structure", "The bookmarks contain a part of themselves several times.")
      continue
    }
    outlines.add(item)
    cleanActions(item, ["A"])
    outline.push(doc.dict(item.get("First")), doc.dict(item.get("Next")))
  }

  // Layers
  const layers = doc.dict(root.get("OCProperties"))
  if (layers) {
    const unread = [layers, layers.get("D"), ...(doc.array(layers.get("Configs")) ?? [])].some((v) => {
      const settings = doc.dict(v)
      return !settings || ["OCGs", "Configs", "Order"].some((key) => settings.has(key) && !doc.array(settings.get(key)))
    })
    // Layers that are missing cannot be shown or hidden.
    const listed = (doc.array(layers.get("OCGs")) ?? []).filter((g) => doc.get(g) !== undefined)
    const groups = listed.filter((g): g is PdfRef => g instanceof PdfRef)
    layers.set("OCGs", listed)
    if (unread || listed.length > groups.length || groups.some((g) => !(doc.get(doc.dict(g)?.get("Name")) instanceof PdfString))) problem("structure", "The list of layers could not be read.")
    // Each one once: with a second entry for the same one, two would have the same name.
    const main = doc.dict(layers.get("D"))
    const more = new Map((doc.array(layers.get("Configs")) ?? []).map((c) => [doc.dict(c), c]))
    more.delete(main)
    more.delete(undefined)
    if (layers.has("Configs")) layers.set("Configs", [...more.values()])
    const configs = [main, ...more.keys()]
    const nameOf = (config: PdfDict | undefined) => {
      const name = doc.get(config?.get("Name"))
      return name instanceof PdfString ? (decodeText(name) ?? "") : ""
    }
    const taken = new Set(configs.map(nameOf))
    const used = new Set<string>()
    let next = 1
    configs.forEach((config) => {
      if (!config) return
      remove(config, "AS", "Removed the automatic switching of layers.")
      const name = nameOf(config)
      if (!name || used.has(name)) {
        while (taken.has(`Layers ${next}`)) next++
        config.set("Name", text(`Layers ${next++}`) as unknown as PdfValue)
      }
      used.add(name)
      const order = doc.array(config.get("Order"))
      if (order) {
        const listed = new Set<number>()
        const lists = new Set<ReadonlyArray<PdfValue>>()
        const visit = (v: Value) => {
          const list = doc.array(v)
          if (v instanceof PdfRef && !list) listed.add(v.num)
          else if (list && !lists.has(list)) {
            lists.add(list)
            list.forEach(visit)
          }
        }
        visit(order)
        config.set("Order", [...order.filter((v) => doc.get(v) !== undefined), ...groups.filter((g) => !listed.has(g.num))])
      }
    })
  }

  // --- Forms ---------------------------------------------------------------------------------
  /** Fields whose fields above come to an end. */
  const grounded = new Set<PdfDict>()
  const checkParents = (field: PdfDict): Verdict => {
    const above = new Set<PdfDict>()
    for (let f: PdfDict | undefined = field; f && !grounded.has(f); f = doc.dict(f.get("Parent"))) {
      if (above.has(f)) return problem("form", "A field of the form is a part of itself.")
      above.add(f)
    }
    for (const f of above) grounded.add(f)
    return "checked"
  }
  /** An entry that form fields take from the field above. */
  const inherited = (field: PdfDict, key: string): Value | undefined => {
    if (checkParents(field) === "reported") return undefined
    let from: PdfDict | undefined = field
    for (; from && !from.has(key); from = doc.dict(from.get("Parent"))) doc.work.visit(1)
    return from?.get(key)
  }
  const form = doc.dict(root.get("AcroForm"))
  if (form) {
    if (form.has("XFA")) {
      if (doc.array(form.get("Fields"))?.length) remove(form, "XFA", "Removed the XFA version of the form.")
      else problem("form", "The pages are drawn by an XFA form.")
    }
    const fields = new Set<PdfDict>()
    let filled = false
    const unread = (v: Value | undefined, is: unknown) => {
      if (!is && doc.get(v) !== undefined) problem("form", "The fields of the form could not be read.")
    }
    unread(form.get("Fields"), doc.array(form.get("Fields")))
    const queue = [...(doc.array(form.get("Fields")) ?? [])]
    while (queue.length) {
      const v = queue.pop()
      const field = doc.dict(v)
      unread(v, field)
      unread(field?.get("Kids"), doc.array(field?.get("Kids")))
      if (!field) continue
      if (fields.has(field)) {
        problem("form", "The form contains a field several times.")
        continue
      }
      fields.add(field)
      checkParents(field)
      remove(field, "AA", ACTION)
      const value = doc.get(field.get("V"))
      // A finished signature is refused before (isSigned).
      if (doc.name(inherited(field, "FT")) === "Sig" && isDict(value)) problem("form", "The form has a signature that is not finished.")
      filled ||= value instanceof PdfString ? value.bytes.length > 0 : Array.isArray(value) || doc.stream(field.get("V")) !== undefined
      for (const kid of doc.array(field.get("Kids")) ?? []) queue.push(kid)
    }
    // It has programs draw the fields themselves, so what is stored may be old or empty.
    if (filled && doc.get(form.get("NeedAppearances")) === true) problem("form", "The form leaves it to the PDF viewer to draw its filled fields. Flatten the form, or save it with the appearance of its fields.")
    else form.delete("NeedAppearances")
  }

  // --- Pages ---------------------------------------------------------------------------------
  const pages: PdfDict[] = []
  const kids: PdfRef[] = []
  const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"]
  /** What each node had of its own. */
  const own = new Map<PdfDict, { readonly keys: ReadonlySet<string>; readonly given: string }>()
  interface Place {
    readonly v: Value | undefined
    readonly inherited: PdfDict
    /** The nodes above. */
    readonly above: Above | undefined
  }
  interface Above {
    readonly node: PdfDict
    readonly above: Above | undefined
  }
  const open: Place[] = [{ v: root.get("Pages"), inherited: new Map(), above: undefined }]
  while (open.length) visitPages(open.pop()!)
  function visitPages({ v, inherited, above }: Place): Verdict {
    const node = doc.dict(v)
    if (!node) return problem("structure", "A part of the list of pages could not be read.")
    const known = own.get(node)
    const keys = known?.keys ?? new Set(node.keys())
    const given = writeValue(new Map([...inherited].filter(([key]) => !keys.has(key))), (r) => String(r.num))
    doc.work.object(given.length)
    const isPage = doc.name(node.get("Type")) === "Page" || (!keys.has("Kids") && doc.name(node.get("Type")) !== "Pages")
    for (let up = above; up; up = up.above) {
      doc.work.visit(1)
      if (up.node === node) return problem("structure", "The list of pages contains itself.")
    }
    if (known && isPage) {
      // The same page may stand in several places. Where it looks different, it is a page of its own.
      if (known.given === given) kids.push(doc.refTo(v!))
      else {
        const copy: PdfDict = new Map([...node].filter(([key]) => keys.has(key)))
        doc.work.object(200 + 100 * copy.size)
        for (const key of INHERITED) if (!copy.has(key) && inherited.has(key)) copy.set(key, inherited.get(key)!)
        copy.set("Type", pdfName("Page"))
        pages.push(copy)
        kids.push(doc.add(copy))
      }
      return "checked"
    }
    if (!known) own.set(node, { keys, given })
    const passed: PdfDict = new Map(inherited)
    for (const key of INHERITED) if (node.has(key)) passed.set(key, node.get(key)!)
    if (isPage) {
      if (keys.has("Kids")) return problem("structure", "A part of the list of pages could not be read.")
      node.set("Type", pdfName("Page"))
      // Pages must name their resources themselves.
      for (const [key, value] of passed) node.set(key, value)
      pages.push(node)
      kids.push(doc.refTo(v!))
      return "checked"
    }
    const below = doc.array(node.get("Kids"))
    if (!below) return problem("structure", "A part of the list of pages could not be read.")
    for (const kid of [...below].reverse()) open.push({ v: kid, inherited: passed, above: { node, above } })
    return "checked"
  }
  // A new list, as the old one may be wrong about its parts and their number.
  const list = doc.add(dict({ Type: pdfName("Pages"), Kids: kids, Count: kids.length }))
  for (const page of pages) page.set("Parent", list)
  root.set("Pages", list)
  if (!pages.length) problem("structure", "The PDF has no pages.")

  for (const [i, page] of pages.entries()) {
    reader.page = i + 1
    cleanActions(page, [])
    remove(page, "PresSteps", "Removed the settings for presentations.")
    for (const key of BOXES) {
      const box = doc.array(page.get(key))?.map((v) => doc.number(v) ?? NaN)
      if (key === "MediaBox" || page.has(key) ? box?.length !== 4 : false) problem("structure", "The size of a page is damaged.", i + 1)
      else if (box && [Math.abs(box[2]! - box[0]!), Math.abs(box[3]! - box[1]!)].some((n) => !(n >= 3 && n <= 14400))) problem("structure", "A page is too small or too large.", i + 1)
    }
    let resources = doc.dict(page.get("Resources"))
    if (!resources) page.set("Resources", (resources = new Map()))
    const contents = doc.get(page.get("Contents"))
    const parts = Array.isArray(contents) ? contents : page.has("Contents") ? [page.get("Contents")!] : []
    const streams = parts.filter((s) => doc.stream(s))
    if (parts.some((s) => !doc.stream(s) && doc.get(s) !== undefined)) problem("content", "Page content could not be read.", i + 1)
    await reader.group(page, resources)
    await reader.content(page, streams, resources, { font: undefined, mode: 0 })

    // A small picture of the page, which programs draw themselves.
    if (doc.stream(page.get("Thumb"))) await reader.image(page.get("Thumb")!, resources)
    else page.delete("Thumb")

    const annotations = doc.get(page.get("Annots"))
    if (annotations !== undefined && !Array.isArray(annotations)) problem("annotation", "The annotations of a page could not be read.", i + 1)
    for (const ref of Array.isArray(annotations) ? annotations : []) {
      const annotation = doc.dict(ref)
      if (annotation) await visitAnnotation(annotation, i + 1)
      else if (doc.get(ref) !== undefined) problem("annotation", "The annotations of a page could not be read.", i + 1)
    }
  }

  async function visitAnnotation(a: PdfDict, page: number): Promise<Verdict> {
    const subtype = doc.name(a.get("Subtype"))
    if (subtype === "Widget" && checkParents(a) === "reported") return "reported"
    if (!ANNOTATIONS.has(subtype ?? "")) return problem("annotation", `An annotation has the type ${subtype ?? "undefined"}, which PDF/A-3 does not allow.`, page)
    if (subtype === "Widget") remove(a, "A", ACTION)
    cleanActions(a, ["A", "PA"])
    const flags = a.has("F") ? doc.integer(a.get("F")) : 0
    if (flags === undefined) return problem("annotation", "The settings of an annotation could not be read.", page)
    if (subtype !== "Popup" || a.has("F")) {
      if (flags & (1 | 2 | 32 | 256)) return problem("annotation", "An annotation is hidden.", page)
      if (!(flags & 4)) {
        a.set("F", flags | 4)
        changes.add("Annotations such as links and form fields are now also printed.")
      }
    }
    const appearance = doc.dict(a.get("AP"))
    if (!appearance) {
      if (a.has("AP")) return problem("annotation", `An annotation (${subtype}) does not say what it looks like.`, page)
      const [x0, y0, x1, y1] = (doc.array(a.get("Rect")) ?? []).map((v) => doc.number(v))
      if (subtype !== "Popup" && subtype !== "Link" && !(x0 !== undefined && y0 !== undefined && x0 === x1 && y0 === y1)) problem("annotation", `An annotation (${subtype}) does not say what it looks like.`, page)
      return "checked"
    }
    for (const key of [...appearance.keys()]) if (key !== "N") appearance.delete(key)
    const normal = appearance.get("N")
    const button = subtype === "Widget" && doc.name(inherited(a, "FT")) === "Btn"
    const states = !doc.stream(normal) && doc.dict(normal)
    // A push button has one look, but PDF/A wants a list of states for every button.
    if (button && !(states && states.size && [...states.values()].every((look) => doc.stream(look)))) return problem("form", "A button of the form has no states.", page)
    if (!button && states) return problem("annotation", `An annotation (${subtype}) does not say what it looks like.`, page)
    if (!states && !doc.stream(normal)) return problem("annotation", `An annotation (${subtype}) does not say what it looks like.`, page)
    for (const look of states ? states.values() : [normal!]) await reader.form(look, new Map(), { font: undefined, mode: 0 })
    return "checked"
  }
  reader.lendResources()

  // --- Fonts ---------------------------------------------------------------------------------
  for (const use of reader.usage.fonts.values()) await checkFont(doc, use, (code, message) => problem(code, message, use.page))

  // --- Colours -------------------------------------------------------------------------------
  await defineColours()
  async function defineColours() {
    const { usage } = reader
    const intents = (doc.array(root.get("OutputIntents")) ?? []).map((v) => doc.dict(v)).filter((v) => v !== undefined)
    const profileOf = async (v: Value | undefined) => {
      const stream = doc.stream(v)
      const icc = stream && readIcc(await doc.decode(stream).catch(() => new Uint8Array()))
      return icc && icc.space !== "Lab" && ["prtr", "mntr"].includes(icc.deviceClass) && doc.number(stream.dict.get("N")) === icc.components ? { ref: v!, space: icc.space } : undefined
    }
    // Sources of a definition: the option, then what the file has, then sRGB.
    const profiles: Array<{ readonly ref: Value; readonly space: DeviceSpace }> = []
    if (outputProfile) {
      const icc = readIcc(outputProfile)
      if (!icc || icc.space === "Lab" || !["prtr", "mntr"].includes(icc.deviceClass)) throw new OutputProfileError("outputProfile must be an ICC profile of a printer or monitor, version 4 or older.")
      profiles.push({ ref: await doc.addCompressed(dict({ N: icc.components }), outputProfile), space: icc.space })
    }
    for (const kind of ["GTS_PDFA1", "GTS_PDFX"])
      for (const intent of intents) {
        const found = doc.name(intent.get("S")) === kind && (await profileOf(intent.get("DestOutputProfile")))
        if (found) profiles.push(found)
      }
    const cmyk = profiles.find((p) => p.space === "CMYK")
    const rgb = profiles.find((p) => p.space === "RGB")
    const needsCmyk = usage.device.CMYK.size > 0
    if (needsCmyk && !cmyk) problem("color", "The PDF uses CMYK colours without a profile that defines them. Pass their ICC profile as outputProfile.")

    // The output intent defines one device colour space, and default colour spaces the other one.
    let intent = outputProfile ? profiles[0]! : needsCmyk && cmyk && !(rgb && usage.device.RGB.size) ? cmyk : (rgb ?? (usage.device.RGB.size ? undefined : profiles[0]))
    intent ??= { ref: await doc.addCompressed(dict({ N: 3 }), sRgbProfile()), space: "RGB" }
    const define = async (space: "RGB" | "CMYK", known: (typeof profiles)[number] | undefined) => {
      const users = usage.device[space]
      if (!users.size || intent!.space === space) return
      const ref = known?.ref ?? (space === "RGB" ? await doc.addCompressed(dict({ N: 3 }), sRgbProfile()) : undefined)
      if (ref === undefined) return
      const definition = doc.add([pdfName("ICCBased"), ref as PdfRef])
      for (const resources of users) {
        const spaces: PdfDict = new Map(doc.dict(resources.get("ColorSpace")))
        spaces.set(`Default${space}`, definition)
        resources.set("ColorSpace", spaces)
      }
      if (space === "CMYK") usage.iccCmyk = true
    }
    await define("RGB", rgb)
    await define("CMYK", cmyk)
    if (usage.iccCmyk && usage.overprint && usage.overprintMode1) problem("color", "The PDF overprints CMYK colours in a way that PDF/A-3 does not allow.")
    const sRgb = doc.stream(intent.ref) && !profiles.includes(intent)
    const old = intents.find((x) => doc.name(x.get("S")) === "GTS_PDFA1" && x.get("DestOutputProfile") === intent!.ref)
    const existing = old && dict(Object.fromEntries(["Type", "S", "OutputCondition", "OutputConditionIdentifier", "RegistryName", "Info", "DestOutputProfile"].map((key) => [key, old.get(key)])))
    const condition = sRgb ? "sRGB" : "Custom"
    root.set("OutputIntents", [
      existing ?? dict({ Type: pdfName("OutputIntent"), S: pdfName("GTS_PDFA1"), OutputConditionIdentifier: text(condition), Info: text(condition), DestOutputProfile: intent.ref }),
    ])
  }

  const tree = doc.dict(root.get("StructTreeRoot"))
  // Level B asks nothing else of the structure, but programs that follow it must come to an end.
  if (tree && isEndless(doc, tree)) problem("structure", "The logical structure of the document contains itself.")
  const roles = doc.dict(tree?.get("RoleMap"))
  if (roles) tree!.set("RoleMap", new Map([...roles].map(([key, v]) => [utf8(key), nameOf(v) === undefined ? v : pdfName(utf8(nameOf(v)!))])))

  return { problems: [...problems.values()], changes: [...changes], text: reader.usage.text }
}

/** Whether an element of the structure is below itself. */
const isEndless = (doc: PdfDocument, tree: PdfDict): boolean => {
  /** True while the elements below are looked at. */
  const seen = new Map<PdfDict, boolean>()
  const open: Array<{ readonly element: PdfDict; readonly done: boolean }> = [{ element: tree, done: false }]
  while (open.length) {
    const { element, done } = open.pop()!
    doc.work.visit(1)
    if (done) seen.set(element, false)
    else if (seen.get(element)) return true
    else if (!seen.has(element)) {
      seen.set(element, true)
      open.push({ element, done: true })
      const k = element.get("K")
      for (const v of doc.array(k) ?? [k]) {
        const child = doc.dict(v)
        if (child) open.push({ element: child, done: false })
      }
    }
  }
  return false
}

/** The rules for every object. For the finished document, as they also hold for what was added and changed. */
export const conformObjects = (doc: PdfDocument): Pick<Conformance, "problems" | "changes"> => {
  const { problems, changes, problem, remove } = journal()
  const root = doc.dict(doc.root)
  const visit = (v: Value, inside = true) => {
    const own = nameOf(v)
    if (own !== undefined) {
      if (!validName(own)) problem("structure", "The PDF has a name that is not UTF-8.")
    } else if (Array.isArray(v)) v.forEach((x) => visit(x))
    else if (isDict(v)) {
      for (const [key, x] of v) {
        const name = nameOf(x)
        // Labels only; what refers to them compares them with each other.
        if (name !== undefined && (key === "BaseFont" || key === "FontName")) v.set(key, pdfName(name.replace(/[^!-~]/g, "_")))
        else if (name !== undefined && key === "S") v.set(key, pdfName(utf8(name)))
        // The standard wants an object of its own here, and veraPDF stops without one.
        else if (key === "NS" && isDict(x)) v.set(key, doc.add(x))
        if (!validName(key)) problem("structure", "The PDF has a name that is not UTF-8.")
        visit(v.get(key)!)
      }
      // Descriptions of single parts would have to follow the rules for the main one.
      if (v !== root && isMetadata(doc, v)) remove(v, "Metadata", "Removed the metadata of single images and fonts.")
      const hasFiles = filesOf(doc, v).length > 0
      if (nameOf(v.get("Type")) === "Filespec" && !hasFiles) problem("structure", "The PDF refers to a file that is not part of it.")
      // Written out in another object, it is a second one, even with the same contents.
      if (hasFiles && (inside || !listed.has(v))) problem("structure", "The PDF still uses an attached file that was removed from its list, such as an invoice that was replaced.")
      // Optional lists of the glyphs in a font, which are often wrong.
      if (nameOf(v.get("Type")) === "FontDescriptor" || ["FontFile", "FontFile2", "FontFile3"].some((key) => doc.stream(v.get(key)) && !isDrawing(doc, v.get(key)))) for (const key of ["CIDSet", "CharSet"]) v.delete(key)
    }
  }
  // Each file must be listed, which a file that was taken out of the list is not if something else still refers to it.
  const listed = new Set((doc.array(root?.get("AF")) ?? []).map((v) => doc.dict(v)))
  const visited = new Set<number>()
  for (let before = -1; before !== visited.size; ) {
    before = visited.size
    for (const n of doc.used()) {
      if (visited.has(n)) continue
      visited.add(n)
      const { value, stream } = doc.objects.get(n)!
      visit(value, false)
      if (stream && isDict(value) && ["F", "FFilter", "FDecodeParms"].some((k) => value.has(k))) problem("structure", "The PDF keeps a part of its data in another file.")
    }
  }
  // Only now, when nothing changes any more.
  const used = doc.used()
  for (const v of [doc.trailer(used.length + 1, text("")), ...used.map((n) => doc.objects.get(n)!.value)]) for (const fault of faultsOf(v)) problem("structure", `The PDF has ${fault}.`)
  for (const filter of new Set(filtersOf(doc, used))) if (!FILTERS.has(filter)) problem("structure", `The PDF uses the compression ${filter}, which PDF/A-3 does not allow.`)
  if (used.length > 8_388_607) problem("structure", "The PDF has too many objects.")
  return { problems: [...problems.values()], changes: [...changes] }
}

/** The contents that belong to a description of a file (/EF). A drawing or the like can have the name EF, too. */
export const filesOf = (doc: PdfDocument, v: PdfDict): Stream[] => {
  if (doc.stream(v.get("EF"))) return []
  const files = doc.dict(v.get("EF"))
  return ["UF", "F", "DOS", "Mac", "Unix"].map((key) => doc.stream(files?.get(key))).filter((s) => s !== undefined)
}

const isDrawing = (doc: PdfDocument, v: Value | undefined) => ["Form", "Image"].includes(doc.name(doc.stream(v)?.dict.get("Subtype")) ?? "")

/** Whether /Metadata describes this dictionary. In a list of resources, it is only the name of a drawing or the like. */
const isMetadata = (doc: PdfDocument, owner: PdfDict) => {
  const dict = doc.stream(owner.get("Metadata"))?.dict
  if (!dict) return false
  const type = doc.name(dict.get("Type"))
  if (type !== undefined) return type === "Metadata"
  return doc.name(dict.get("Subtype")) === "XML" || nameOf(owner.get("Type")) !== undefined || nameOf(owner.get("Subtype")) !== undefined
}

/** Old programs wrote names in the encoding of the system; PDF/A wants UTF-8. */
const utf8 = (name: string) => (validName(name) ? name : latin1(new TextEncoder().encode(name)))

/** Replaces LZW, which PDF/A forbids, before anything is read. */
export const replaceLzw = async (doc: PdfDocument): Promise<void> => {
  for (const { value, stream } of doc.objects.values()) {
    if (!stream || !isDict(value)) continue
    const filter = doc.get(value.get("Filter"))
    const filters = (Array.isArray(filter) ? filter : [filter]).map((f) => doc.name(f as Value))
    const at = filters.findIndex((f) => f === "LZWDecode" || f === "LZW")
    const identity = filters.findIndex((f) => f === "Crypt")
    if (at < 0 && identity < 0) continue
    const parms = doc.get(value.get("DecodeParms"))
    const each = filters.map((_, i) => doc.dict(Array.isArray(parms) ? parms[i] : i ? undefined : (parms as Value)))
    const rebuild = (from: number, data: Uint8Array) => {
      stream.data = data
      value.set("Filter", filters.slice(from).map((f) => pdfName(f ?? "")))
      value.set("DecodeParms", each.slice(from).map((p) => p ?? null))
    }
    try {
      if (at < 0) {
        if (identity === 0 && (doc.name(each[0]?.get("Name")) ?? "Identity") === "Identity") rebuild(1, stream.data)
        continue
      }
      const before: Stream = { dict: dict({ Filter: filters.slice(0, at).map((f) => pdfName(f ?? "")), DecodeParms: each.slice(0, at).map((p) => p ?? null) }), data: stream.data }
      const data = await deflate(lzw(at ? await doc.decode(before) : stream.data, doc.number(each[at]?.get("EarlyChange")) ?? 1, doc.work))
      filters[at] = "FlateDecode"
      if (each[at]) each[at] = new Map([...each[at]].filter(([k]) => k !== "EarlyChange"))
      rebuild(at, data)
    } catch {
      // Stays as it is; the check of the filters reports it.
    }
  }
}

const lzw = (data: Uint8Array, early: number, budget: Budget): Uint8Array => {
  let out = new Uint8Array(data.length + 4096)
  let size = 0
  budget.unpack(out.length, out.length)
  const starts = new Int32Array(4097)
  const lengths = new Int32Array(4097)
  let next = 258
  let width = 9
  let previous = -1
  let bits = 0
  let held = 0
  const put = (from: number, length: number) => {
    if (size + length + 1 > out.length) {
      const larger = new Uint8Array((size + length) * 2)
      budget.unpack(larger.length - out.length, size)
      larger.set(out)
      out = larger
    }
    for (let i = 0; i < length; i++) out[size + i] = out[from + i]!
  }
  for (const byte of data) {
    bits = (bits << 8) | byte
    held += 8
    if (held < width) continue
    held -= width
    const code = (bits >> held) & ((1 << width) - 1)
    bits &= (1 << held) - 1
    if (code === 257) break
    if (code === 256) {
      next = 258
      width = 9
      previous = -1
      continue
    }
    const start = size
    if (code < 256) {
      put(0, 1)
      out[size] = code
      size += 1
    } else if (code < next) {
      put(starts[code]!, lengths[code]!)
      size += lengths[code]!
    } else if (previous >= 0) {
      const length = size - previous
      put(previous, length)
      out[size + length] = out[previous]!
      size += length + 1
    } else throw new Error("bad LZW data")
    // Each code adds the sequence before it and its own first byte, which follow each other in the output.
    if (previous >= 0 && next < 4096) {
      starts[next] = previous
      lengths[next] = start - previous + 1
      next++
    }
    previous = start
    if (next + early >= 1 << width && width < 12) width++
  }
  return out.slice(0, size)
}

/** Filters that PDF/A-3 allows. */
const FILTERS = new Set(["ASCIIHexDecode", "ASCII85Decode", "FlateDecode", "RunLengthDecode", "CCITTFaxDecode", "JBIG2Decode", "DCTDecode", "JPXDecode"])
const filtersOf = (doc: PdfDocument, objects: ReadonlyArray<number>): string[] =>
  objects.flatMap((n) => {
    const { value, stream } = doc.objects.get(n)!
    if (!stream || !isDict(value)) return []
    const filter = doc.get(value.get("Filter"))
    return (filter === undefined ? [] : Array.isArray(filter) ? filter : [filter]).map((f) => doc.name(f as Value) ?? "undefined")
  })
