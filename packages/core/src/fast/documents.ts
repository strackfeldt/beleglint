// The connection between documents as nodes and as tables. A document that parseTree can read is
// only turned into nodes if someone looks at them.
import { Document, type Element, type Node } from "../dom.ts"
import { xmlParser } from "../lazy.ts"
import { fillDocument } from "./document.ts"
import { isXmlName } from "./text.ts"
import { parseTree, treeOf, type Tree } from "./tree.ts"

const trees = new WeakMap<Document, Tree>()
const documents = new WeakMap<Tree, { readonly nodes: ReadonlyArray<Node>; rows?: Map<Node, number> }>()

/** Parse XML that parseTree leaves out, without what the full parser accepts and Xerces does not. */
const parseOther = (xml: string, maxTags: number): Document => {
  const version = /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*["']([^"']*)/.exec(xml)?.[1] ?? "1.0"
  // Nobody uses 1.1, which has other line ends, names and control characters. There are no others.
  if (version !== "1.0") throw new Error(`XML ${version} is not supported`)
  const doc = xmlParser.get().parseXmlDocument(xml, maxTags)
  if (/[^\0-\x7f]/.test(xml)) {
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
 * Parse XML; what is not well-formed throws the full parser's error, and more than `maxTags` a TooManyTags.
 * @param bytes the same in UTF-8, for libxml2
 */
export const parseDocument = (xml: string, bytes?: Uint8Array, maxTags = Infinity): Document => {
  const tree = parseTree(xml, maxTags)
  if (!tree) return parseOther(xml, maxTags)
  tree.bytes = bytes
  // libxml2 has limits of its own for very long input.
  if (!bytes || bytes.length > 9_000_000) tree.plain = false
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
