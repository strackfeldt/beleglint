// The XML as a small tree in which elements know the input field they were written from. That is how
// a finding of the official rules is traced back to the input.
import type { Path } from "./check.ts"

interface Attribute {
  readonly value: string
  readonly path?: Path
}

export interface XmlNode {
  readonly name: string
  readonly path?: Path
  readonly attributes: Readonly<Record<string, Attribute>>
  readonly text?: string
  readonly children: ReadonlyArray<XmlNode>
}

type Child = XmlNode | undefined | ReadonlyArray<XmlNode | undefined>
type Attributes = Readonly<Record<string, Attribute | undefined>>

const defined = (attributes: Attributes) => Object.fromEntries(Object.entries(attributes).filter((e): e is [string, Attribute] => e[1] !== undefined))

/** Element with text; nothing without a value. */
export const leaf = (name: string, value: string | undefined, path?: Path, attributes: Attributes = {}): XmlNode | undefined =>
  value === undefined ? undefined : { name, ...(path ? { path } : {}), attributes: defined(attributes), text: value, children: [] }

/** Element with children; nothing without children, because empty elements are not allowed. */
export const group = (name: string, children: ReadonlyArray<Child>, path?: Path): XmlNode | undefined => {
  const nodes = children.flat().filter((c): c is XmlNode => c !== undefined)
  return nodes.length ? { name, ...(path ? { path } : {}), attributes: {}, children: nodes } : undefined
}

/** The attribute, or nothing without a value. */
export const attr = (value: string | undefined, path?: Path): Attribute | undefined => (value === undefined ? undefined : { value, ...(path ? { path } : {}) })

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\t": "&#9;", "\n": "&#10;" }
/** Line endings as in the XML. */
export const lines = (text: string) => text.replace(/\r\n?/g, "\n")
const escapeText = (text: string) => lines(text).replace(/[&<>]/g, (c) => ESCAPES[c]!)
const escapeAttribute = (text: string) => lines(text).replace(/[&<>"\t\n]/g, (c) => ESCAPES[c]!)

export interface Serialised {
  readonly xml: string
  /** The element that starts on each line (counted from 1). XML Schema errors only have a line. */
  readonly nodeAtLine: ReadonlyMap<number, ReadonlyArray<XmlNode>>
}

export const serialise = (root: XmlNode, namespaces: Readonly<Record<string, string>>): Serialised => {
  const nodeAtLine = new Map<number, ReadonlyArray<XmlNode>>()
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
  let line = 2
  const write = (text: string) => {
    xml += text
    line += text.split("\n").length - 1
  }
  const visit = (node: XmlNode, parents: ReadonlyArray<XmlNode>) => {
    const indent = "  ".repeat(parents.length)
    const trail = [...parents, node]
    nodeAtLine.set(line, trail)
    const attributes = [...(parents.length ? [] : Object.entries(namespaces)), ...Object.entries(node.attributes).map(([k, v]) => [k, v.value] as const)]
    write(`${indent}<${node.name}${attributes.map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join("")}>`)
    if (node.text !== undefined) write(escapeText(node.text))
    else {
      write("\n")
      for (const child of node.children) visit(child, trail)
      write(indent)
    }
    write(`</${node.name}>\n`)
  }
  visit(root, [])
  return { xml, nodeAtLine }
}
