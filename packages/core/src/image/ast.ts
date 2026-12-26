// XPath syntax trees as text: numbers in prefix notation. Reading one is
// several times faster than parsing the expression, and takes less space than JSON.
import { NUMBER_TYPES, type Ast, type Axis, type Comparison, type Mention, type NameTest, type Step, type Test } from "../fast/parse.ts"

// The order is the format.
const KINDS = ["string", "number", "var", "context", "root", "path", "call", "sequence", "and", "or", "union", "compare", "arithmetic", "minus", "map", "cast", "if", "quantified", "absent", "for"] as const
const AXES: ReadonlyArray<Axis> = ["child", "attribute", "self", "parent", "ancestor", "ancestor-or-self", "descendant", "descendant-or-self", "following-sibling", "preceding-sibling", "preceding"]
const COMPARISONS: ReadonlyArray<Comparison> = ["=", "!=", "<", "<=", ">", ">="]
const ARITHMETIC = ["+", "-", "*", "div"] as const
const TESTS = ["name", "any", "node", "text"] as const

// Digits are printable ASCII characters that JSON does not escape: 90 of them, so that larger numbers
// take two, the first of which is at least SMALL. If it is MANY, two more follow.
const SMALL = 45
const MANY = 89
const LARGE = SMALL + (MANY - SMALL) * 90
const toChar = (n: number): string => String.fromCharCode(n < 57 ? n + 35 : n + 36)
const fromChar = (c: number): number => (c < 92 ? c - 35 : c - 36)
const encode = (n: number): string => {
  if (n < SMALL) return toChar(n)
  if (n < LARGE) return toChar(SMALL + Math.floor((n - SMALL) / 90)) + toChar((n - SMALL) % 90)
  const rest = n - LARGE
  if (rest >= 8100) throw new Error("number too large for an image")
  return toChar(MANY) + toChar(Math.floor(rest / 90)) + toChar(rest % 90)
}

/** `not(a/b/c)` where the path occurs only once. */
const absence = (e: Ast): Ast | undefined => {
  if (e.kind !== "call" || e.prefix !== "" || e.local !== "not" || e.args.length !== 1) return undefined
  const [path] = e.args as [Ast]
  if (path.kind !== "path" || path.text !== undefined) return undefined
  const names = path.steps.flatMap((s, i) =>
    s.kind === "axis" && s.test.kind === "name" && s.predicates.length === 0 && (s.axis === "child" || (s.axis === "attribute" && i === path.steps.length - 1)) ? [s.test] : [],
  )
  const last = path.steps.at(-1)!
  return names.length === path.steps.length ? { kind: "absent", names, attribute: last.kind === "axis" && last.axis === "attribute" } : undefined
}

export class AstWriter {
  code = ""
  readonly strings: string[] = []
  private readonly index = new Map<string, number>()
  private readonly paths = new Map<string, number>()

  /** Returns where in `code` the expression starts. */
  write(ast: Ast): number {
    const at = this.code.length
    this.ast(ast)
    return at
  }
  /** The same for an assert's test, with the names without which it holds. */
  writeTest(ast: Ast, needs: ReadonlyArray<Mention>): number {
    const at = this.code.length
    this.put(needs.length)
    for (const { test, attribute } of needs) {
      this.put(Number(attribute))
      this.name(test)
    }
    this.ast(absence(ast) ?? ast)
    return at
  }
  private put(...ns: number[]) {
    for (const n of ns) this.code += encode(n)
  }
  private string(s: string): number {
    let i = this.index.get(s)
    if (i === undefined) {
      this.index.set(s, (i = this.strings.length))
      this.strings.push(s)
    }
    return i
  }
  private list(asts: ReadonlyArray<Ast>) {
    this.put(asts.length)
    for (const a of asts) this.ast(a)
  }
  private name(t: NameTest) {
    this.put(this.string(`${t.prefix}:${t.local}`))
  }
  private step(s: Step) {
    if (s.kind === "expr") {
      this.put(0)
      this.ast(s.expr)
    } else {
      this.put(1 + AXES.indexOf(s.axis), TESTS.indexOf(s.test.kind))
      if (s.test.kind === "name") this.name(s.test)
      else if (s.test.kind === "any") this.put(s.test.prefix === undefined ? 0 : 1 + this.string(s.test.prefix))
    }
    this.list(s.predicates)
  }
  private ast(e: Ast): void {
    this.put(KINDS.indexOf(e.kind))
    switch (e.kind) {
      case "string":
        return this.put(this.string(e.value))
      case "number":
        return this.put(this.string(String(e.value)), NUMBER_TYPES.indexOf(e.type))
      case "var":
        return this.put(this.string(e.name))
      case "context":
      case "root":
        return
      case "path": {
        let id = 0
        if (e.text !== undefined) {
          id = this.paths.get(e.text) ?? this.paths.size + 1
          this.paths.set(e.text, id)
        }
        this.put(id, e.steps.length)
        return e.steps.forEach((s) => this.step(s))
      }
      case "call":
        this.put(this.string(e.prefix), this.string(e.local))
        return this.list(e.args)
      case "sequence":
      case "and":
      case "or":
      case "union":
        return this.list(e.items)
      case "compare":
        this.put(COMPARISONS.indexOf(e.op), Number(e.general))
        this.ast(e.left)
        return this.ast(e.right)
      case "arithmetic":
        this.put(ARITHMETIC.indexOf(e.op))
        this.ast(e.left)
        return this.ast(e.right)
      case "minus":
        return this.ast(e.of)
      case "map":
        this.ast(e.left)
        return this.ast(e.right)
      case "cast":
        this.put(this.string(e.prefix), this.string(e.local))
        return this.ast(e.of)
      case "if":
        this.ast(e.test)
        this.ast(e.then)
        return this.ast(e.else)
      case "quantified":
        this.put(Number(e.every), this.string(e.name))
        this.ast(e.in)
        return this.ast(e.satisfies)
      case "for":
        this.put(this.string(e.name))
        this.ast(e.in)
        return this.ast(e.return)
      case "absent":
        this.put(Number(e.attribute), e.names.length)
        return e.names.forEach((t) => this.name(t))
    }
  }
}

