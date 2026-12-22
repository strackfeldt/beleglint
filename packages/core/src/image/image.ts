// Compiled forms of the shipped rule files, made when this package is built (write.ts) so that the
// first validation of a process does not have to read a megabyte of XML. An image is only used for
// exactly the files it was made from; for others, and wherever there are no images, the rule files
// are compiled as usual, to the same effect.
import { fragment } from "../fast/document.ts"
import type { Ast } from "../fast/parse.ts"
import { attributeValue } from "../fast/tree.ts"
import type { CheckInfo, ParticleInfo, SchemaSource, TypeInfo } from "../fast/xsd.ts"
import type { UserFunction } from "../fast/xpath.ts"
import { readMessage, scoped, type CompiledAssert, type CompiledPattern, type CompiledRule, type CompiledSchematron, type Flag, type Scoped } from "../schematron/compile.ts"
import { nativeFunction, type CompiledFunctions, type NativeFunction } from "../schematron/functions.ts"
import { Scope, type Let } from "../schematron/lets.ts"
import { patternToSelect } from "../schematron/match.ts"
import { AstReader } from "./ast.ts"

/** Rule files by path, with the `checksum` of each. */
type Sources = Readonly<Record<string, number>>

/** An attribute's value: where it is written ([from, to, number of the file]), or as it is. */
export type Text = string | readonly [number, number, number?]

export const FLAGS: ReadonlyArray<Flag> = ["fatal", "error", "warning", "information"]

/** Name, value, syntax tree. */
export type LetImage = readonly [string, Text, number]
/**
 * Id, flag, whether it is a report, test, syntax tree, content (from, to, number of the file), and the
 * expression to evaluate if it is not the test (errata.ts).
 */
export type AssertImage = readonly [string, number, 0 | 1, Text, number, number, number, number, string?]
/** Context, syntax tree of the selection, lets, asserts. */
export type RuleImage = readonly [Text, number, ReadonlyArray<LetImage>, ReadonlyArray<AssertImage>]

export interface SchematronImage {
  readonly kind: "schematron"
  /** The rule file it is an image of. */
  readonly file: string
  readonly sources: Sources
  readonly title: string
  readonly namespaces: CompiledSchematron["namespaces"]
  readonly functions: Pick<CompiledFunctions, "namespaces" | "moduleImports" | "native"> & {
    /** By key; a string is the name of a native one. */
    readonly definitions: ReadonlyArray<readonly [string, string | (Omit<UserFunction, "ast"> & { readonly code?: number })]>
  }
  readonly lets: ReadonlyArray<LetImage>
  readonly patterns: ReadonlyArray<readonly [string | null, ReadonlyArray<RuleImage>]>
  readonly strings: ReadonlyArray<string>
  readonly code: string
}

/**
 * An element: local name, index of its type, index of [namespace, min, max] in `uses`.
 * A group: 0 for a sequence or 1 for a choice, min, max, items.
 */
export type ParticleImage = readonly [string, number, number] | readonly [0 | 1, number, number | null, ReadonlyArray<ParticleImage>]

export interface SchemaImage {
  readonly kind: "schema"
  readonly file: string
  readonly sources: Sources
  readonly namespaces: ReadonlyArray<string>
  /** `{namespace}local` → index of the type. */
  readonly roots: Readonly<Record<string, number>>
  readonly uses: ReadonlyArray<readonly [string | null, number, number | null]>
  readonly checks: ReadonlyArray<CheckInfo>
  /** Name, index of the check or -1, required. */
  readonly attributes: ReadonlyArray<ReadonlyArray<readonly [string, number, boolean]>>
  /** Index of the attributes, then the index of a check, or the children. */
  readonly types: ReadonlyArray<readonly [number, (number | ParticleImage)?] | null>
}

export type Image = SchematronImage | SchemaImage

/** Read the image of a rule file; undefined if it is anything else. */
export const readImage = (json: string, kind: Image["kind"], file: string): Image | undefined => {
  try {
    const image = JSON.parse(json) as Image | null
    return image?.kind === kind && image.file === file && file in image.sources ? image : undefined
  } catch {
    return undefined
  }
}

/** Tells whether a file is the one that was compiled. */
export const checksum = (bytes: Uint8Array): number => {
  const { buffer, byteOffset } = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice()
  const words = new Int32Array(buffer, byteOffset, bytes.length >> 2)
  let h = bytes.length
  let i = 0
  // Several words at a time: this runs over half a megabyte before the engine has optimised it.
  for (; i + 8 <= words.length; i += 8)
    h =
      (Math.imul(h ^ (h >>> 15), 0x9e3779b1) +
        Math.imul(words[i]!, 0x85ebca77) +
        Math.imul(words[i + 1]!, 0xc2b2ae3d) +
        Math.imul(words[i + 2]!, 0x27d4eb2f) +
        Math.imul(words[i + 3]!, 0x165667b1) +
        Math.imul(words[i + 4]!, 0x9e3779b9) +
        Math.imul(words[i + 5]!, 0xcc9e2d51) +
        Math.imul(words[i + 6]!, 0x1b873593) +
        Math.imul(words[i + 7]!, 0x38495ab5)) |
      0
  for (i *= 4; i < bytes.length; i++) h = Math.imul(h ^ (h >>> 15) ^ bytes[i]!, 0x9e3779b1)
  return h >>> 0
}

