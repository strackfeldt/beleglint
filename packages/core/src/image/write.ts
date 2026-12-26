// Makes the images described in image.ts. Runs when this package is built; not part of it.
import { deepStrictEqual } from "node:assert"
import { fragment } from "../fast/document.ts"
import { parseXPath, type Ast } from "../fast/parse.ts"
import { parseTree, type Tree } from "../fast/tree.ts"
import { reachableFiles, schemaFiles, type CheckInfo, type ParticleInfo, type TypeInfo } from "../fast/xsd.ts"
import { compileSchematron } from "../schematron/compile.ts"
import { readMessage, SCH_NS, scopeOf } from "../schematron/schema.ts"
import { ERRATA } from "../schematron/errata.ts"
import { NATIVE } from "../schematron/native.ts"
import type { Let } from "../schematron/lets.ts"
import { programOf } from "../schematron/program.ts"
import type { RuleSet, SchematronStep, XsdStep } from "../types.ts"
import { AstWriter } from "./ast.ts"
import { namesNeeded } from "./without.ts"
import { checksum } from "../checksum.ts"
import { FLAGS, rootTag, type AssertImage, type Image, type LetImage, type ParticleImage, type RuleImage, type SchemaImage, type SchematronImage, type Text } from "./image.ts"

type Read = (path: string) => Uint8Array
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const resolve = (href: string, from: string) => new URL(href, `file:///${from}`).pathname.slice(1)

const parsed = (source: string): Ast => {
  const ast = parseXPath(source)
  if (!ast) throw new Error(`cannot compile ${source}`)
  return ast
}

/** Forget texts that occur once: they are only there to find expressions that occur again. */
const withoutUniqueTexts = (asts: ReadonlyArray<Ast>): Ast[] => {
  const count = new Map<string, number>()
  const visit = (v: unknown) => {
    if (typeof v !== "object" || v === null) return
    const { kind, text } = v as { kind?: string; text?: string }
    if (kind === "path" && text !== undefined) count.set(text, (count.get(text) ?? 0) + 1)
    Object.values(v).forEach(visit)
  }
  visit(asts)
  return JSON.parse(JSON.stringify(asts, (_, v) => (v?.kind === "path" && (count.get(v.text) ?? 0) < 2 ? { ...v, text: undefined } : v)))
}

const schematronImage = ({ file }: SchematronStep, read: Read): SchematronImage => {
  const paths = [file]
  const schema = compileSchematron(decode(read(file)), {
    path: file,
    resolveInclude: (href, from) => {
      const path = resolve(href, from)
      paths.push(path)
      return { path, content: decode(read(path)) }
    },
    errata: ERRATA.filter((e) => e.file.test(file)),
    shipped: () => true,
  })
  const trees = paths.map((p): Tree => {
    const source = decode(read(p))
    const tree = parseTree(source)
    if (tree?.source !== source) throw new Error(`cannot refer to the text of ${p}`)
    return tree
  })

  const places = new Map<string, Text>()
  const contents: Array<readonly [number, number, number]> = []
  trees.forEach((t, n) => {
    for (let row = 1; row < t.size; row++) {
      const { namespace, local, attribute } = t.nameOf(t.name[row]!)
      const from = t.from[row]!
      const to = t.to[row]!
      if (attribute && !places.has(t.value(row))) places.set(t.value(row), n ? [from, to, n] : [from, to])
      if (namespace === SCH_NS && (local === "assert" || local === "report"))
        contents.push([t.source.lastIndexOf("<", from - 1), from === to && t.source[from - 2] === "/" ? from : t.source.indexOf(">", to) + 1, n])
    }
  })
  const text = (s: string): Text => {
    const place = places.get(s)
    return place && s.length > 12 ? place : s
  }

  // What does not compile here would fail when it is evaluated.
  const program = programOf(schema)
  for (const rule of schema.patterns.flatMap((p) => p.rules)) {
    const { select, test } = program(rule)
    if (!select || rule.asserts.some((_, i) => !test(i))) throw new Error(`cannot compile a rule for ${rule.context}`)
  }

  // Collected first, then written: which texts to keep is only known at the end.
  const asts: Ast[] = []
  const add = (source: string | Ast) => asts.push(typeof source === "string" ? parsed(source) : source) - 1
  /** Tests with the result that is expected. */
  const tests = new Map<number, boolean>()
  const addTest = (source: string, expected: boolean) => {
    const i = add(source)
    tests.set(i, expected)
    return i
  }
  const letImage = ({ name, value }: Let): LetImage => [name, text(value), add(value)]
  const rules = schema.patterns.flatMap((p) => p.rules)
  const lets = (rules[0] && scopeOf(rules[0])!.globals.map(letImage)) ?? []
  let next = 0
  const patterns = schema.patterns.map(({ id, rules }) => {
    const images = rules.map((rule): RuleImage => {
      const scope = scopeOf(rule)!
      const asserts = rule.asserts.map((a): AssertImage => {
        const { expr } = scopeOf(a)!
        const [from, to, n] = contents[next++]!
        const { source } = trees[n]!
        deepStrictEqual(readMessage(fragment(rootTag(source), source.slice(from, to))), a.message)
        return [a.id, FLAGS.indexOf(a.flag), a.kind === "report" ? 1 : 0, text(a.test), addTest(expr, a.kind === "assert"), from, to, n, ...(expr === a.test ? [] : [expr])] as unknown as AssertImage
      })
      return [text(rule.context), add(scope.expr), scope.locals.map(letImage), asserts]
    })
    return [id ?? null, images] as const
  })
  const definitions = [...(schema.functions.definitions ?? [])].map(([key, f]): SchematronImage["functions"]["definitions"][number] => {
    if ("call" in f) return [key, Object.keys(NATIVE).find((k) => NATIVE[k] === f)!]
    const body = parseXPath(f.body, true)
    return [key, { ...f, ...(body ? { code: add(body) } : {}) }]
  })

  const writer = new AstWriter()
  const kept = withoutUniqueTexts(asts)
  const at = kept.map((a, i) => (tests.has(i) ? writer.writeTest(a, namesNeeded(a, tests.get(i)!)) : writer.write(a)))
  const letAt = ([name, value, i]: LetImage): LetImage => [name, value, at[i]!]
  const { namespaces, moduleImports, native } = schema.functions
  return {
    kind: "schematron",
    file,
    sources: Object.fromEntries(paths.map((p) => [p, checksum(read(p))])),
    title: schema.title,
    namespaces: schema.namespaces,
    functions: { namespaces, moduleImports, native, definitions: definitions.map(([key, f]) => [key, typeof f === "string" ? f : { ...f, ...(f.code === undefined ? {} : { code: at[f.code]! }) }]) },
    lets: lets.map(letAt),
    patterns: patterns.map(([id, rules]) => [
      id,
      rules.map(([context, i, locals, asserts]): RuleImage => [context, at[i]!, locals.map(letAt), asserts.map((a) => a.with(4, at[a[4]]!) as unknown as AssertImage)]),
    ]),
    strings: writer.strings,
    code: writer.code,
  }
}

