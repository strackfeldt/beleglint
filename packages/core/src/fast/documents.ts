// The connection between documents as nodes and as tables. A document that parseTree can read is
// only turned into nodes if someone looks at them.
import { Document, type Node } from "../dom.ts"
import { xmlParser } from "../lazy.ts"
import { fillDocument } from "./document.ts"
import { parseTree, treeOf, type Tree } from "./tree.ts"

const trees = new WeakMap<Document, Tree>()
const documents = new WeakMap<Tree, { readonly nodes: ReadonlyArray<Node>; rows?: Map<Node, number> }>()

/**
 * Parse XML; what is not well-formed throws the full parser's error.
 * @param bytes what `xml` was decoded from
 * @param utf8 whether they are known to be UTF-8, because that is how they were decoded
 */
export const parseDocument = (xml: string, bytes?: Uint8Array, utf8 = false): Document => {
  const tree = parseTree(xml)
  if (!tree) return xmlParser.get().parseXmlDocument(xml)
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
