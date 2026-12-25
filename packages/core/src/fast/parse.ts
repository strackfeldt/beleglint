// The XPath 3.1 expressions that Schematron rules are written in, as a syntax tree. Anything outside
// this subset, and anything malformed, yields undefined: fontoxpath then evaluates the expression,
// or reports what is wrong with it.
import { parseDecimal } from "./decimal.ts"

export type Axis =
  | "child"
  | "attribute"
  | "self"
  | "parent"
  | "ancestor"
  | "ancestor-or-self"
  | "descendant"
  | "descendant-or-self"
  | "following-sibling"
  | "preceding-sibling"
  | "preceding"

export interface NameTest {
  readonly kind: "name"
  readonly prefix: string
  readonly local: string
  /** Set by xpath.ts when it has looked the name up. */
  id?: number
}
/** An element or attribute name in an expression. */
export interface Mention {
  readonly test: NameTest
  readonly attribute: boolean
}
export type Test =
  | NameTest
  /** `p:*`; `*` has no prefix. */
  | { readonly kind: "any"; readonly prefix: string | undefined }
  | { readonly kind: "node" }
  | { readonly kind: "text" }

export type Step =
  | { readonly kind: "axis"; readonly axis: Axis; readonly test: Test; readonly predicates: ReadonlyArray<Ast> }
  | { readonly kind: "expr"; readonly expr: Ast; readonly predicates: ReadonlyArray<Ast> }

export type Comparison = "=" | "!=" | "<" | "<=" | ">" | ">="

/** Of literals: `1`, `1.0` and `1e0`. */
export const NUMBER_TYPES = ["integer", "decimal", "double"] as const

export type Ast =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: number; readonly type: (typeof NUMBER_TYPES)[number] }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "context" }
  | { readonly kind: "root" }
  /** `text`: the expression as written, if its value depends on nothing but the context. */
  | { readonly kind: "path"; readonly steps: ReadonlyArray<Step>; readonly text: string | undefined }
  | { readonly kind: "call"; readonly prefix: string; readonly local: string; readonly args: ReadonlyArray<Ast> }
  | { readonly kind: "sequence"; readonly items: ReadonlyArray<Ast> }
  | { readonly kind: "and" | "or"; readonly items: ReadonlyArray<Ast> }
  | { readonly kind: "compare"; readonly op: Comparison; readonly general: boolean; readonly left: Ast; readonly right: Ast }
  | { readonly kind: "arithmetic"; readonly op: "+" | "-" | "*" | "div"; readonly left: Ast; readonly right: Ast }
  | { readonly kind: "minus"; readonly of: Ast }
  | { readonly kind: "union"; readonly items: ReadonlyArray<Ast> }
  | { readonly kind: "map"; readonly left: Ast; readonly right: Ast }
  | { readonly kind: "cast"; readonly of: Ast; readonly prefix: string; readonly local: string }
  | { readonly kind: "if"; readonly test: Ast; readonly then: Ast; readonly else: Ast }
  /** `not(a/b/c)`, which most rules are; only in images. */
  | { readonly kind: "absent"; readonly names: ReadonlyArray<NameTest>; readonly attribute: boolean }
  | { readonly kind: "quantified"; readonly every: boolean; readonly name: string; readonly in: Ast; readonly satisfies: Ast }
  /** One variable; the parser nests a `for` with several. */
  | { readonly kind: "for"; readonly name: string; readonly in: Ast; readonly return: Ast }

const UNSUPPORTED = Symbol()
const fail = (): never => {
  throw UNSUPPORTED
}

const AXES: ReadonlySet<string> = new Set<Axis>(["child", "attribute", "self", "parent", "ancestor", "ancestor-or-self", "descendant", "descendant-or-self", "following-sibling", "preceding-sibling", "preceding"])
// Kind tests and keywords that look like function calls.
const NOT_FUNCTIONS: ReadonlySet<string> = new Set(["attribute", "comment", "document-node", "element", "empty-sequence", "function", "item", "namespace-node", "processing-instruction", "schema-attribute", "schema-element", "switch", "typeswitch", "array", "map"])
const VALUE_COMPARISONS: Readonly<Record<string, Comparison>> = { eq: "=", ne: "!=", lt: "<", le: "<=", gt: ">", ge: ">=" }

// By name, and how tightly each binds.
const OPERATORS = ["or", "and", "eq", "ne", "lt", "le", "gt", "ge", "=", "!=", "<", "<=", ">", ">=", "+", "-", "*", "div", "|", "cast"]
const LEVELS = [1, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 5, 5, 6, 7]
const EQUAL = 8
const PLUS = 14
const UNION = 18
const WORDS = [0, 1, 2, 3, 4, 5, 6, 7, 17, 19]