const schemaImage = (step: XsdStep, read: Read): SchemaImage => {
  const sources = Object.fromEntries(reachableFiles(step, (p) => decode(read(p))).map((p) => [p, checksum(read(p))]))
  const namespaces = new Set<string>()
  const files = schemaFiles(step, (path) => {
    const text = decode(read(path))
    for (const m of text.matchAll(/\s(?:targetNamespace|namespace)="([^"]+)"/g)) namespaces.add(m[1]!)
    return text
  })
  const table = <A>() => {
    const items: A[] = []
    const index = new Map<string, number>()
    return {
      items,
      indexOf: (item: A): number => {
        const key = JSON.stringify(item)
        if (!index.has(key)) index.set(key, items.push(item) - 1)
        return index.get(key)!
      },
    }
  }
  const uses = table<SchemaImage["uses"][number]>()
  const checks = table<CheckInfo>()
  const attributes = table<SchemaImage["attributes"][number]>()
  const types: Array<SchemaImage["types"][number]> = []
  const index = new Map<TypeInfo | undefined, number>()
  const simple = new Map<string, number>()
  const particle = (p: ParticleInfo): ParticleImage =>
    p.kind === "element" ? [p.local, typeIndex(p.type), uses.indexOf([p.namespace, p.min, p.max])] : [p.kind === "sequence" ? 0 : 1, p.min, p.max, p.items.map(particle)]
  const typeIndex = (key: string): number => {
    const info = files.type(key)
    const known = index.get(info) ?? (info && !info.children ? simple.get(JSON.stringify(info)) : undefined)
    if (known !== undefined) return known
    const i = types.push(null) - 1
    index.set(info, i)
    if (!info) return i
    const own = attributes.indexOf(info.attributes.map((a) => [a.name, a.check ? checks.indexOf(a.check) : -1, a.required]))
    if (info.children) types[i] = [own, particle(info.children)]
    else {
      simple.set(JSON.stringify(info), i)
      types[i] = info.text ? [own, checks.indexOf(info.text)] : [own]
    }
    return i
  }
  const roots = Object.fromEntries(
    [...decode(read(step.schema)).matchAll(/<xsd?:element name="(\w+)"/g)].flatMap(([, local]) => {
      const target = /targetNamespace="([^"]+)"/.exec(decode(read(step.schema)))![1]!
      const key = files.root(target, local!)
      return key === undefined ? [] : [[`{${target}}${local}`, typeIndex(key)]]
    }),
  )
  return { kind: "schema", file: step.schema, sources, namespaces: [...namespaces].filter((n) => files.knows(n)), roots, uses: uses.items, checks: checks.items, attributes: attributes.items, types }
}

/** Images for all files that these rule sets start from, by path. */
export const createImages = (ruleSets: ReadonlyArray<RuleSet>, read: Read): Map<string, Image> => {
  const images = new Map<string, Image>()
  for (const step of ruleSets.flatMap((r) => r.steps)) {
    const path = step.kind === "xsd" ? step.schema : step.file
    if (images.has(path) || (step.kind === "schematron" && step.phase)) continue
    images.set(path, step.kind === "xsd" ? schemaImage(step, read) : schematronImage(step, read))
  }
  return images
}
