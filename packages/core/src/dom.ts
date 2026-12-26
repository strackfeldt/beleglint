// The read-only subset of the DOM used by FontoXPath's default facade and our
// Schematron compiler. Keep node identity and sibling links stable across queries.

/** What an element is made of; attributes include namespace declarations. */
export interface StartElement {
  readonly name: string
  readonly localName?: string | undefined
  readonly namespace?: string | undefined
  readonly attributes: Readonly<Record<string, string>>
}

export class Node {
  readonly nodeType: number
  readonly nodeName: string
  readonly nodeValue: string | null
  parentNode: Node | null = null
  previousSibling: Node | null = null
  nextSibling: Node | null = null
  readonly childNodes: Node[] = []

  constructor(type: number, name: string, value: string | null = null) {
    this.nodeType = type
    this.nodeName = name
    this.nodeValue = value
  }

  get firstChild(): Node | null { return this.childNodes[0] ?? null }
  get lastChild(): Node | null { return this.childNodes.at(-1) ?? null }

  get ownerDocument(): Document | null {
    let n = this.parentNode
    while (n?.parentNode) n = n.parentNode
    return n as Document | null
  }

  get textContent(): string | null {
    if (this.nodeType === 9) return null
    if (this.nodeValue !== null) return this.nodeValue
    let text = ""
    for (const child of this.childNodes) {
      if (child.nodeType === 1 || child.nodeType === 3) text += child.textContent
    }
    return text
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    return this.parentNode?.lookupNamespaceURI(prefix) ?? null
  }
}

const isElement = (node: Node): node is Element => node.nodeType === 1

export class Document extends Node {
  constructor() { super(9, "#document") }

  get documentElement(): Element | null { return this.childNodes.find(isElement) ?? null }

  override lookupNamespaceURI(prefix: string | null): string | null {
    return this.documentElement?.lookupNamespaceURI(prefix) ?? null
  }
}

export class CharacterData extends Node {
  get data() { return this.nodeValue }
  get target() { return this.nodeName }
}

const prefixOf = (name: string) => {
  const colon = name.indexOf(":")
  return colon < 0 ? null : name.slice(0, colon)
}

export class Attr extends Node {
  readonly ownerElement: Element | null
  readonly prefix: string | null
  readonly localName: string

  constructor(element: Element, name: string, value: string) {
    super(2, name, value)
    this.ownerElement = element
    this.prefix = prefixOf(name)
    this.localName = name.slice(name.indexOf(":") + 1)
  }

  get name() { return this.nodeName }
  get value() { return this.nodeValue! }
  override get ownerDocument(): Document | null { return this.ownerElement?.ownerDocument ?? null }

  override lookupNamespaceURI(prefix: string | null): string | null {
    return this.ownerElement?.lookupNamespaceURI(prefix) ?? null
  }

  get namespaceURI(): string | null {
    if (this.name === "xmlns" || this.prefix === "xmlns") return "http://www.w3.org/2000/xmlns/"
    // The default namespace never applies to unprefixed attributes.
    return this.prefix ? this.lookupNamespaceURI(this.prefix) : null
  }
}

/** Up to here, looking at all attributes is quickest. */
const FEW = 8
const declaration = (e: Element, name: string): string | null => {
  if (e.attributes.length <= FEW) return e.getAttribute(name)
  e.declared ??= new Map(e.attributes.filter((a) => a.name.startsWith("xmlns")).map((a) => [a.name, a.value]))
  return e.declared.get(name) ?? null
}

export class Element extends Node {
  readonly namespaceURI: string | null
  readonly localName: string
  readonly prefix: string | null
  readonly attributes: Attr[]
  // Not private, so that documents of other libraries still have the same type.
  /** Its namespace declarations, if it has many attributes. */
  declared?: Map<string, string>
  /** Namespaces of its ancestors that were looked up. */
  inherited?: Map<string, string>

  constructor(event: StartElement) {
    super(1, event.name)
    this.namespaceURI = event.namespace || null
    this.localName = event.localName!
    this.prefix = prefixOf(event.name)
    this.attributes = Object.entries(event.attributes).map(([name, value]) => new Attr(this, name, value))
  }

  get children(): Element[] { return this.childNodes.filter(isElement) }

  get previousElementSibling(): Element | null {
    for (let n = this.previousSibling; n; n = n.previousSibling) if (isElement(n)) return n
    return null
  }

  getAttribute(name: string) { return this.attributes.find((a) => a.name === name)?.value ?? null }
  hasAttribute(name: string) { return this.getAttribute(name) !== null }

  override lookupNamespaceURI(prefix: string | null): string | null {
    if (prefix === "xml") return "http://www.w3.org/XML/1998/namespace"
    if (prefix === "xmlns") return "http://www.w3.org/2000/xmlns/"
    const name = prefix ? "xmlns:" + prefix : "xmlns"
    const known = this.inherited?.get(name)
    if (known !== undefined) return known
    const own = declaration(this, name)
    if (own !== null) return own || null
    const uri = this.parentNode && isElement(this.parentNode) ? this.parentNode.lookupNamespaceURI(prefix) : null
    // Not for the many elements that are asked only once. What is not declared may still be, as
    // documents can be put into others.
    if (uri !== null && (this.childNodes.length > 0 || this.attributes.length > FEW)) (this.inherited ??= new Map()).set(name, uri)
    return uri
  }

  getElementsByTagNameNS(namespace: string | null, local: string): Element[] {
    const matches: Element[] = []
    const visit = (parent: Element) => {
      for (const child of parent.children) {
        if ((namespace === "*" || child.namespaceURI === namespace) && (local === "*" || child.localName === local)) matches.push(child)
        visit(child)
      }
    }
    visit(this)
    return matches
  }
}

// Only used during construction and when splicing a freshly parsed Schematron
// include into its parent. The included document is discarded afterwards.
export const attach = (parent: Node, child: Node, replace?: Element) => {
  const index = replace ? parent.childNodes.indexOf(replace) : parent.childNodes.length
  if (index < 0) throw new Error("Cannot replace a node outside its parent")
  child.parentNode = parent
  child.previousSibling = parent.childNodes[index - 1] ?? null
  child.nextSibling = parent.childNodes[index + 1] ?? null
  if (child.previousSibling) child.previousSibling.nextSibling = child
  if (child.nextSibling) child.nextSibling.previousSibling = child
  parent.childNodes[index] = child
}