/** Names separated by slashes; the last may be an attribute. */
const NAMES = /(?:[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?\/)*@?[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?/y
const NCNAME = /[A-Za-z_][A-Za-z0-9_.-]*/y
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?/y
const DESCENDANTS: Step = { kind: "axis", axis: "descendant-or-self", test: { kind: "node" }, predicates: [] }

class Parser {
  private i = 0
  /** Number of variables and prefixed functions so far. */
  private variables = 0
  private readonly s: string
  private readonly xquery: boolean

  constructor(source: string, xquery: boolean) {
    this.s = source
    this.xquery = xquery
  }

  all(): Ast {
    const e = this.expr()
    this.space()
    if (this.i < this.s.length) fail()
    return e
  }

  private space() {
    for (;;) {
      const c = this.s.charCodeAt(this.i)
      if (c === 32 || c === 10 || c === 13 || c === 9) this.i++
      else if (c === 40 && this.s.charCodeAt(this.i + 1) === 58) fail() // comment
      else return
    }
  }

  /** Skip white space, then consume `token` if it is next. Not for names. */
  private take(token: string): boolean {
    this.space()
    if (!this.s.startsWith(token, this.i)) return false
    this.i += token.length
    return true
  }

  private expect(token: string) {
    if (!this.take(token)) fail()
  }

  private ncname(): string | undefined {
    const at = (NCNAME.lastIndex = this.i)
    if (!NCNAME.test(this.s)) return undefined
    this.i = NCNAME.lastIndex
    // A name with other letters is cut short here.
    if (this.s.charCodeAt(this.i) >= 128) fail()
    return this.s.slice(at, this.i)
  }

  /** Consume a keyword operator between two operands. */
  private keyword(word: string): boolean {
    this.space()
    if (!this.isKeyword(word)) return false
    this.i += word.length
    return true
  }

  private isKeyword(word: string): boolean {
    if (!this.s.startsWith(word, this.i)) return false
    // What follows must start a new token: white space or a bracket or quote.
    const next = this.s[this.i + word.length]
    if (next === undefined || !" \n\r\t('\"".includes(next)) return false
    // `1or 2` is an error in some parsers.
    const before = this.s[this.i - 1]
    if (before !== undefined && !" \n\r\t)]'\"".includes(before)) fail()
    return true
  }

  private expr(): Ast {
    const first = this.single()
    if (!this.take(",")) return first
    const items = [first]
    do items.push(this.single())
    while (this.take(","))
    return { kind: "sequence", items }
  }

  private single(): Ast {
    this.space()
    const at = this.i
    const c = this.s.charCodeAt(at)
    // every, some, for, let, if
    const word = c === 101 || c === 115 || c === 102 || c === 108 || c === 105 ? this.ncname() : undefined
    if (word === "every" || word === "some" || word === "for" || word === "let") {
      this.space()
      if (this.s[this.i] === "$") {
        if (word === "let") fail()
        if (word === "for") return this.forEach()
        const name = this.variable()
        if (!this.keyword("in")) fail()
        const source = this.single()
        if (!this.keyword("satisfies")) fail()
        return { kind: "quantified", every: word === "every", name, in: source, satisfies: this.single() }
      }
    } else if (word === "if") {
      this.space()
      if (this.s[this.i] === "(") {
        this.i++
        const test = this.expr()
        this.expect(")")
        if (!this.keyword("then")) fail()
        const then = this.single()
        if (!this.keyword("else")) fail()
        return { kind: "if", test, then, else: this.single() }
      }
    }
    this.i = at
    return this.operators(1)
  }

  private forEach(): Ast {
    const name = this.variable()
    if (!this.keyword("in")) fail()
    const source = this.single()
    if (this.take(",")) return { kind: "for", name, in: source, return: this.forEach() }
    if (!this.keyword("return")) fail()
    return { kind: "for", name, in: source, return: this.single() }
  }

  private variable(): string {
    this.expect("$")
    const name = this.ncname() ?? fail()
    if (this.s[this.i] === ":") fail()
    this.variables++
    return name
  }

  /**
   * The operator at the current position: the position of its name in OPERATORS, or -1. White space
   * before it is consumed.
   */
  private operator(): number {
    this.space()
    const c = this.s.charCodeAt(this.i)
    const next = this.s.charCodeAt(this.i + 1)
    switch (c) {
      case 41: // )
      case 93: // ]
      case 44: // ,
        return -1
      case 61: // =
        return next === 62 ? fail() : EQUAL
      case 33: // !
        return next === 61 ? EQUAL + 1 : fail()
      case 60: // <
        return next === 60 ? fail() : next === 61 ? EQUAL + 3 : EQUAL + 2
      case 62: // >
        return next === 62 ? fail() : next === 61 ? EQUAL + 5 : EQUAL + 4
      case 43: // +
        return PLUS
      case 45: // -
        return PLUS + 1
      case 42: // *
        return PLUS + 2
      case 124: // |
        return next === 124 ? fail() : UNION
    }
    if (c >= 97 && c <= 122) for (const o of WORDS) if (c === OPERATORS[o]!.charCodeAt(0) && this.isKeyword(OPERATORS[o]!)) return o
    return -1
  }

  /** An expression whose operators bind at least as tightly as `level`. */
  private operators(level: number): Ast {
    let left = this.unary()
    for (;;) {
      const o = this.operator()
      const own = o < 0 ? 0 : LEVELS[o]!
      if (own < level || o < 0) return left
      const name = OPERATORS[o]!
      this.i += name.length
      if (own <= 2 || own === 6) {
        const items = [left, this.operators(own + 1)]
        while (this.operator() === o) {
          this.i += name.length
          items.push(this.operators(own + 1))
        }
        left = { kind: own === 6 ? "union" : (name as "and" | "or"), items }
      } else if (own === 3) {
        const general = o >= EQUAL
        left = { kind: "compare", op: general ? (name as Comparison) : VALUE_COMPARISONS[name]!, general, left, right: this.operators(4) }
        const after = this.operator()
        if (after >= 0 && LEVELS[after] === 3) fail()
      } else if (own === 7) {
        left = this.castAs(left)
        const after = this.operator()
        if (after >= 0 && LEVELS[after] === 7) fail()
      } else left = { kind: "arithmetic", op: name as "+" | "-" | "*" | "div", left, right: this.operators(own + 1) }
    }
  }

  private castAs(of: Ast): Ast {
    if (!this.keyword("as")) fail()
    this.space()
    const prefix = this.ncname() ?? fail()
    if (this.s[this.i++] !== ":") fail()
    const local = this.ncname() ?? fail()
    if (this.s[this.i] === "?") fail()
    return { kind: "cast", of, prefix, local }
  }

  private unary(): Ast {
    if (this.take("+")) fail()
    if (this.take("-")) return { kind: "minus", of: this.unary() }
    let left = this.path()
    for (;;) {
      this.space()
      if (this.s[this.i] !== "!" || this.s[this.i + 1] === "=") return left
      this.i++
      left = { kind: "map", left, right: this.path() }
    }
  }

  private path(): Ast {
    this.space()
    const start = this.i
    const variables = this.variables
    NAMES.lastIndex = start
    if (NAMES.test(this.s)) {
      this.i = NAMES.lastIndex
      // The names end here, unless this is a function call, a predicate, another kind of step, ...
      const end = this.i
      this.space()
      const c = this.s[this.i]
      if (c === undefined || (!"(/:[{#?".includes(c) && c < "\x80")) return this.names(start, end)
      this.i = start
    }
    const steps: Step[] = []
    if (this.s[this.i] === "/") {
      this.i++
      steps.push({ kind: "expr", expr: { kind: "root" }, predicates: [] })
      if (this.s[this.i] === "/") {
        this.i++
        steps.push(DESCENDANTS)
      } else {
        this.space()
        const c = this.s[this.i]
        // A lone "/".
        if (c === undefined || !/[A-Za-z_*@.$('"]/.test(c)) return { kind: "root" }
      }
    }
    for (;;) {
      steps.push(this.step())
      this.space()
      if (this.s[this.i] !== "/") break
      this.i++
      if (this.s[this.i] === "/") {
        this.i++
        steps.push(DESCENDANTS)
      }
    }
    const only = steps.length === 1 ? steps[0]! : undefined
    if (only?.kind === "expr" && only.predicates.length === 0) return only.expr
    return { kind: "path", steps, text: this.variables === variables ? this.s.slice(start, this.i).trimEnd() : undefined }
  }

  /** The path of NAMES that starts there. */
  private names(start: number, end: number): Ast {
    const text = this.s.slice(start, end)
    const steps = text.split("/").map((name): Step => {
      const attribute = name.charCodeAt(0) === 64
      const colon = name.indexOf(":")
      const at = attribute ? 1 : 0
      return {
        kind: "axis",
        axis: attribute ? "attribute" : "child",
        test: { kind: "name", prefix: colon < 0 ? "" : name.slice(at, colon), local: name.slice(colon < 0 ? at : colon + 1) },
        predicates: [],
      }
    })
    return { kind: "path", steps, text }
  }

  private predicates(): Ast[] {
    const out: Ast[] = []
    while (this.take("[")) {
      out.push(this.expr())
      this.expect("]")
    }
    this.space()
    if (this.s[this.i] === "(" || this.s[this.i] === "?" || this.s[this.i] === "{") fail()
    return out
  }

  private axisStep(axis: Axis): Step {
    this.space()
    const test = this.test()
    return { kind: "axis", axis, test, predicates: this.predicates() }
  }

  private test(): Test {
    if (this.s[this.i] === "*") {
      this.i++
      if (this.s[this.i] === ":") fail()
      return { kind: "any", prefix: undefined }
    }
    const first = this.ncname() ?? fail()
    if (this.s[this.i] === ":" && this.s[this.i + 1] !== ":") {
      this.i++
      if (this.s[this.i] === "*") {
        this.i++
        return { kind: "any", prefix: first }
      }
      return { kind: "name", prefix: first, local: this.ncname() ?? fail() }
    }
    const at = this.i
    this.space()
    if (this.s[this.i] === "(") {
      if (first !== "text" && first !== "node") fail()
      this.i++
      this.expect(")")
      return first === "text" ? { kind: "text" } : { kind: "node" }
    }
    this.i = at
    return { kind: "name", prefix: "", local: first }
  }

  private step(): Step {
    this.space()
    const s = this.s
    const c = s[this.i]
    if (c === undefined) return fail()
    if (c === "@") {
      this.i++
      return this.axisStep("attribute")
    }
    if (c === ".") {
      if (s[this.i + 1] === ".") {
        this.i += 2
        return { kind: "axis", axis: "parent", test: { kind: "node" }, predicates: this.predicates() }
      }
      const digit = s.charCodeAt(this.i + 1)
      if (!(digit >= 48 && digit <= 57)) {
        this.i++
        return { kind: "expr", expr: { kind: "context" }, predicates: this.predicates() }
      }
    }
    if (c === "*") return this.axisStep("child")
    if ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_") {
      const at = this.i
      const first = this.ncname()!
      if (s.startsWith("::", this.i)) {
        if (!AXES.has(first)) fail()
        this.i += 2
        return this.axisStep(first as Axis)
      }
      let prefix = ""
      let local = first
      if (s[this.i] === ":" && s[this.i + 1] !== "*") {
        this.i++
        prefix = first
        local = this.ncname() ?? fail()
      }
      this.space()
      const next = s[this.i]
      if (next === "#" || next === "{" || (next === ":" && s[this.i + 1] !== "*")) fail()
      if (next !== "(" || (!prefix && (local === "text" || local === "node"))) {
        this.i = at
        return this.axisStep("child")
      }
      if (prefix) this.variables++
      else if (NOT_FUNCTIONS.has(local) || local === "if") fail()
      this.i++
      const args: Ast[] = []
      if (!this.take(")")) {
        do args.push(this.single())
        while (this.take(","))
        this.expect(")")
      }
      return { kind: "expr", expr: { kind: "call", prefix, local, args }, predicates: this.predicates() }
    }
    return { kind: "expr", expr: this.primary(c), predicates: this.predicates() }
  }

  private primary(c: string): Ast {
    if (c === "(") {
      this.i++
      if (this.take(")")) return { kind: "sequence", items: [] }
      const e = this.expr()
      this.expect(")")
      return e
    }
    if (c === "$") return { kind: "var", name: this.variable() }
    if (c === "'" || c === '"') {
      let value = ""
      for (;;) {
        const end = this.s.indexOf(c, this.i + 1)
        if (end < 0) fail()
        value += this.s.slice(this.i + 1, end)
        this.i = end + 1
        if (this.s[this.i] !== c) break
        value += c
      }
      // XQuery resolves entity references in strings.
      if (this.xquery && value.includes("&")) fail()
      return { kind: "string", value }
    }
    NUMBER.lastIndex = this.i
    const m = NUMBER.exec(this.s)
    if (!m) return fail()
    this.i = NUMBER.lastIndex
    if (/[A-Za-z_.]/.test(this.s[this.i] ?? "")) fail()
    if (m[1] !== undefined) return { kind: "number", value: parseFloat(m[0]), type: "double" }
    return { kind: "number", value: parseDecimal(m[0]) ?? fail(), type: m[0].includes(".") ? "decimal" : "integer" }
  }
}

/** @param xquery the text comes from a function body, which fontoxpath reads as XQuery */
export const parseXPath = (source: string, xquery = false): Ast | undefined => {
  try {
    return new Parser(source, xquery).all()
  } catch (e) {
    if (e === UNSUPPORTED) return undefined
    throw e
  }
}