export const openSchema = (image: SchemaImage): SchemaSource => {
  const particle = (p: ParticleImage): ParticleInfo => {
    if (p.length === 4) return { kind: p[0] === 0 ? "sequence" : "choice", min: p[1], max: p[2], items: p[3].map(particle) }
    const [namespace, min, max] = image.uses[p[2]]!
    return { kind: "element", namespace, local: p[0], type: String(p[1]), min, max }
  }
  return {
    root: (namespace, local) => image.roots[`{${namespace ?? ""}}${local}`]?.toString(),
    type: (key): TypeInfo | undefined => {
      const type = image.types[+key]
      if (!type) return undefined
      const attributes = image.attributes[type[0]]!.map(([name, check, required]) => ({ name, check: image.checks[check] ?? null, required }))
      const content = type[1]
      return content === undefined ? { attributes } : typeof content === "number" ? { attributes, text: image.checks[content]! } : { attributes, children: particle(content) }
    },
    knows: (namespace) => image.namespaces.includes(namespace),
  }
}

/** The start tag of the document element: it declares the prefixes that messages may use. */
export const rootTag = (source: string) => {
  const start = source.search(/<[A-Za-z_]/)
  return source.slice(start, source.indexOf(">", start) + 1)
}

/**
 * @param read the text of a rule file
 * @param compile compiles the files, for fontoxpath
 */
export const openSchematron = (image: SchematronImage, read: (path: string) => string, compile: () => CompiledSchematron): CompiledSchematron => {
  const reader = new AstReader(image.code, image.strings)
  const paths = Object.keys(image.sources)
  const sources: string[] = []
  const sourceOf = (file: number) => (sources[file] ??= read(paths[file]!))
  const textOf = (t: Text) => (typeof t === "string" ? t : attributeValue(sourceOf(t[2] ?? 0).slice(t[0], t[1])))
  const letOf = ([name, value, code]: LetImage): Let => ({
    name,
    get value() {
      return textOf(value)
    },
    ast: () => reader.read(code),
  })
  const globals = image.lets.map(letOf)

  const assertOf = ([id, flag, report, test, code, from, to, file, own]: AssertImage, locals: ReadonlyArray<Let>): CompiledAssert => {
    let message: CompiledAssert["message"] | undefined
    let source: string | undefined
    const scope: Scoped = {
      get expr() {
        return own ?? textOf(test)
      },
      ast: () => reader.readTest(code),
      globals,
      locals,
    }
    const assert: CompiledAssert = {
      id,
      flag: FLAGS[flag]!,
      kind: report ? "report" : "assert",
      get test() {
        return (source ??= textOf(test))
      },
      get expr() {
        return new Scope(globals, locals).prefixFor(scope.expr) + `(${scope.expr})`
      },
      get message() {
        return (message ??= readMessage(fragment(rootTag(sourceOf(file)), sourceOf(file).slice(from, to))))
      },
      get messagePrelude() {
        return new Scope(globals, locals).prefixFor(...this.message.flatMap((m) => (m.kind === "value-of" ? [m.expr] : [])))
      },
    }
    scoped.set(assert, scope)
    return assert
  }

  const ruleOf = ([context, code, lets, asserts]: RuleImage): CompiledRule => {
    const locals = lets.map(letOf)
    let made: ReadonlyArray<CompiledAssert> | undefined
    const scope: Scoped = {
      get expr() {
        return patternToSelect(textOf(context))
      },
      ast: () => reader.read(code),
      globals,
      locals,
      tests: { count: asserts.length, isReport: (i) => asserts[i]![2] === 1, ast: (i) => reader.readTest(asserts[i]![4]), needs: (i) => reader.needs(asserts[i]![4]) },
    }
    const rule: CompiledRule = {
      get context() {
        return textOf(context)
      },
      get select() {
        return new Scope(globals, []).prefixFor(this.context) + `(${scope.expr})`
      },
      get asserts() {
        return (made ??= asserts.map((a) => assertOf(a, locals)))
      },
    }
    scoped.set(rule, scope)
    return rule
  }

  let source: CompiledSchematron | undefined
  const { definitions, ...functions } = image.functions
  const ofKey = ([key, f]: (typeof definitions)[number]): [string, UserFunction | NativeFunction] => {
    if (typeof f === "string") return [key, nativeFunction(f)]
    const { code, ...definition } = f
    return [key, code === undefined ? definition : { ...definition, ast: (): Ast => reader.read(code) }]
  }
  return {
    shipped: true,
    title: image.title,
    namespaces: image.namespaces,
    functions: { ...functions, definitions: new Map(definitions.map(ofKey)), register: () => (source ??= compile()).functions.register() },
    patterns: image.patterns.map(([id, rules]): CompiledPattern => ({ id: id ?? undefined, rules: rules.map(ruleOf) })),
  }
}