export class AstReader {
  private readonly code: string
  private readonly strings: ReadonlyArray<string>
  /** By index of the string; elements and attributes. */
  private readonly names: ReadonlyArray<Array<NameTest | undefined>> = [[], []]
  private i = 0

  constructor(code: string, strings: ReadonlyArray<string>) {
    this.code = code
    this.strings = strings
  }

  read(at: number): Ast {
    this.i = at
    return this.ast()
  }
  readTest(at: number): Ast {
    this.i = at
    for (let n = this.next() * 2; n > 0; n--) this.next()
    return this.ast()
  }
  /** Calls `f` with each of the names without which the test holds. */
  needs(at: number, f: (test: NameTest, attribute: boolean) => void): void {
    this.i = at
    for (let n = this.next(); n > 0; n--) {
      const attribute = this.next() === 1
      f(this.name(attribute ? 1 : 0), attribute)
    }
  }
  private digit(): number {
    return fromChar(this.code.charCodeAt(this.i++))
  }
  private next(): number {
    const n = this.digit()
    if (n < SMALL) return n
    return n < MANY ? SMALL + (n - SMALL) * 90 + this.digit() : LARGE + this.digit() * 90 + this.digit()
  }
  private string(): string {
    return this.strings[this.next()]!
  }
  private list(): Ast[] {
    const out: Ast[] = []
    for (let n = this.next(); n > 0; n--) out.push(this.ast())
    return out
  }
  private name(attribute: 0 | 1): NameTest {
    const i = this.next()
    const names = this.names[attribute]!
    const known = names[i]
    if (known) return known
    const s = this.strings[i]!
    const colon = s.indexOf(":")
    return (names[i] = { kind: "name", prefix: s.slice(0, colon), local: s.slice(colon + 1) })
  }
  private step(): Step {
    const axis = this.next()
    if (axis === 0) return { kind: "expr", expr: this.ast(), predicates: this.list() }
    const kind = this.next()
    let test: Test
    if (kind === 0) test = this.name(axis === 2 ? 1 : 0)
    else if (kind === 1) {
      const prefix = this.next()
      test = { kind: "any", prefix: prefix === 0 ? undefined : this.strings[prefix - 1]! }
    } else test = { kind: TESTS[kind] as "node" | "text" }
    return { kind: "axis", axis: AXES[axis - 1]!, test, predicates: this.list() }
  }
  private ast(): Ast {
    const kind = KINDS[this.next()]!
    switch (kind) {
      case "string":
        return { kind, value: this.string() }
      case "number":
        return { kind, value: Number(this.string()), type: NUMBER_TYPES[this.next()]! }
      case "var":
        return { kind, name: this.string() }
      case "context":
      case "root":
        return { kind }
      case "path": {
        const id = this.next()
        const steps: Step[] = []
        for (let n = this.next(); n > 0; n--) steps.push(this.step())
        return { kind, steps, text: id === 0 ? undefined : `#${id}` }
      }
      case "call":
        return { kind, prefix: this.string(), local: this.string(), args: this.list() }
      case "sequence":
      case "and":
      case "or":
      case "union":
        return { kind, items: this.list() }
      case "compare":
        return { kind, op: COMPARISONS[this.next()]!, general: this.next() === 1, left: this.ast(), right: this.ast() }
      case "arithmetic":
        return { kind, op: ARITHMETIC[this.next()]!, left: this.ast(), right: this.ast() }
      case "minus":
        return { kind, of: this.ast() }
      case "map":
        return { kind, left: this.ast(), right: this.ast() }
      case "cast":
        return { kind, prefix: this.string(), local: this.string(), of: this.ast() }
      case "if":
        return { kind, test: this.ast(), then: this.ast(), else: this.ast() }
      case "quantified":
        return { kind, every: this.next() === 1, name: this.string(), in: this.ast(), satisfies: this.ast() }
      case "for":
        return { kind, name: this.string(), in: this.ast(), return: this.ast() }
      case "absent": {
        const attribute = this.next() === 1
        const names: NameTest[] = []
        for (let n = this.next(); n > 0; n--) names.push(this.name(attribute && n === 1 ? 1 : 0))
        return { kind, names, attribute }
      }
    }
  }
}
