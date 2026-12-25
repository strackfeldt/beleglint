// The connection between documents as nodes and as tables. A document that parseTree can read is
// only turned into nodes if someone looks at them.
import { Document, type Element, type Node } from "../dom.ts"
import { xmlParser } from "../lazy.ts"
import { fillDocument } from "./document.ts"
import { isXmlName } from "./text.ts"
import { parseTree, treeOf, type Tree } from "./tree.ts"

const trees = new WeakMap<Document, Tree>()
const documents = new WeakMap<Tree, { readonly nodes: ReadonlyArray<Node>; rows?: Map<Node, number> }>()

const versionOf = (xml: string) => /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*["']([^"']*)/.exec(xml)?.[1] ?? "1.0"

/** XML 1.1 has more line ends than 1.0. */
export const withLineEnds = (xml: string): string => (versionOf(xml) === "1.1" ? xml.replace(/\r[\n\x85]|[\r\x85\u2028]/g, "\n") : xml)

/** Parse XML that parseTree leaves out, without what the full parser accepts and Xerces does not. */
const parseOther = (xml: string): Document => {
  const version = versionOf(xml)
  if (version !== "1.0" && version !== "1.1") throw new Error(`XML version ${version} does not exist`)
  if (version === "1.1" && /[\x7f-\x84\x86-\x9f]/.test(xml)) throw new Error("control characters must be written as references in XML 1.1")
  xml = withLineEnds(xml)
  const parser = xmlParser.get()
  let doc: Document
  try {
    doc = parser.parseXmlDocument(xml)
  } catch (e) {
    // Such as &#1;, which only version 1.1 allows.
    if (version === "1.1" && [...xml.matchAll(/&#(?:x([0-9a-f]+)|(\d+));/gi)].some((m) => (m[1] ? parseInt(m[1], 16) : Number(m[2])) < 32)) throw new Error("references to control characters are not supported", { cause: e })
    throw e
  }
  // Version 1.1 allows the names that the parser allows.
  if (version === "1.0" && /[^\0-\x7f]/.test(xml)) {
    const check = (name: string) => {
      if (!isXmlName(name)) throw new Error(`the name ${name} has characters that XML 1.0 does not allow in names`)
    }
    const nodes: Node[] = [doc]
    for (let node = nodes.pop(); node; node = nodes.pop()) {
      check(node.nodeName)
      if (node.nodeType === 1) for (const a of (node as Element).attributes) check(a.name)
      for (const child of node.childNodes) nodes.push(child)
    }
  }
  return doc
}

/**
 * Parse XML; what is not well-formed throws the full parser's error.
 * @param bytes what `xml` was decoded from
 * @param utf8 whether they are known to be UTF-8, because that is how they were decoded
 */
export const parseDocument = (xml: string, bytes?: Uint8Array, utf8 = false): Document => {
  const tree = parseTree(xml)
  if (!tree) return parseOther(xml)
  tree.bytes = bytes
  // libxml2 reads UTF-16 by its byte order mark, and has limits of its own for very long input. It
  // rejects a second mark, which is gone from the decoded text.
  if (!bytes || !utf8 || bytes[0]! >= 0xfe || (bytes[0] === 0xef && bytes[3] === 0xef) || bytes.length > 9_000_000) tree.plain = false
  const doc = new Document()
  Object.defineProperty(doc, "childNodes", {
    configurable: true,
    enumerable: true,
    get: () => {
      Object.defineProperty(doc, "childNodes", { value: [], enumerable: true })
      fillDocument(doc, tree.source)
      return doc.childNodes
    },
  })
  trees.set(doc, tree)
  documentOfTree.set(tree, doc)
  return doc
}
const documentOfTree = new WeakMap<Tree, Document>()

export const treeOfDocument = (doc: Document): Tree => trees.get(doc) ?? treeOf(doc)

const nodesOf = (tree: Tree) => {
  let d = documents.get(tree)
  if (!d) {
    const nodes = tree.nodes ?? treeOf(documentOfTree.get(tree)!).nodes!
    if (nodes.length !== tree.size) throw new Error("beleglint: the document's nodes and table differ")
    documents.set(tree, (d = { nodes }))
  }
  return d
}

export const nodeAt = (tree: Tree, row: number): Node => nodesOf(tree).nodes[row]!

export const rowOf = (tree: Tree, node: Node): number | undefined => {
  const d = nodesOf(tree)
  d.rows ??= new Map(d.nodes.map((n, i) => [n, i]))
  return d.rows.get(node)
}
