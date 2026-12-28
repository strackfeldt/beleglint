// XPath expressions as JavaScript closures over a Tree.
//
// The results are those of fontoxpath by construction: whatever this compiler does not know yields
// undefined, and whatever an expression meets at run time that would be a dynamic error (a value
// that is no number, two items where one is allowed) or is merely unusual throws BAIL. The caller
// then evaluates that very expression with fontoxpath. For this to be sound, an error may never go
// unnoticed: an operand is only skipped where fontoxpath skips it too, or if it is `safe`.
import { NumberError, numbers, type Decimal, type Long } from "../exact.ts"
import { add, divide, fromDouble, multiply, parseDecimal, subtract } from "./decimal.ts"
import { parseXPath, type Ast, type Axis, type Comparison, type NameTest, type Step, type Test } from "./parse.ts"
import { compareText, doubleText, isBlank, normalizeSpace, split, substring, translatePattern, trim, upperCase } from "./text.ts"
import { nameId, TEXT, TEXTS, workOn, type Tree } from "./tree.ts"

export const BAIL = Symbol("evaluate with fontoxpath")
const bail = (): never => {
  throw BAIL
}
const UNSUPPORTED = Symbol()
const unsupported = (): never => {
  throw UNSUPPORTED
}

// Item types. A node is its row; a text node is the row of its element.
type Type = "node" | "text" | "untyped" | "string" | "integer" | "decimal" | "double" | "boolean" | "date" | "empty" | "mixed"
/** An integer or a decimal is a number if that stands for it (decimal.ts), a Long otherwise. */
type Item = number | string | boolean | Long
type Visit = (row: number) => boolean
/** Calls `f` for nodes until it returns true: in any order, possibly more than once per node. */
type Walk = (n: number, f: Visit) => boolean

/** A compiled expression. `n` is the context node. */
export interface Expr {
  readonly type: Type
  /** Never yields more than one item. */
  readonly single: boolean
  /** Never throws BAIL. */
  readonly safe: boolean
  /** What the value depends on besides the document. */
  readonly depends: number
  readonly constant: boolean
  /** Nodes only. */
  readonly walk: Walk
  /** For "mixed", an `if` whose results have different types: the branch that applies. */
  readonly branch?: { readonly of: readonly [Expr, Expr]; readonly pick: (n: number) => 0 | 1 }
  /** All items, in order. */
  readonly all: (n: number) => ReadonlyArray<Item>
  /** The item, if any; throws BAIL if there are several. */
  readonly one: (n: number) => Item | undefined
  /** Effective boolean value. */
  readonly test: (n: number) => boolean
}

const FOCUS = 1
const FOCUS_NAME = 2
const POSITION = 4
const RULE = 8
const FIRST_VARIABLE = 16
const ANY_FOCUS = FOCUS | FOCUS_NAME | POSITION

// ---------------------------------------------------------------------------------------------
// Run state. Evaluation is synchronous and never nested, so one set of variables is enough.

let tree: Tree
let NAME: Int32Array
let PARENT: Int32Array
let END: Int32Array
let ATTRS: Int32Array
let FLAGS: Uint8Array
/** The node a rule fires on, and a number that is unique to it. */
let ruleNode = 0
let ruleStamp = 0
/** Results kept until the end of the run. */
const filled: Array<{ clear: () => void }> = []

export const begin = (t: Tree) => {
  workOn(t)
  tree = t
  NAME = t.name
  PARENT = t.parent
  END = t.end
  ATTRS = t.attrs
  FLAGS = t.flags
}
export const enterRule = (row: number) => {
  ruleNode = row
  ruleStamp++
}
export const finish = () => {
  for (const m of filled) m.clear()
  filled.length = 0
  tree = undefined as never
  workOn(undefined)
}

// ---------------------------------------------------------------------------------------------
// Building blocks

const yes: Visit = () => true
const noWalk: Walk = () => unsupported()

const isTrue = (type: Type, v: Item | undefined): boolean => {
  if (v === undefined) return false
  if (type === "date") return bail()
  return type === "node" || type === "text" ? true : Boolean(v)
}

type Info = Pick<Expr, "safe" | "depends">
const info = (...of: Info[]): Info => {
  let safe = true
  let depends = 0
  // Not for…of: this runs thousands of times before V8 compiles it.
  for (let i = 0; i < of.length; i++) {
    safe &&= of[i]!.safe
    depends |= of[i]!.depends
  }
  return { safe, depends }
}

// Thousands of these are made when rules are compiled, and an invoice may use each only once. So what
// they have in common is in methods, not in closures.

abstract class Base implements Expr {
  readonly type: Type
  readonly single: boolean
  readonly safe: boolean
  readonly depends: number
  get constant() {
    return false
  }
  constructor(type: Type, single: boolean, i: Info) {
    this.type = type
    this.single = single
    this.safe = i.safe
    this.depends = i.depends
  }
  walk(_n: number, _f: Visit): boolean {
    return unsupported()
  }
  abstract all(n: number): ReadonlyArray<Item>
  one(n: number): Item | undefined {
    const items = this.all(n)
    return items.length > 1 ? bail() : items[0]
  }
  test(n: number): boolean {
    return isTrue(this.type, this.one(n))
  }
}

/** At most one atomic item. */
class Atom extends Base {
  private readonly get: Expr["one"]
  constructor(type: Type, get: Expr["one"], i: Info) {
    super(type, true, i)
    this.get = get
  }
  override one(n: number) {
    return this.get(n)
  }
  all(n: number) {
    const v = this.get(n)
    return v === undefined ? [] : [v]
  }
}
const atom = (type: Type, one: Expr["one"], i: Info): Expr => new Atom(type, one, i)

class Bool extends Base {
  private readonly get: Expr["test"]
  constructor(get: Expr["test"], i: Info) {
    super("boolean", true, i)
    this.get = get
  }
  override test(n: number) {
    return this.get(n)
  }
  override one(n: number) {
    return this.get(n)
  }
  all(n: number) {
    return [this.get(n)]
  }
}
const bool = (test: Expr["test"], i: Info): Expr => new Bool(test, i)

const SAFE: Info = { safe: true, depends: 0 }

class Constant extends Base {
  private readonly items: ReadonlyArray<Item>
  override get constant() {
    return true
  }
  constructor(type: Type, items: ReadonlyArray<Item>) {
    super(type, items.length < 2, SAFE)
    this.items = items
  }
  all() {
    return this.items
  }
  override walk(_n: number, f: Visit) {
    return this.items.length > 0 ? super.walk(_n, f) : false
  }
}
const constant = (type: Type, v: Item): Expr => new Constant(type, [v])
const NOTHING: Expr = new Constant("empty", [])

/** Any number of atomic items. */
class Atoms extends Base {
  private readonly get: Expr["all"]
  constructor(type: Type, get: Expr["all"], i: Info) {
    super(type, false, i)
    this.get = get
  }
  all(n: number) {
    return this.get(n)
  }
}
const atoms = (type: Type, all: Expr["all"], i: Info): Expr => new Atoms(type, all, i)

// What `only`, `any` and `collect` found. Walks are nested, so whoever uses these restores the outer value.
let first = -1
let found = false
let collected: number[] = []
const collect: Visit = (row) => {
  collected.push(row)
  return false
}
const only: Visit = (row) => {
  if (first < 0) first = row
  else if (first !== row) bail()
  return false
}
const any: Visit = () => {
  found = true
  return false
}

class Nodes extends Base {
  private readonly go: Walk
  private readonly ordered: boolean
  /** @param ordered `walk` yields every node once, in document order */
  constructor(walk: Walk, single: boolean, ordered: boolean, i: Info, type: Type = "node") {
    super(type, single, i)
    this.go = walk
    this.ordered = ordered
  }
  override walk(n: number, f: Visit) {
    return this.go(n, f)
  }
  all(n: number): ReadonlyArray<Item> {
    const outer = collected
    const rows: number[] = (collected = [])
    this.walk(n, collect)
    collected = outer
    return this.ordered || rows.length < 2 ? rows : canonical(rows)
  }
  override one(n: number) {
    const outer = first
    first = -1
    this.walk(n, only)
    const row = first
    first = outer
    return row < 0 ? undefined : row
  }
  override test(n: number) {
    if (this.safe) return this.walk(n, yes)
    const outer = found
    found = false
    this.walk(n, any)
    const result = found
    found = outer
    return result
  }
}
const nodes = (walk: Walk, single: boolean, ordered: boolean, i: Info, type?: Type): Expr => new Nodes(walk, single, ordered, i, type)

/** Nodes with a better way to get all of them. */
class NodeList extends Nodes {
  private readonly get: Expr["all"]
  constructor(walk: Walk, single: boolean, i: Info, get: Expr["all"]) {
    super(walk, single, false, i)
    this.get = get
  }
  override all(n: number) {
    return this.get(n)
  }
  // The same node twice is two items.
  override one(n: number) {
    const items = this.get(n)
    return items.length > 1 ? bail() : (items[0] as number | undefined)
  }
}

/** Document order without duplicates. */
const canonical = (rows: number[]): number[] => {
  let sorted = true
  for (let i = 1; i < rows.length; i++)
    if (rows[i]! <= rows[i - 1]!) {
      sorted = false
      break
    }
  if (sorted) return rows
  rows.sort((a, b) => a - b)
  let k = 1
  for (let i = 1; i < rows.length; i++) if (rows[i] !== rows[i - 1]) rows[k++] = rows[i]!
  rows.length = k
  return rows
}

/** Items that are already known. */
class Known extends Base {
  private readonly get: Expr["all"]
  constructor(type: Type, single: boolean, depends: number, get: Expr["all"], safe = true) {
    super(type, single, { safe, depends })
    this.get = get
  }
  all(n: number) {
    return this.get(n)
  }
  override walk(n: number, f: Visit) {
    if (this.type !== "node" && this.type !== "text") return super.walk(n, f)
    for (const r of this.all(n)) if (f(r as number)) return true
    return false
  }
  override test(n: number) {
    return this.type === "node" || this.type === "text" ? this.all(n).length > 0 : super.test(n)
  }
}
const known = (type: Type, single: boolean, depends: number, get: Expr["all"], safe?: boolean): Expr => new Known(type, single, depends, get, safe)

/** Keeps the value for the last context node; for a value without a context, that is once per run. */
class Remembered extends Known {
  private readonly of: Expr
  private readonly context: boolean
  private at = -1
  private items: ReadonlyArray<Item> = []
  private testedAt = -1
  private result = false
  constructor(of: Expr, get: Expr["all"] = (n) => of.all(n)) {
    super(of.type, of.single, of.depends, get, of.safe)
    this.of = of
    this.context = of.depends !== 0
  }
  override all(n: number) {
    const at = this.context ? n : 0
    if (this.at !== at) {
      this.items = super.all(at)
      if (this.at < 0) filled.push(this)
      this.at = at
    }
    return this.items
  }
  override test(n: number) {
    const at = this.context ? n : 0
    if (this.testedAt !== at) {
      this.result = this.of.test(at)
      if (this.testedAt < 0) filled.push(this)
      this.testedAt = at
    }
    return this.result
  }
  clear() {
    this.at = this.testedAt = -1
    this.items = []
  }
}

/** Evaluate what does not depend on the context only once per run. */
const memo = (e: Expr): Expr => (e.depends !== 0 || e.constant || e.type === "mixed" || e instanceof Remembered ? e : new Remembered(e))

/** A schema's <let>, evaluated at the document node. */
export const globalVariable = (e: Expr): Expr => (e.constant ? e : memo(known(e.type, e.single, 0, () => e.all(0), e.safe)))

class RuleVariable extends Known {
  private at = -1
  private items: ReadonlyArray<Item> = []
  constructor(of: Expr) {
    super(of.type, of.single, RULE, (n) => of.all(n), of.safe)
  }
  override all() {
    if (this.at !== ruleStamp) {
      if (this.at < 0) filled.push(this)
      this.items = super.all(ruleNode)
      this.at = ruleStamp
    }
    return this.items
  }
  clear() {
    this.at = -1
    this.items = []
  }
}

/** A rule's <let>: evaluated on first use, once for every node the rule fires on. */
export const ruleVariable = (e: Expr): Expr => {
  if (e.type === "mixed") unsupported()
  return e.depends === 0 ? e : new RuleVariable(e)
}

// ---------------------------------------------------------------------------------------------
// Types

const textValue = (row: number): string => ((FLAGS[row]! & TEXTS) !== 0 || END[row] !== row + 1 + ATTRS[row]! ? bail() : tree.value(row))
const nodeValue = (row: number): string => tree.value(row)

class Values extends Base {
  private readonly of: Expr
  private readonly value: (row: number) => string
  constructor(of: Expr, value: (row: number) => string, i: Info) {
    super("untyped", false, i)
    this.of = of
    this.value = value
  }
  all(n: number) {
    return this.of.all(n).map((r) => this.value(r as number))
  }
  override one(n: number) {
    const row = this.of.one(n)
    return row === undefined ? undefined : this.value(row as number)
  }
}

const atomize = (e: Expr): Expr => {
  if (e.type !== "node" && e.type !== "text") return e
  const value = e.type === "node" ? nodeValue : textValue
  const i = { safe: e.safe && e.type === "node", depends: e.depends }
  return e.single
    ? atom("untyped", (n) => {
        const row = e.one(n)
        return row === undefined ? undefined : value(row as number)
      }, i)
    : new Values(e, value, i)
}

const isDecimal = (t: Type) => t === "integer" || t === "decimal"
const isNumber = (t: Type) => isDecimal(t) || t === "double"
const isText = (t: Type) => t === "string" || t === "untyped"

/** May evaluating `one` throw? */
const oneSafe = (e: Expr): boolean => e.safe && e.single

/** The only item of an argument declared as xs:string?. */
const stringArg = (e: Expr): Expr => {
  const a = atomize(e)
  if (!isText(a.type) && a.type !== "empty") unsupported()
  return a
}

/** Calculate with numbers of any length. An error is left to fontoxpath. */
const exactly = <A>(f: () => A | undefined): A => {
  try {
    return f() ?? bail()
  } catch (e) {
    if (e instanceof NumberError) return bail()
    throw e
  }
}
const isLong = (v: Item | undefined): v is Long => typeof v === "object"

/** @param s text that may have white space around it */
const readDecimal = (s: string): Decimal => {
  // Plain digits, by far the most common.
  let digits = s.length > 0 && s.length < 16
  for (let i = 0; digits && i < s.length; i++) {
    const c = s.charCodeAt(i)
    digits = c >= 48 && c <= 57
  }
  if (digits) return +s
  const t = trim(s)
  return parseDecimal(t) ?? exactly(() => numbers.read(t))
}
const DOUBLE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const readDouble = (s: string): number => {
  const t = trim(s)
  return DOUBLE.test(t) ? parseFloat(t) : bail()
}
const parseBoolean = (s: string): boolean => {
  const t = trim(s)
  return t === "true" || t === "1" ? true : t === "false" || t === "0" ? false : bail()
}
/** A date as YYYYMMDD. */
const parseDate = (s: string): number => {
  const m = /^([1-9]\d{3})-(\d\d)-(\d\d)$/.exec(s)
  if (!m) return bail()
  const year = +m[1]!
  const month = +m[2]!
  const day = +m[3]!
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) bail()
  return year * 10000 + month * 100 + day
}

/** The string value of an item, as fn:string and casts to xs:string give it. */
const stringOf = (type: Type): ((v: Item) => string) => {
  switch (type) {
    case "node":
      return nodeValue as (v: Item) => string
    case "text":
      return textValue as (v: Item) => string
    case "integer":
    case "decimal":
      // Below 0.000001, JavaScript writes an exponent.
      return (v) => (isLong(v) || (Math.abs(v as number) < 1e-6 && v !== 0) ? numbers.text(v as Decimal) : String(v))
    case "double":
      // Of more than 15 digits, there may be several choices.
      return (v) => (Math.abs(v as number) >= 2 ** 53 || /(?:\d\.?){16}/.test(String(v).replace(/^-?[0.]*/, "")) || (v !== 0 && Math.abs(v as number) < 1e-6) ? bail() : doubleText(v as number))
    case "date":
      return unsupported()
    default:
      return String
  }
}

/** Convert items of a type to the JavaScript value that comparisons and arithmetic work on. */
const converter = (from: Type, to: "number" | "boolean" | "string"): { readonly safe: boolean; readonly convert: (v: Item) => Item } => {
  const raw = from === "node" || from === "text" ? stringOf(from) : undefined
  const type = raw ? "untyped" : from
  const rawSafe = from !== "text"
  if (to === "string") return isText(type) ? { safe: rawSafe, convert: raw ?? ((v) => v) } : unsupported()
  if (to === "number" ? isNumber(type) : type === "boolean") return { safe: true, convert: (v) => v }
  if (type !== "untyped") return unsupported()
  const parse = to === "number" ? readDouble : parseBoolean
  return { safe: false, convert: raw ? (v) => parse(raw(v)) : (v) => parse(v as string) }
}

const COMPARE: Readonly<Record<Comparison, (a: Item, b: Item) => boolean>> = {
  "=": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
}

const COMPARE_TEXT: typeof COMPARE = {
  ...COMPARE,
  "<": (a, b) => compareText(a as string, b as string) < 0,
  "<=": (a, b) => compareText(a as string, b as string) <= 0,
  ">": (a, b) => compareText(a as string, b as string) > 0,
  ">=": (a, b) => compareText(a as string, b as string) >= 0,
}

const compareDecimals = (op: Comparison): ((a: Item, b: Item) => boolean) => {
  const compare = COMPARE[op]
  return (a, b) => (isLong(a) || isLong(b) ? compare(numbers.compare(a as Decimal, b as Decimal), 0) : compare(a, b))
}

/** The comparison of two numbers, and what to do with them before: a decimal and a double are compared as doubles. */
const numeric = (l: Type, op: Comparison, r: Type) => {
  const decimals = isDecimal(l) && isDecimal(r)
  return { compare: decimals ? compareDecimals(op) : COMPARE[op], operand: decimals ? (v: Item) => v : asDouble }
}
const asDouble = (v: Item): Item => (isLong(v) ? numbers.toDouble(v) : v)

const generalComparison = (l: Expr, op: Comparison, r: Expr): Expr => {
  const i = info(l, r)
  if (l.type === "empty" || r.type === "empty") {
    if (i.safe) return constant("boolean", false)
    return bool((n) => (r.all(n), l.all(n), false), i)
  }
  const atomic = (t: Type): Type => (t === "node" || t === "text" ? "untyped" : t)
  const lt = atomic(l.type)
  const rt = atomic(r.type)
  let compare = (isText(lt) && isText(rt) ? COMPARE_TEXT : COMPARE)[op]
  let cl: (v: Item) => Item
  let cr: (v: Item) => Item
  let safe: boolean
  if (lt === "date" && rt === "date") {
    cl = cr = (v) => v
    safe = true
  } else {
    const to = isNumber(lt) || isNumber(rt) ? "number" : lt === "boolean" || rt === "boolean" ? "boolean" : "string"
    if (to === "boolean" && op !== "=" && op !== "!=") unsupported()
    // Comparing a string with a number or a boolean is an error; only untyped values are cast. Whether
    // -0 is less than 0 then depends on how they are written, on either side.
    const mayDiffer = to === "number" && (lt === "untyped" || rt === "untyped")
    const zero = (c: ReturnType<typeof converter>, t: Type): typeof c => (mayDiffer && !isDecimal(t) ? { safe: false, convert: (v) => ((v = c.convert(v)), Object.is(v, -0) ? bail() : v) } : c)
    const a = zero(converter(l.type, to), lt)
    const b = zero(converter(r.type, to), rt)
    cl = a.convert
    cr = b.convert
    safe = a.safe && b.safe
    if (to === "number") {
      const n = numeric(lt, op, rt)
      compare = n.compare
      if (isDecimal(lt)) cl = n.operand
      if (isDecimal(rt)) cr = n.operand
    }
  }
  const both = { safe: i.safe && safe, depends: i.depends }
  const stop = l.safe && safe

  if (l.single && r.single)
    return bool((n) => {
      const y = r.one(n)
      if (y === undefined) {
        if (!l.safe) l.one(n)
        return false
      }
      const x = l.one(n)
      return x !== undefined && compare(cl(x), cr(y))
    }, both)

  let found = false
  let y: Item
  let ys: ReadonlyArray<Item>
  let set: Set<unknown> | undefined
  let keyOf = keys()
  const visit = (v: Item): boolean => {
    const x = cl(v)
    if (set ? x === x && set.has(keyOf(x)) : ys ? ys.some((y) => compare(x, y)) : compare(x, y)) {
      found = true
      return stop
    }
    return false
  }
  const scan = (n: number): boolean => {
    found = false
    if (l.type === "node" || l.type === "text") l.walk(n, visit)
    else for (const v of l.all(n)) if (visit(v)) break
    return found
  }
  if (r.single)
    return bool((n) => {
      const v = r.one(n)
      if (v === undefined) {
        if (!l.safe) l.all(n)
        return false
      }
      y = cr(v)
      return scan(n)
    }, both)
  let prepared = false
  return bool((n) => {
    // Always new, as it remembers long texts of the document. The keys of others are the same.
    keyOf = keys()
    if (!prepared) {
      const all = r.all(n)
      if (all.length === 0) {
        if (!l.safe) l.all(n)
        return false
      }
      ys = all.map(cr)
      set = op === "=" && ys.length > 8 ? new Set(ys.map((y) => keyOf(y))) : undefined
      prepared = r.constant && ys.every((y) => typeof y !== "string" || y.length <= PART)
    }
    return scan(n)
  }, both)
}

// ---------------------------------------------------------------------------------------------
// What rules ask for again and again
//
// Four shapes of the shipped rules took time in proportion to the square of their input. Only exactly these are kept,
// and everything else is evaluated as it always was, because what is kept may change neither a result nor an error, nor
// take noticeably more work for any document:
//
// - The usual way does all the work until several searches have shown that it is worth keeping something.
// - Something is read only if the usual way has read it as well, or would now. So it raises no new error.
// - Paths only go down by name, from one place. So each node occurs once and in order. A repeated node, a step back up or
//   a position would break that.
// - Where the usual way stops at the first value that matches, `AmongEarlier` notes only a single value, and `Search` gives
//   up if one of the others cannot be read.
// - Whatever else is close to these shapes stays with the usual way, and nothing that is kept contains another.
//
// `Once` is for the parts of a text, `AmongEarlier` for a value that must not occur twice, `Search` for the lines
// that belong to a VAT breakdown, and `FromAbove` for their sum.

/** How many searches at one place are made as usual before it is worth noting what they find. */
const SEARCHES = 6

/** `a/b/@c`, each step by name alone; `.` in between says nothing. */
const downwards = (ast: Ast): ReadonlyArray<NameStep> | undefined => {
  if (ast.kind === "context") return []
  if (ast.kind !== "path") return undefined
  const steps = ast.steps.filter((s) => s.kind !== "expr" || s.expr.kind !== "context" || s.predicates.length > 0)
  return steps.every(isName) ? steps : undefined
}
const isPlace = (e: Ast) => (e.kind === "number" && e.type === "integer") || (e.kind === "call" && e.prefix === "" && e.local === "last" && e.args.length === 0)

/** `a/b[1]/tokenize(., '…')[last()]`: the parts of a text, or some of them by their number. */
const isSplitText = (steps: ReadonlyArray<Step>) => {
  const last = steps[steps.length - 1]!
  if (last.kind !== "expr" || last.expr.kind !== "call" || last.expr.prefix !== "" || last.expr.local !== "tokenize") return false
  const [text, pattern] = last.expr.args
  if (last.expr.args.length !== 2 || text!.kind !== "context" || pattern!.kind !== "string") return false
  return steps.slice(0, -1).every((s) => s.kind === "axis" && s.axis === "child" && s.test.kind === "name" && s.predicates.every(isPlace)) && last.predicates.every(isPlace)
}
/**
 * In a loop, what does not depend on its variable is the same each time. Without this,
 * `every $line in tokenize(…) satisfies matches(tokenize(…)[last()], …)` splits the whole text for every line.
 */
class Once extends Base {
  private readonly of: Expr
  private at = -1
  private items: ReadonlyArray<Item> | undefined
  private item: { readonly v: Item | undefined } | undefined
  private result: boolean | undefined
  constructor(of: Expr) {
    super(of.type, of.single, of)
    this.of = of
  }
  // Each does what it did without this, only once. So what the usual way does not look at stays that way.
  all(n: number) {
    this.go(n)
    return (this.items ??= this.of.all(n))
  }
  override one(n: number) {
    this.go(n)
    return (this.item ??= { v: this.of.one(n) }).v
  }
  override test(n: number) {
    this.go(n)
    return (this.result ??= this.of.test(n))
  }
  clear() {
    this.at = -1
    this.items = this.item = this.result = undefined
  }
  private go(n: number) {
    if (n === this.at) return
    if (this.at < 0) filled.push(this)
    this.clear()
    this.at = n
  }
}
const inLoop = (e: Expr, steps: ReadonlyArray<Step>, env: Env): Expr =>
  env.loop && env.loop === env.focus && env.focus.type === "node" && isText(e.type) && (e.depends & ~(FOCUS | FOCUS_NAME)) === 0 && isSplitText(steps) ? new Once(e) : e

interface Places {
  /** Up to where the elements are noted: a row, or how many of those with the name. */
  at: number
  /** Where the first element with each value ends; undefined if there is none with a value. */
  first?: Map<unknown, number>
  /** Where the first element with any value ends. */
  start?: number
  /** They have to be looked through as usual. */
  usual?: boolean
}
/**
 * Whether a value also occurs before the current node, as in `@filename = preceding-sibling::Reference/@filename` or
 * `preceding::PaymentID/. = .`. Rules ask this of every such node, to find out whether all are different, so looking
 * at all earlier ones each time takes minutes for many thousands.
 *
 * After several searches, the values of the elements before the current node are noted, and of no others.
 */
class AmongEarlier extends Base {
  private readonly plain: Expr
  private readonly own: Expr
  private readonly siblings: boolean
  private readonly id: number
  private readonly rest: NamePath | undefined
  private searches = 0
  /** For siblings by their parent. */
  private readonly places = new Map<number, Places>()
  private keyOf = keys()
  /** Where the first element with the value of a node ends, if that is long: reading it once is enough. */
  private readonly long = new Map<number, number | undefined>()
  /** @param rest where the value is, below the elements that are looked through */
  constructor(plain: Expr, own: Expr, siblings: boolean, id: number, rest: NamePath | undefined) {
    super("boolean", true, plain)
    this.plain = plain
    this.own = own
    this.siblings = siblings
    this.id = id
    this.rest = rest
  }
  override test(n: number): boolean {
    if (this.searches === 0) filled.push(this)
    if (++this.searches <= SEARCHES || n === 0 || tree.isAttribute(n)) return this.plain.test(n)
    const parent = this.siblings ? PARENT[n]! : 0
    let places = this.places.get(parent)
    if (!places) this.places.set(parent, (places = { at: this.siblings ? parent + 1 + ATTRS[parent]! : 0 }))
    if (!places.usual) places.usual = this.siblings ? this.noteSiblings(places, n) : this.noteAll(places, n)
    if (places.usual) return this.plain.test(n)
    const { first, start } = places
    // Nodes may come in any order, so what is noted may be further on.
    return first !== undefined && start! <= n && this.own.walk(n, (row) => this.endOf(row, first)! <= n)
  }
  override one(n: number) {
    return this.test(n)
  }
  all(n: number) {
    return [this.test(n)]
  }
  clear() {
    this.searches = 0
    this.places.clear()
    this.long.clear()
    this.keyOf = keys()
  }
  private endOf(row: number, first: ReadonlyMap<unknown, number>): number | undefined {
    const v = nodeValue(row)
    if (v.length <= PART) return first.get(v)
    if (!this.long.has(row)) this.long.set(row, first.get(this.keyOf(v, false)))
    return this.long.get(row)
  }
  /** @returns whether they have to be looked through as usual */
  private noteSiblings(places: Places, n: number): boolean {
    for (; places.at < n; places.at = END[places.at]!) if (NAME[places.at] === this.id && this.note(places, places.at)) return true
    return false
  }
  private noteAll(places: Places, n: number): boolean {
    const list = tree.named(this.id)
    for (let row; (row = list[places.at]!) < n; places.at++) {
      // One inside another would have to be read twice, and would not end in the order they begin.
      if (list[places.at + 1]! < END[row]!) return true
      if (END[row]! > n) return false
      if (this.note(places, row)) return true
    }
    return false
  }
  private note(places: Places, row: number): boolean {
    const end = END[row]!
    const add: Visit = (at) => {
      // With one of the elements inside, the text would be read again when that one is noted, and so on for each level.
      for (let c = at + 1; c < END[at]!; c++) if (NAME[c] === this.id) return true
      const key = this.keyOf(nodeValue(at))
      const first = (places.first ??= new Map<unknown, number>())
      places.start ??= end
      if (!first.has(key)) first.set(key, end)
      return false
    }
    return this.rest ? this.rest.walk(row, add) : add(row)
  }
}
/** @param plain the comparison as usual @param own whose value, given by `value`, is searched for among `earlier` */
const amongEarlier = (plain: Expr, own: Ast, value: Expr, earlier: Ast, env: Env): Expr | undefined => {
  if (env.focus?.type !== "node" || value.type !== "node" || earlier.kind !== "path") return undefined
  const [first, ...others] = earlier.steps
  if (first?.kind !== "axis" || (first.axis !== "preceding-sibling" && first.axis !== "preceding") || first.test.kind !== "name" || first.predicates.length > 0) return undefined
  const rest = downwards({ kind: "path", steps: others, text: undefined })
  if (!downwards(own) || !rest) return undefined
  return new AmongEarlier(plain, value, first.axis === "preceding-sibling", idOf(env, first.test, false), rest.length > 0 ? namePath(rest, env) : undefined)
}

/** What `for`, `some` or `every` goes through. Its value is always there already. */
class LoopVariable extends Known {}
type Conversion = Extract<Ast, { kind: "call" }>
const isConversion = (e: Ast, env: Env): e is Conversion =>
  e.kind === "call" && e.args.length === 1 && (e.prefix === "" ? e.local === "normalize-space" : e.local === "decimal" && env.names.namespace(e.prefix) === XS)
/** Where `a/b/@c` is, or `xs:decimal(a/b)`, or `a/normalize-space(b)`: steps by name, and at most one of these two functions. */
const valueIn = (e: Ast, env: Env): ReadonlyArray<NameStep> | undefined => {
  if (isConversion(e, env)) return downwards(e.args[0]!)
  const last = e.kind === "path" ? e.steps[e.steps.length - 1]! : undefined
  if (e.kind !== "path" || last?.kind !== "expr" || last.predicates.length > 0 || !isConversion(last.expr, env)) return downwards(e)
  const rest = downwards(last.expr.args[0]!)
  const steps = rest && [...e.steps.slice(0, -1), ...rest]
  return steps?.every(isName) ? steps : undefined
}
/** `'S'`, `('S', 'Z')`, `true()` or `$rate` */
const isGiven = (e: Ast): boolean =>
  e.kind === "string" || e.kind === "number" || e.kind === "var" || (e.kind === "sequence" && e.items.every((i) => i.kind === "string")) || (e.kind === "call" && e.prefix === "" && e.args.length === 0 && (e.local === "true" || e.local === "false"))
/** `Status = 'DETAIL'`, or as in `not(Status) or Status = 'DETAIL'`, which the profile EXTENDED asks of each line. It contains no search. */
const isCondition = (e: Ast, env: Env): boolean =>
  e.kind === "or"
    ? e.items.every((i) => isCondition(i, env))
    : e.kind === "call"
      ? e.prefix === "" && e.local === "not" && e.args.length === 1 && downwards(e.args[0]!) !== undefined
      : e.kind === "compare" && e.general && e.op === "=" && ((isGiven(e.right) && valueIn(e.left, env) !== undefined) || (isGiven(e.left) && valueIn(e.right, env) !== undefined))
/** The parts of `[a = 'b' and c = $d][e = 'f']`, in the order in which they are evaluated. */
const conditions = (step: Step) => step.predicates.flatMap((p) => (p.kind === "and" ? p.items : [p]))
/** `Item/xs:decimal(Percent) = $rate`, either way round, where the variable is that of a loop. */
const pairIn = (e: Ast, env: Env) => {
  if (e.kind !== "compare" || !isCondition(e, env)) return undefined
  const [value, given] = e.right.kind === "var" ? [e.left, e.right] : [e.right, e.left]
  const variable = given.kind === "var" ? env.variable(given.name) : undefined
  return variable instanceof LoopVariable && (isDecimal(variable.type) || isText(variable.type)) ? { value, variable } : undefined
}
const isChild = (s: Step) => s.kind === "axis" && s.axis === "child" && s.test.kind === "name"
/**
 * The step that searches, in `/Invoice/InvoiceLine[Category = 'S'][Item/xs:decimal(Percent) = $rate]/Amount`,
 * `../../InvoiceLine[…]/Amount` or `//InvoiceLine[…]/Amount`, or -1. Up to it there is one place to start from and then
 * only children by name, so each node comes once and in order. After `//`, there may be no further step: elements inside
 * each other may have children in another order than their own.
 */
const searchIn = (steps: ReadonlyArray<Step>, env: Env): number => {
  let from = 0
  while (from < steps.length && isNodeStep(steps[from]!, "parent")) from++
  const root = steps[0]!
  if (from === 0 && (root.kind !== "expr" || root.expr.kind !== "root" || root.predicates.length > 0)) return -1
  const all = from === 0 && steps.length > 1 && isNodeStep(steps[1]!, "descendant-or-self")
  if (from === 0) from = all ? 2 : 1
  for (let i = from; i < (all ? 3 : steps.length); i++) {
    const s = steps[i]
    if (!s || !isChild(s) || !conditions(s).every((p) => isCondition(p, env))) return -1
    if (conditions(s).some((p) => pairIn(p, env))) return i
  }
  return -1
}
interface SearchParts {
  readonly nodes: Expr
  readonly before: ReadonlyArray<Expr>
  readonly key: Expr
  readonly variable: Expr
  readonly after: ReadonlyArray<Expr>
}
/**
 * Rules look for all lines with the VAT rate of a breakdown, for each breakdown, which took time in proportion to lines
 * times rates. This stands for the steps up to the one that searches; what follows them is evaluated as always.
 *
 * `plain` does all the work until several searches in a row, from the same place, have looked at every node. Only then are
 * the nodes sorted by the value that is looked for, or by each if one has several, which takes about as long as one
 * search. Of several values, `plain` may have read only those up to the first that matches. If another cannot be read,
 * `plain` goes on, and reports that only if it gets there. Afterwards a search finds, in the same order, the nodes for
 * which everything up to `key = $variable` holds, and evaluates the rest of the predicates for these as always.
 *
 * For rules that are added later: there is one index, for the last place. A loop inside others that goes back and forth
 * between two parents, as in `sum(//v ! ../../../g/l/sum(for $k in (…) return count(../l[p = $k])))`, sorts the nodes
 * again at each change, and reads many times what the usual way reads. No shipped rule does this.
 */
class Search {
  private readonly plain: Walk
  private readonly steps: ReadonlyArray<Step>
  private readonly env: Env
  /** How many steps up it begins, or 0 for the document. */
  private readonly up: number
  private parts: SearchParts | "none" | undefined
  /** The context node of the last search, where it began, and how many in a row from there looked at every node. */
  private from = -1
  private at = -1
  private complete = 0
  private index: ReadonlyMap<Item, ReadonlyArray<number>> | undefined
  constructor(plain: Walk, steps: ReadonlyArray<Step>, env: Env) {
    this.plain = plain
    this.steps = steps
    this.env = env
    this.up = steps.findIndex((s) => !isNodeStep(s, "parent"))
  }
  walk(n: number, f: Visit): boolean {
    if (n !== this.from) {
      let at = this.up === 0 ? 0 : n
      for (let i = this.up; i > 0; i--) {
        if (at === 0) return this.plain(n, f)
        at = PARENT[at]!
      }
      if (this.from < 0) filled.push(this)
      this.from = n
      if (at !== this.at) {
        this.at = at
        this.complete = 0
        this.index = undefined
      }
    }
    const { index } = this
    if (!index) {
      if (this.plain(n, f)) return true
      if (++this.complete === SEARCHES) this.index = this.sorted(n)
      return false
    }
    const { variable, after } = this.parts as SearchParts
    const wanted = mapKey(variable.one(0)!)
    // A text that is too long is not in the index, or there would be none.
    if (wanted === undefined) return false
    for (const row of index.get(wanted) ?? []) if (after.every((e) => e.test(row)) && f(row)) return true
    return false
  }
  clear() {
    this.from = this.at = -1
    this.index = undefined
  }
  private sorted(n: number) {
    const parts = (this.parts ??= this.compiled())
    if (parts === "none") return undefined
    const { nodes, before, key } = parts
    const index = new Map<Item, number[]>()
    const outer = collected
    try {
      for (const row of nodes.all(n) as ReadonlyArray<number>) {
        if (!before.every((e) => e.test(row))) continue
        for (const v of key.all(row)) {
          const k = mapKey(v)
          if (k === undefined) return undefined
          const same = index.get(k)
          if (!same) index.set(k, [row])
          else if (same[same.length - 1] !== row) same.push(row)
        }
      }
    } catch (e) {
      if (e !== BAIL && !(e instanceof NumberError)) throw e
      collected = outer // a path may have been in the middle of its nodes
      return undefined
    }
    return index
  }
  /** None if values are compared in another way than in a Map, or depend on more than the node. */
  private compiled(): SearchParts | "none" {
    const step = this.steps[this.steps.length - 1] as AxisStep
    // Paths that `plain` has as well are not shared with it: that would read all of their nodes instead of the first.
    const env: Env = { ...this.env, names: { ...this.env.names, shared: new Map() } }
    const inner: Env = { ...env, focus: focusOn("node") }
    const all = conditions(step)
    const i = all.findIndex((p) => pairIn(p, this.env))
    const { value, variable } = pairIn(all[i]!, this.env)!
    const nodes = path([...this.steps.slice(0, -1), { ...step, predicates: [] }], env)
    const before = all.slice(0, i).map((p) => compile(p, inner))
    const key = atomize(compile(value, inner))
    if (!(isDecimal(key.type) && isDecimal(variable.type)) && !(isText(key.type) && isText(variable.type))) return "none"
    if ([nodes, key, ...before].some((e) => (e.depends & ~(FOCUS | FOCUS_NAME)) !== 0)) return "none"
    return { nodes, before, key, variable, after: all.slice(i + 1).map((p) => compile(p, inner)) }
  }
}
/**
 * `sum(../../../InvoiceLine[Category = 'E']/xs:decimal(Amount))` is the same for every VAT breakdown, and with
 * `[xs:decimal(Percent) = $rate]` for every one with that rate. Each sum is made once, or a breakdown that is repeated
 * would add up all lines each time.
 *
 * After its steps up, or from the document, a path cannot refer to where it was evaluated, except through a variable.
 */
class FromAbove {
  private readonly plain: Expr
  private readonly up: number
  private readonly variable: Expr | undefined
  /** Where the values that are kept begin. */
  private at = -1
  private readonly values = new Map<Item | undefined, Item | undefined>()
  constructor(plain: Expr, up: number, variable: Expr | undefined) {
    this.plain = plain
    this.up = up
    this.variable = variable
  }
  one(n: number): Item | undefined {
    let at = this.up === 0 ? 0 : n
    for (let i = this.up; i > 0; i--) {
      if (at === 0) return this.plain.one(n)
      at = PARENT[at]!
    }
    const wanted = this.variable?.one(0)
    const key = wanted === undefined ? undefined : mapKey(wanted)
    if (key === undefined && wanted !== undefined) return this.plain.one(n)
    if (at !== this.at) {
      if (this.at < 0) filled.push(this)
      this.values.clear()
      this.at = at
    } else if (this.values.has(key)) return this.values.get(key)
    const v = this.plain.one(n)
    this.values.set(key, v)
    return v
  }
  clear() {
    this.at = -1
    this.values.clear()
  }
}
/** @param plain a single value that is made from all items of `of` */
const fromAbove = (plain: Expr, of: Ast, env: Env): Expr => {
  if (of.kind !== "path") return plain
  const up = of.steps.findIndex((s) => !isNodeStep(s, "parent"))
  const root = of.steps[0]!
  if (up < 0 || (up === 0 ? root.kind !== "expr" || root.expr.kind !== "root" : env.focus?.type !== "node")) return plain
  const variable = of.steps.flatMap(conditions).map((p) => pairIn(p, env)?.variable).find((v) => v !== undefined)
  // Without a variable, what begins at the document is remembered anyway.
  if ((up === 0 && !variable) || (plain.depends & ~(FOCUS | FOCUS_NAME | (variable?.depends ?? 0))) !== 0) return plain
  const kept = new FromAbove(plain, up, variable)
  return atom(plain.type, (n) => kept.one(n), plain)
}
/** What stands for a value in a Map of values of one type. None for a text so long that comparing many takes time. */
const mapKey = (v: Item): Exclude<Item, Long> | undefined => (isLong(v) ? String(v) : typeof v === "string" && v.length > PART ? undefined : v)

const valueComparison = (left: Expr, op: Comparison, right: Expr): Expr => {
  const l = atomize(left)
  const r = atomize(right)
  const same = (isNumber(l.type) && isNumber(r.type)) || (isText(l.type) && isText(r.type) && (op === "=" || op === "!=")) || (l.type === "boolean" && r.type === "boolean" && op === "=")
  if (!same) unsupported()
  const { compare, operand } = isNumber(l.type) ? numeric(l.type, op, r.type) : { compare: COMPARE[op], operand: (v: Item) => v }
  return atom("boolean", (n) => {
    const x = l.one(n)
    const y = r.one(n)
    return x === undefined || y === undefined ? undefined : compare(operand(x), operand(y))
  }, { safe: oneSafe(l) && oneSafe(r), depends: l.depends | r.depends })
}

const arithmetic = (left: Expr, op: "+" | "-" | "*" | "div", right: Expr): Expr => {
  const l = atomize(left)
  const r = atomize(right)
  const usable = (t: Type) => isNumber(t) || t === "untyped"
  if (!usable(l.type) || !usable(r.type)) unsupported()
  const cl = converter(l.type, "number").convert
  const cr = converter(r.type, "number").convert
  const type: Type = l.type === "double" || r.type === "double" || l.type === "untyped" || r.type === "untyped" ? "double" : l.type === "integer" && r.type === "integer" && op !== "div" ? "integer" : "decimal"
  const i = { safe: false, depends: l.depends | r.depends }
  if (type === "double") {
    const compute = { "+": (x: number, y: number) => x + y, "-": (x: number, y: number) => x - y, "*": (x: number, y: number) => x * y, div: (x: number, y: number) => x / y }[op]
    return atom(type, (n) => {
      const x = l.one(n)
      const y = r.one(n)
      return x === undefined || y === undefined ? undefined : compute(asDouble(cl(x)) as number, asDouble(cr(y)) as number)
    }, i)
  }
  const short = { "+": add, "-": subtract, "*": multiply, div: divide }[op]
  const long = op === "div" ? quotient(l.type === "integer", r.type === "integer") : { "+": numbers.add, "-": numbers.subtract, "*": numbers.multiply }[op]
  return atom(type, (n) => {
    const x = l.one(n) as Decimal | undefined
    const y = r.one(n) as Decimal | undefined
    if (x === undefined || y === undefined) return undefined
    return (typeof x === "number" && typeof y === "number" ? short(x, y) : undefined) ?? exactly(() => long(x, y))
  }, i)
}

/**
 * A quotient that is rounded, which depends on whether the operands are integers. What is certainly one
 * has that type; a decimal may also be one, for example if it comes from an `if` with both.
 */
const quotient = (xInteger: boolean, yInteger: boolean) => (x: Decimal, y: Decimal): Decimal | undefined => {
  const possible = (v: Decimal, integer: boolean) => (integer ? [true] : numbers.isWhole(v) ? [false, true] : [false])
  const [result, ...others] = possible(x, xInteger).flatMap((p) => possible(y, yInteger).map((q) => numbers.divide(x, y, p, q)))
  return others.every((other) => numbers.compare(other, result!) === 0) ? result : undefined
}

/** One type for expressions that are alternatives or parts of one sequence. */
const unify = (types: ReadonlyArray<Type>): Type => {
  if (types.includes("mixed")) unsupported()
  const present = [...new Set(types.filter((t) => t !== "empty"))]
  if (present.length === 0) return "empty"
  if (present.length === 1) return present[0]!
  return present.every((t) => t === "integer" || t === "decimal") ? "decimal" : unsupported()
}

// ---------------------------------------------------------------------------------------------
// Environment

interface Focus {
  /** "node": the context item is the node `n`; otherwise it is `item`. */
  readonly type: Type
  item: Item
  position: number
  last: number
}

export interface UserFunction {
  readonly params: ReadonlyArray<{ readonly name: string; readonly as: string | undefined }>
  readonly body: string
  /** `body`, if it is already parsed. */
  readonly ast?: () => Ast
  readonly as: string | undefined
}

export interface Names {
  readonly namespace: (prefix: string) => string | undefined
  /** Expressions that rules have in common, by their text. */
  readonly shared: Map<string, Expr>
  /** Functions of the schema by `{namespace}local`. */
  readonly functions: ReadonlyMap<string, UserFunction | ((arg: string) => boolean)>
}

interface Env {
  readonly names: Names
  readonly variable: (name: string) => Expr | undefined
  readonly focus: Focus | undefined
  /** Dependency bit for the next variable. */
  readonly bit: number
  /** Set where it does not matter whether the number 0 is an integer or a double. */
  readonly anyZero?: boolean
  /** The focus of a loop such as `every $line in … satisfies …`, inside of which it is the same each time. */
  readonly loop?: Focus | undefined
}

const focusOn = (type: Type): Focus => ({ type, item: "", position: 0, last: 0 })
const bind = (env: Env, name: string, e: Expr): Env => ({ ...env, variable: (v) => (v === name ? e : env.variable(v)), bit: env.bit * 2 })
const nextBit = (env: Env): number => (env.bit > 2 ** 28 ? unsupported() : env.bit)

const contextItem = (env: Env): Expr => {
  const focus = env.focus
  if (!focus) return unsupported()
  if (focus.type === "node") return nodes((n, f) => f(n), true, true, { safe: true, depends: FOCUS })
  if (focus.type === "text") return unsupported()
  return atom(focus.type, () => focus.item, { safe: true, depends: FOCUS })
}

const nodeContext = (env: Env): Expr => (env.focus?.type === "node" ? contextItem(env) : unsupported())

// ---------------------------------------------------------------------------------------------
// Paths

const namespaceOf = (env: Pick<Env, "names">, prefix: string): string => env.names.namespace(prefix) ?? unsupported()

const idOf = (env: Pick<Env, "names">, test: NameTest, attribute: boolean): number => (test.id ??= nameId(test.prefix ? namespaceOf(env, test.prefix) : null, test.local, attribute))

/** Test on elements or attributes; undefined if every one matches. */
const matcher = (env: Env, test: Test, attribute: boolean): { readonly id?: number; readonly match?: (row: number) => boolean } => {
  switch (test.kind) {
    case "name":
      return { id: idOf(env, test, attribute) }
    case "any": {
      if (test.prefix === undefined) return {}
      const namespace = namespaceOf(env, test.prefix)
      return { match: (row) => tree.nameOf(NAME[row]!).namespace === namespace }
    }
    default:
      return unsupported()
  }
}

/** Children spread over more rows than this are looked up by name if few have the name. */
const WIDE = 256
const FEW = 32

/** The index of the first row > `row` in an ascending list. */
const after = (list: ReadonlyArray<number>, row: number): number => {
  let low = 0
  let high = list.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (list[mid]! > row) high = mid
    else low = mid + 1
  }
  return low
}

const childWalk = (id: number | undefined, match: ((row: number) => boolean) | undefined): Walk => {
  if (id === undefined)
    return (n, f) => {
      const end = END[n]!
      for (let c = n + 1 + ATTRS[n]!; c < end; c = END[c]!) if ((!match || match(c)) && f(c)) return true
      return false
    }
  return (n, f) => {
    if (!tree.has(id)) return false
    const end = END[n]!
    let c = n + 1 + ATTRS[n]!
    if (end - c > WIDE) {
      const list = tree.named(id)
      const from = after(list, n)
      if (from + FEW >= list.length || list[from + FEW]! >= end) {
        for (let i = from; i < list.length && list[i]! < end; i++) if (PARENT[list[i]!] === n && f(list[i]!)) return true
        return false
      }
    }
    for (; c < end; c = END[c]!) if (NAME[c] === id && f(c)) return true
    return false
  }
}

const attributeWalk = (id: number | undefined, match: ((row: number) => boolean) | undefined): Walk => (n, f) => {
  const last = n + ATTRS[n]!
  for (let a = n + 1; a <= last; a++) if ((id === undefined ? !match || match(a) : NAME[a] === id) && f(a)) return true
  return false
}

const descendantWalk = (id: number | undefined, match: ((row: number) => boolean) | undefined, attribute: boolean): Walk =>
  id !== undefined
    ? (n, f) => {
        if (!tree.has(id)) return false
        const list = tree.named(id)
        const end = END[n]!
        // The attributes of `n` itself count for //@x, as they do in descendant-or-self::node()/@x.
        for (let i = n === 0 ? 0 : after(list, n); i < list.length && list[i]! < end; i++) if (f(list[i]!)) return true
        return false
      }
    : (n, f) => {
        const end = END[n]!
        for (let r = n + 1; r < end; r++) if (tree.isAttribute(r) === attribute && (!match || match(r)) && f(r)) return true
        return false
      }

/** What is known about the nodes a walk yields. */
interface Shape {
  readonly single: boolean
  readonly unique: boolean
  readonly ordered: boolean
  /** No node contains another. */
  readonly peers: boolean
  /** The step leads downwards, so steps from different nodes do not interleave unless those are nested. */
  readonly keepsOrder?: boolean
}
const ONE: Shape = { single: true, unique: true, ordered: true, peers: true }
const PEERS: Shape = { single: false, unique: true, ordered: true, peers: true }
const NESTED: Shape = { single: false, unique: true, ordered: true, peers: false }
/** The node itself, or nothing. */
const SELF: Shape = { ...ONE }
const MESS: Shape = { single: false, unique: false, ordered: false, peers: false }

type AxisStep = Extract<Step, { kind: "axis" }>

const isNodeStep = (s: Step, axis: Axis) => s.kind === "axis" && s.axis === axis && s.test.kind === "node" && s.predicates.length === 0

/** A walk along one axis, starting from a single node. */
const axisWalk = (env: Env, step: AxisStep, descendants: boolean): { walk: Walk; shape: Shape; reverse?: boolean } => {
  const { axis, test } = step
  if (test.kind === "node") {
    if (axis === "self") return { walk: (n, f) => f(n), shape: ONE }
    if (axis === "parent") return { walk: (n, f) => n > 0 && f(PARENT[n]!), shape: ONE }
    return unsupported()
  }
  const attribute = axis === "attribute"
  const { id, match } = matcher(env, test, attribute)
  if (descendants) {
    if (axis !== "child" && axis !== "attribute") unsupported()
    return { walk: descendantWalk(id, match, attribute), shape: attribute ? PEERS : NESTED }
  }
  const accepts = (row: number) => (id === undefined ? row > 0 && !tree.isAttribute(row) && (!match || match(row)) : NAME[row] === id)
  switch (axis) {
    case "child":
      return { walk: childWalk(id, match), shape: PEERS }
    case "attribute":
      return { walk: attributeWalk(id, match), shape: id === undefined ? PEERS : ONE }
    case "self":
      // To fontoxpath, `self::*` is true for an attribute.
      return { walk: (n, f) => (id === undefined && n > 0 && tree.isAttribute(n) ? bail() : accepts(n) && f(n)), shape: ONE }
    case "parent":
      return { walk: (n, f) => n > 0 && accepts(PARENT[n]!) && f(PARENT[n]!), shape: ONE }
    case "ancestor":
      return {
        walk: (n, f) => {
          for (let p = PARENT[n]!; p > 0; p = PARENT[p]!) if (accepts(p) && f(p)) return true
          return false
        },
        shape: { ...NESTED, ordered: false },
        reverse: true,
      }
    case "following-sibling":
      return {
        walk: (n, f) => {
          if (n === 0 || tree.isAttribute(n)) return false
          const end = END[PARENT[n]!]!
          for (let c = END[n]!; c < end; c = END[c]!) if (accepts(c) && f(c)) return true
          return false
        },
        shape: PEERS,
      }
    case "preceding-sibling":
      return {
        walk: (n, f) => {
          if (n === 0 || tree.isAttribute(n)) return false
          const p = PARENT[n]!
          for (let c = p + 1 + ATTRS[p]!; c < n; c = END[c]!) if (accepts(c) && f(c)) return true
          return false
        },
        shape: PEERS,
        reverse: true,
      }
    case "preceding":
      return {
        walk: (n, f) => {
          if (tree.isAttribute(n)) bail()
          if (id !== undefined) {
            for (const r of tree.named(id)) {
              if (r >= n) break
              // Not the ancestors.
              if (END[r]! <= n && f(r)) return true
            }
            return false
          }
          for (let r = 1; r < n; r++) if (END[r]! <= n && accepts(r) && f(r)) return true
          return false
        },
        shape: NESTED,
        reverse: true,
      }
    default:
      return unsupported()
  }
}

/** A predicate selects by position if it is a number or asks for the position. */
const isPositional = (e: Expr) => isNumber(e.type) || (e.depends & POSITION) !== 0

/** Remember the outcome of a predicate that only looks at the name of a node. */
const byName = (test: Visit): Visit => {
  let seen: Array<boolean | undefined> = []
  let used = false
  const cell = {
    clear: () => {
      seen = []
      used = false
    },
  }
  return (row) => {
    if (!used) {
      used = true
      filled.push(cell)
    }
    return (seen[tree.qname[row]!] ??= test(row))
  }
}

/** Apply predicates to the nodes that one context node yields. */
const filterWalk = (env: Env, base: Walk, asts: ReadonlyArray<Ast>, reverse: boolean): { walk: Walk; single: boolean; info: Info } => {
  let walk = base
  let single = false
  let all: Info = { safe: true, depends: 0 }
  for (const ast of asts) {
    const focus = focusOn("node")
    const p = compile(ast, { ...env, focus })
    if (p.constant && !p.single) unsupported()
    const from = walk
    const safeSoFar = all.safe
    if (isPositional(p)) {
      if (reverse) unsupported()
      if (p.constant) {
        const wanted = p.one(0) as number
        single = true
        walk =
          wanted === 1 && safeSoFar
            ? (n, f) => {
                let result = false
                from(n, (row) => {
                  result = f(row)
                  return true
                })
                return result
              }
            : (n, f) => {
                let i = 0
                let hit = -1
                from(n, (row) => {
                  if (++i === wanted) hit = row
                  return false
                })
                return hit >= 0 && f(hit)
              }
      } else {
        const keep = isNumber(p.type) ? (row: number) => p.one(row) === focus.position : (row: number) => p.test(row)
        single ||= isNumber(p.type) && (p.depends & (FOCUS | FOCUS_NAME)) === 0
        walk = (n, f) => {
          const rows: number[] = []
          from(n, (row) => {
            rows.push(row)
            return false
          })
          for (let i = 0; i < rows.length; i++) {
            focus.position = i + 1
            focus.last = rows.length
            if (keep(rows[i]!) && f(rows[i]!)) return true
          }
          return false
        }
      }
    } else {
      const named = (p.depends & ANY_FOCUS) === FOCUS_NAME && (p.depends & ~ANY_FOCUS) === 0 ? byName((row) => p.test(row)) : undefined
      walk = named ? (n, f) => from(n, (row) => named(row) && f(row)) : (n, f) => from(n, (row) => p.test(row) && f(row))
    }
    all = info(all, { safe: p.safe && (p.single || !isNumber(p.type)), depends: p.depends & ~ANY_FOCUS })
  }
  return { walk, single, info: all }
}

const path = (steps: ReadonlyArray<Step>, env: Env): Expr => {
  const searchAt = searchIn(steps, env)
  let walk: Walk | undefined
  let shape = ONE
  let all: Info = { safe: true, depends: 0 }
  /** The last step led to all descendants, but text nodes were left out. */
  let textsMissing = false

  const then = (step: Walk, s: Shape) => {
    const from = walk
    const origin = shape
    if (!from) {
      walk = step
      shape = s
      return
    }
    walk = (n, f) => from(n, (row) => step(row, f))
    if (origin.single) shape = s
    else if (s === SELF) shape = origin
    else if (s.keepsOrder && (s.peers || origin.peers)) shape = { single: false, unique: true, ordered: origin.ordered && origin.peers, peers: s.peers && origin.peers }
    else shape = MESS
  }
  /** Continue with every node once. */
  const settle = () => {
    if (!walk || shape.unique) return
    const from = walk
    walk = (n, f) => {
      const outer = collected
      const rows: number[] = (collected = [])
      from(n, collect)
      collected = outer
      for (const row of canonical(rows)) if (f(row)) return true
      return false
    }
    shape = NESTED
  }

  /** The steps up to this one have been compiled. */
  const searching = (i: number) => {
    if (i !== searchAt || !walk || !shape.unique) return
    const search = new Search(walk, steps.slice(0, i + 1), env)
    walk = (n, f) => search.walk(n, f)
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!
    settle()
    if (textsMissing && step.kind === "axis" && !startsOnElement(step)) unsupported()
    if (step.kind === "axis") {
      textsMissing = false
      if (i === 0) {
        if (env.focus?.type !== "node") unsupported()
        all = { safe: true, depends: FOCUS }
      }
      // `//x` is descendant::x, unless a predicate counts positions among siblings.
      const next = steps[i + 1]
      if (isNodeStep(step, "descendant-or-self")) {
        if (next?.kind === "axis" && (next.axis === "child" || next.axis === "attribute") && next.test.kind !== "node" && next.test.kind !== "text") {
          const axis = axisWalk(env, next, true)
          const plain = filterWalk(env, axis.walk, next.predicates, false)
          if (!next.predicates.some((p) => isPositional(compile(p, { ...env, focus: focusOn("node") })))) {
            then(plain.walk, { ...axis.shape, keepsOrder: true })
            all = info(all, plain.info)
            i++
            searching(i)
            continue
          }
        }
        if (!next) unsupported()
        textsMissing = true
        then((n, f) => {
          const end = END[n]!
          for (let r = n; r < end; r++) if ((r === n || !tree.isAttribute(r)) && f(r)) return true
          return false
        }, NESTED)
        continue
      }
      if (step.test.kind === "text") {
        if (step.axis !== "child" || step.predicates.length > 0 || i !== steps.length - 1) unsupported()
        const from = walk
        // The table knows one text node of an element. How many there are otherwise, and whether an
        // empty CDATA section is one, has to be known before anyone counts them.
        const texts: Walk = (n, f) => ((FLAGS[n]! & TEXTS) !== 0 ? bail() : (FLAGS[n]! & TEXT) !== 0 && f(n))
        return nodes(from ? (n, f) => from(n, (row) => texts(row, f)) : texts, false, shape.unique && shape.ordered, { ...all, safe: false }, "text")
      }
      const axis = axisWalk(env, step, false)
      const filtered = filterWalk(env, axis.walk, step.predicates, axis.reverse ?? false)
      all = info(all, filtered.info)
      const down = step.axis === "child" || step.axis === "attribute"
      if (step.axis === "self") then(filtered.walk, SELF)
      else then(filtered.walk, { ...axis.shape, single: axis.shape.single || filtered.single, keepsOrder: down })
      searching(i)
      continue
    }

    // An expression as a step.
    if (i > 0 && step.expr.kind === "context" && step.predicates.length === 0) continue
    const inner: Env = i === 0 ? env : { ...env, focus: focusOn("node") }
    const e = filter(compile(step.expr, inner), step.predicates, inner)
    if (i === 0) {
      if (steps.length === 1) return e
      if (e.type === "empty") return e.safe ? NOTHING : unsupported()
      if (e.type !== "node") unsupported()
      walk = (n, f) => e.walk(n, f)
      shape = e.single ? ONE : e instanceof Remembered ? NESTED : MESS
      all = e
      continue
    }
    if (e.type === "node" && (e.depends & ANY_FOCUS) === 0) {
      // The same nodes from everywhere, for example `//(/a | /b)`.
      const from = walk!
      if (!all.safe) unsupported()
      all = info(all, e)
      walk = (n, f) => from(n, yes) && e.walk(n, f)
      shape = e.single ? ONE : MESS
      textsMissing = false
      continue
    }
    if (textsMissing && !startsOnElement(step)) unsupported()
    textsMissing = false
    all = info(all, { safe: e.safe, depends: e.depends & ~ANY_FOCUS })
    if (e.type === "node") {
      then((n, f) => e.walk(n, f), e.single ? { ...MESS, single: true } : MESS)
      continue
    }
    // Only the last step may yield atomic values.
    if (i !== steps.length - 1 || e.type === "text" || e.type === "empty" || e.type === "mixed") unsupported()
    const from = nodes(walk!, shape.single, shape.unique && shape.ordered, all)
    if (from.single)
      return e.single ? atom(e.type, (n) => valueAt(from, e, n), all) : atoms(e.type, (n) => allAt(from, e, n), all)
    // fontoxpath loses values of other multi-valued steps.
    if (!e.single && step.expr.kind !== "call") unsupported()
    return atoms(e.type, (n) => from.all(n).flatMap((row) => e.all(row as number)), all)
  }
  return nodes(walk!, shape.single, shape.unique && shape.ordered, all)
}

/** The second time an expression occurs, its value is worth remembering. */
const sharedPath = (steps: ReadonlyArray<Step>, text: string, env: Env): Expr => {
  const { shared } = env.names
  const known = shared.get(text)
  if (known) {
    if (known instanceof Remembered || (steps.length === 1 && steps[0]!.predicates.length === 0)) return known
    const e = new Remembered(known)
    shared.set(text, e)
    return e
  }
  const e = memo(steps.every(isName) ? namePath(steps, env) : path(steps, env))
  if ((e.depends & ~(FOCUS | FOCUS_NAME)) === 0) shared.set(text, e)
  return e
}

type NameStep = AxisStep & { readonly test: { readonly kind: "name" } }
const isName = (s: Step, i: number, steps: ReadonlyArray<Step>): s is NameStep =>
  s.kind === "axis" && s.test.kind === "name" && s.predicates.length === 0 && (s.axis === "child" || (s.axis === "attribute" && i === steps.length - 1))

/** Children by name, as in `cac:Party/cac:PartyName/cbc:Name`; the last step may be an attribute. */
class NamePath extends Nodes {
  private readonly ids: ReadonlyArray<number>
  private readonly attribute: boolean
  constructor(ids: ReadonlyArray<number>, attribute: boolean) {
    super(noWalk, attribute && ids.length === 1, true, { safe: true, depends: FOCUS })
    this.ids = ids
    this.attribute = attribute
  }
  override walk(n: number, f: Visit) {
    // Most rules are about elements that an invoice does not have.
    return tree.has(this.ids[this.ids.length - 1]!) && this.from(0, n, f)
  }
  override one(n: number) {
    if (this.ids.length > 1 || this.attribute) return super.one(n)
    const id = this.ids[0]
    const end = END[n]!
    let row: number | undefined
    for (let c = n + 1 + ATTRS[n]!; c < end; c = END[c]!)
      if (NAME[c] === id) {
        if (row !== undefined) bail()
        row = c
      }
    return row
  }
  private from(k: number, n: number, f: Visit): boolean {
    const id = this.ids[k]!
    const last = k === this.ids.length - 1
    let c = n + 1
    if (last && this.attribute) {
      for (const end = c + ATTRS[n]!; c < end; c++) if (NAME[c] === id) return f(c)
      return false
    }
    c += ATTRS[n]!
    const end = END[n]!
    if (end - c > WIDE) {
      const list = tree.named(id)
      const at = after(list, n)
      if (at + FEW >= list.length || list[at + FEW]! >= end) {
        for (let i = at; i < list.length && list[i]! < end; i++) {
          const row = list[i]!
          if (PARENT[row] === n && (last ? f(row) : this.from(k + 1, row, f))) return true
        }
        return false
      }
    }
    for (; c < end; c = END[c]!) if (NAME[c] === id && (last ? f(c) : this.from(k + 1, c, f))) return true
    return false
  }
}

const namePath = (steps: ReadonlyArray<NameStep>, env: Env) =>
  new NamePath(steps.map((s) => idOf(env, s.test, s.axis === "attribute")), steps[steps.length - 1]!.axis === "attribute")

const valueAt = (from: Expr, e: Expr, n: number): Item | undefined => {
  const row = from.one(n)
  return row === undefined ? undefined : e.one(row as number)
}
const allAt = (from: Expr, e: Expr, n: number): ReadonlyArray<Item> => {
  const row = from.one(n)
  return row === undefined ? [] : e.all(row as number)
}

/** Does the step yield nothing for a text node? */
const startsOnElement = (step: Step): boolean => {
  if (step.kind === "axis") return step.axis === "child" || step.axis === "attribute"
  const starts = (e: Ast): boolean => (e.kind === "union" ? e.items.every(starts) : e.kind === "path" && startsOnElement(e.steps[0]!))
  return starts(step.expr)
}

/** Predicates on any expression: `(...)[...]`. */
const filter = (e: Expr, predicates: ReadonlyArray<Ast>, env: Env): Expr => {
  for (const ast of predicates) {
    if (e.type === "empty") return e.safe ? e : unsupported()
    if (e.type === "text") unsupported()
    const focus = focusOn(e.type)
    const p = compile(ast, { ...env, focus })
    if (p.constant && !p.single) unsupported()
    const source = e
    const i = info(e, { safe: p.safe && (p.single || !isNumber(p.type)), depends: p.depends & ~ANY_FOCUS })
    const numeric = isNumber(p.type)
    if (source.type === "node" && !isPositional(p)) {
      e = new NodeList((n, f) => source.walk(n, (row) => p.test(row) && f(row)), source.single, i, (n) => source.all(n).filter((row) => p.test(row as number)))
      continue
    }
    const all = (n: number) => {
      const items = source.all(n)
      const out: Item[] = []
      focus.last = items.length
      for (let k = 0; k < items.length; k++) {
        const row = source.type === "node" ? (items[k] as number) : 0
        focus.item = items[k]!
        focus.position = k + 1
        if (numeric ? p.one(row) === k + 1 : p.test(row)) out.push(items[k]!)
      }
      return out
    }
    // A number that is the same for all items selects one of them.
    e = known(source.type, source.single || (numeric && (p.depends & (FOCUS | FOCUS_NAME)) === 0), i.depends, all, i.safe)
  }
  return e
}

// ---------------------------------------------------------------------------------------------
// Functions

const XS = "http://www.w3.org/2001/XMLSchema"

const cast = (type: string, e: Expr): Expr => {
  if (e.branch) {
    const { of, pick } = e.branch
    const [x, y] = [cast(type, of[0]), cast(type, of[1])]
    return x.type === y.type ? atom(x.type, (n) => (pick(n) ? y : x).one(n), { safe: false, depends: e.depends }) : unsupported()
  }
  const a = atomize(e)
  if (a.type === "empty") return a
  const i = { safe: false, depends: a.depends }
  const from = (to: Type, convert: (v: Item) => Item, safe = false): Expr =>
    atom(to, (n) => {
      const v = a.one(n)
      return v === undefined ? undefined : convert(v)
    }, safe ? { safe: oneSafe(a), depends: a.depends } : i)
  switch (type) {
    case "decimal":
      if (isText(a.type)) return from("decimal", (v) => readDecimal(v as string))
      if (a.type === "integer" || a.type === "decimal") return from("decimal", (v) => v)
      return a.type === "double" ? from("decimal", (v) => fromDouble(v as number) ?? (Number.isFinite(v) ? exactly(() => numbers.fromDouble(v as number)) : bail())) : unsupported()
    case "boolean":
      if (isText(a.type)) return from("boolean", (v) => parseBoolean(v as string))
      return a.type === "boolean" ? a : unsupported()
    case "string":
      return a.type === "date" ? unsupported() : from("string", stringOf(a.type), a.type !== "double")
    case "date":
      return isText(a.type) ? from("date", (v) => parseDate(v as string)) : unsupported()
    default:
      return unsupported()
  }
}

/** The effective boolean value is a dynamic error for several atomic values. */
const testInfo = (e: Expr): Info => (e.type === "date" || (e.constant && !e.single) ? unsupported() : { safe: e.safe && (e.single || e.type === "node" || e.type === "text"), depends: e.depends })

const exists = (e: Expr): Expr => {
  if (e.type === "node" || e.type === "text") return bool((n) => e.test(n), e)
  return e.single ? bool((n) => e.one(n) !== undefined, e) : bool((n) => e.all(n).length > 0, e)
}

const countPoints = (s: string): number => {
  let n = s.length
  for (let i = 0; i < s.length; i++) if ((s.charCodeAt(i) & 0xfc00) === 0xd800) return [...s].length
  return n
}

const patterns = new Map<string, RegExp | undefined>()
const asciiPatterns = new Map<string, RegExp | undefined>()
/** Most texts are in ASCII, and the digits and letters of all scripts take long to compile. */
const patternFor = (pattern: string, ascii: boolean): RegExp => {
  const known = ascii ? asciiPatterns : patterns
  if (!known.has(pattern)) known.set(pattern, translatePattern(pattern, "", ascii))
  return known.get(pattern) ?? bail()
}
export const matches = (input: string, pattern: string): boolean => patternFor(pattern, /^[\0-\x7f]*$/.test(input)).test(input)

const splitters = new Map<string, RegExp | undefined>()
const tokenize = (input: string, pattern: string): string[] => {
  if (!splitters.has(pattern)) {
    const re = translatePattern(pattern, "g")
    // To match nothing is an error.
    splitters.set(pattern, re && "".search(re) < 0 ? re : undefined)
  }
  return split(input, splitters.get(pattern) ?? bail())
}

/** A function of strings, where an absent argument counts as "". */
const ofStrings = (type: Type, args: ReadonlyArray<Expr>, f: (a: string, b: string) => Item): Expr => {
  const [a, b] = args.map(stringArg)
  const i = { safe: oneSafe(a!) && (!b || oneSafe(b)), depends: a!.depends | (b?.depends ?? 0) }
  const compute = b ? (n: number) => f((a!.one(n) ?? "") as string, (b.one(n) ?? "") as string) : (n: number) => f((a!.one(n) ?? "") as string, "")
  return type === "boolean" ? bool(compute as (n: number) => boolean, i) : atom(type, compute, i)
}

type Padded = Extract<Ast, { kind: "call" }>
/** `concat(' ', x, ' ')` */
const isPadded = (e: Ast): e is Padded =>
  e.kind === "call" && e.prefix === "" && e.local === "concat" && e.args.length === 3 && [e.args[0]!, e.args[2]!].every((a) => a.kind === "string" && a.value === " ")

/** `contains(' a b c ', concat(' ', x, ' '))`, the usual way to look something up in a code list. */
const inList = (list: string, e: Expr): Expr => {
  let codes: Set<string> | undefined
  let uses = 0
  return bool((n) => {
    const code = (e.one(n) ?? "") as string
    if (code.length > list.length) return false // at once, however long it is
    if (code === "" || ++uses < 8 || code.includes(" ")) return list.includes(` ${code} `)
    // What stands before the first space and after the last one is not between spaces.
    codes ??= new Set(list.split(" ").slice(1, -1))
    return codes.has(code)
  }, { safe: oneSafe(e), depends: e.depends })
}

const sum = (e: Expr, anyZero = false): Expr => {
  const a = atomize(e)
  const i = { safe: false, depends: a.depends }
  if (a.type === "untyped" || a.type === "double") {
    const convert = converter(a.type, "number").convert
    return atom("double", (n) => {
      const items = a.all(n)
      // The sum of nothing is the integer 0, not a double.
      if (items.length === 0 && !anyZero) bail()
      // Starting with 0 would turn -0 into 0.
      let total = items.length === 0 ? 0 : -0
      for (const v of items) total += convert(v) as number
      return total
    }, i)
  }
  if (a.type === "integer" || a.type === "decimal") return atom(a.type, (n) => (a.all(n) as Decimal[]).reduce((x, y) => (typeof x === "number" && typeof y === "number" ? add(x, y) : undefined) ?? exactly(() => numbers.add(x, y)), 0), i)
  return unsupported()
}

const PART = 16_000
/**
 * What stands for a value in a Set or Map. To find the place of a text there, V8 only looks at its length
 * from 16,384 characters on, so many long ones would be compared with each other. These are found part by part.
 */
export const keys = () => {
  let parts: Map<string, { readonly id: number }> | undefined
  /** @param add whether a long text is remembered; without it, there is nothing for one that is new */
  return (v: Item, add = true): unknown => {
    // Two of these are never the same object. None has the value of a number.
    if (isLong(v)) v = String(v)
    if (typeof v !== "string" || v.length <= PART) return v
    parts ??= new Map()
    let key: { readonly id: number } | undefined
    for (let at = 0; at < v.length; at += PART) {
      const part = `${key?.id ?? ""} ${v.slice(at, at + PART)}`
      key = parts.get(part)
      if (!key) {
        if (!add) return undefined
        parts.set(part, (key = { id: parts.size }))
      }
    }
    return key
  }
}

const distinct = (e: Expr): Expr => {
  const a = atomize(e)
  if (a.type === "empty") return a
  if (!isText(a.type) && a.type !== "integer" && a.type !== "decimal") unsupported()
  return atoms(a.type, (n) => {
    const keyOf = keys()
    const seen = new Set<unknown>()
    return a.all(n).filter((v) => {
      const size = seen.size
      return seen.add(keyOf(v)).size > size
    })
  }, a)
}

/** normalize-space(); a test need not read all of a long text. */
class Normalized extends Atom {
  private readonly hasText: Expr
  constructor(e: Expr) {
    const value = ofStrings("string", [e], normalizeSpace)
    super("string", (n) => value.one(n), value)
    this.hasText = ofStrings("boolean", [e], (s) => !isBlank(s))
  }
  override test(n: number) {
    return this.hasText.test(n)
  }
}
const normalized = (e: Expr): Expr => new Normalized(e)

const call = (prefix: string, local: string, args: ReadonlyArray<Ast>, env: Env): Expr => {
  const arg = (i: number) => compile(args[i]!, env)
  const strings = () => args.map((_, i) => arg(i))
  if (prefix) {
    const namespace = namespaceOf(env, prefix)
    if (namespace === XS) return args.length === 1 ? cast(local, compile(args[0]!, { ...env, anyZero: local === "decimal" })) : unsupported()
    const f = env.names.functions.get(`{${namespace}}${local}`)
    if (!f) return unsupported()
    if (typeof f === "function") {
      const a = args.length === 1 ? atomize(arg(0)) : unsupported()
      if (!isText(a.type)) unsupported()
      return atom("boolean", (n) => f((a.one(n) ?? bail()) as string), { safe: false, depends: a.depends })
    }
    return callUser(f, strings(), env)
  }
  switch (`${local}/${args.length}`) {
    case "true/0":
      return constant("boolean", true)
    case "false/0":
      return constant("boolean", false)
    case "not/1": {
      const e = arg(0)
      return bool((n) => !e.test(n), testInfo(e))
    }
    case "boolean/1": {
      const e = arg(0)
      return bool((n) => e.test(n), testInfo(e))
    }
    case "exists/1":
      return exists(arg(0))
    case "empty/1": {
      const e = exists(arg(0))
      return bool((n) => !e.test(n), e)
    }
    case "count/1": {
      const e = arg(0)
      return atom("integer", (n) => e.all(n).length, e)
    }
    case "position/0":
    case "last/0": {
      const focus = env.focus ?? unsupported()
      return atom("integer", local === "last" ? () => focus.last || bail() : () => focus.position || bail(), { safe: true, depends: POSITION })
    }
    case "root/0":
    case "root/1": {
      const e = args.length ? arg(0) : nodeContext(env)
      // The context item always has a root; any other argument might be empty.
      if (e.type !== "node" || e.depends !== FOCUS || (args.length > 0 && args[0]!.kind !== "context")) unsupported()
      return ROOT
    }
    case "name/0":
    case "name/1":
    case "local-name/0":
    case "local-name/1": {
      const e = args.length ? arg(0) : nodeContext(env)
      if (e.type !== "node") unsupported()
      const own = args.length === 0 || args[0]!.kind === "context"
      return atom("string", (n) => {
        const row = e.one(n) as number | undefined
        if (row === undefined) return ""
        return local === "name" ? tree.lexical[tree.qname[row]!]! : row === 0 ? "" : tree.nameOf(NAME[row]!).local
      }, { safe: oneSafe(e), depends: own ? FOCUS_NAME : e.depends })
    }
    case "string/0":
    case "string/1": {
      const e = atomize(args.length ? arg(0) : contextItem(env))
      if (e.type === "empty") return constant("string", "")
      const text = stringOf(e.type)
      return atom("string", (n) => {
        const v = e.one(n)
        return v === undefined ? "" : text(v)
      }, { safe: oneSafe(e) && e.type !== "double", depends: e.depends })
    }
    case "normalize-space/0":
      return normalized(contextItem(env))
    case "normalize-space/1":
      return normalized(arg(0))
    case "string-length/0":
      return ofStrings("integer", [contextItem(env)], countPoints)
    case "string-length/1":
      return ofStrings("integer", strings(), countPoints)
    case "upper-case/1":
      return ofStrings("string", strings(), upperCase)
    case "contains/2": {
      const [list, code] = args as [Ast, Ast]
      if (list.kind === "string" && isPadded(code)) {
        const e = atomize(compile(code.args[1]!, env))
        if (isText(e.type)) return inList(list.value, e)
      }
      return ofStrings("boolean", strings(), (a, b) => a.includes(b))
    }
    case "starts-with/2":
      return ofStrings("boolean", strings(), (a, b) => a.startsWith(b))
    case "ends-with/2":
      return ofStrings("boolean", strings(), (a, b) => a.endsWith(b))
    case "substring-after/2":
      return ofStrings("string", strings(), (a, b) => {
        const at = a.indexOf(b)
        return at < 0 ? "" : a.slice(at + b.length)
      })
    case "substring-before/2":
      return ofStrings("string", strings(), (a, b) => {
        const at = a.indexOf(b)
        return at < 0 ? "" : a.slice(0, at)
      })
    case "substring/2":
    case "substring/3": {
      const [s, ...bounds] = strings()
      const text = stringArg(s!)
      if (!bounds.every((b) => isNumber(b.type) && b.single)) unsupported()
      return atom("string", (n) => {
        const v = (text.one(n) ?? "") as string
        const from = Math.round((bounds[0]!.one(n) ?? bail()) as number)
        const length = bounds[1] ? Math.round((bounds[1].one(n) ?? bail()) as number) : undefined
        return substring(v, from, length)
      }, { safe: false, depends: info(text, ...bounds).depends })
    }
    case "tokenize/2": {
      const [input, pattern] = strings().map(stringArg)
      return atoms("string", (n) => {
        const s = (input!.one(n) ?? "") as string
        const p = (pattern!.one(n) ?? bail()) as string
        return s === "" ? [] : tokenize(s, p)
      }, { safe: false, depends: input!.depends | pattern!.depends })
    }
    case "matches/2": {
      const [input, pattern] = strings().map(stringArg)
      return bool((n) => {
        const s = (input!.one(n) ?? "") as string
        return matches(s, (pattern!.one(n) ?? bail()) as string)
      }, { safe: false, depends: input!.depends | pattern!.depends })
    }
    case "distinct-values/1":
      return distinct(arg(0))
    case "sum/1":
      return fromAbove(sum(arg(0), env.anyZero), args[0]!, env)
    case "round/1":
    case "abs/1": {
      const e = atomize(arg(0))
      if (!isNumber(e.type) && e.type !== "untyped") unsupported()
      const convert = converter(e.type, "number").convert
      const exact = e.type === "integer" || e.type === "decimal"
      // `+ 0` turns -0 into 0, which only doubles have.
      const f = local === "abs" ? Math.abs : exact ? (x: number) => Math.round(x) + 0 : Math.round
      return atom(e.type === "untyped" ? "double" : e.type, (n) => {
        const v = e.one(n)
        if (v === undefined) return undefined
        if (isLong(v)) return local === "abs" ? numbers.abs(v) : numbers.round(v)
        return f(convert(v) as number)
      }, { safe: oneSafe(e) && e.type !== "untyped", depends: e.depends })
    }
    case "max/1": {
      const greater = compareDecimals(">")
      const e = arg(0)
      if (e.type !== "integer" && e.type !== "decimal") unsupported()
      return atom(e.type, (n) => {
        // Not Math.max(...items), which fails for very many.
        let max: Decimal | undefined
        for (const v of e.all(n) as ReadonlyArray<Decimal>) if (max === undefined || greater(v, max)) max = v
        return max
      }, e)
    }
    case "number/1": {
      const e = atomize(arg(0))
      if (!isNumber(e.type) && e.type !== "untyped") unsupported()
      const { convert } = converter(e.type, "number")
      // Without an item, or if it is not a number, the result is NaN: rare enough for fontoxpath.
      return atom("double", (n) => asDouble(convert(e.one(n) ?? bail())), { safe: false, depends: e.depends })
    }
    default:
      if (local !== "concat" || args.length < 2) return unsupported()
  }
  const parts = strings()
    .map(atomize)
    .filter((e) => e.type !== "empty")
  const texts = parts.map((e) => stringOf(e.type))
  return atom("string", (n) => {
    let out = ""
    for (let i = 0; i < parts.length; i++) {
      const v = parts[i]!.one(n)
      if (v !== undefined) out += texts[i]!(v)
    }
    return out
  }, { safe: parts.every((e) => oneSafe(e) && e.type !== "double"), depends: info(...parts).depends })
}

/** Functions defined in the schema: evaluate the arguments, then the body with them bound. */
const callUser = (f: UserFunction, args: ReadonlyArray<Expr>, env: Env): Expr => {
  if (args.length !== f.params.length) unsupported()
  let inner: Env = { names: env.names, variable: () => undefined, focus: undefined, bit: env.bit }
  const cells: Array<{ items: ReadonlyArray<Item> }> = []
  const values = args.map((a, i): Expr["all"] => {
    const { name, as } = f.params[i]!
    const cell: { items: ReadonlyArray<Item> } = { items: [] }
    cells.push(cell)
    const bit = nextBit(inner)
    if (as === undefined) {
      inner = bind(inner, name, known(a.type, a.single, bit, () => cell.items))
      return (n) => a.all(n)
    }
    if (as !== "xs:decimal" || !(a.branch?.of ?? [a]).every((b) => ["node", "untyped", "integer", "decimal"].includes(b.type))) unsupported()
    const value = cast("decimal", a)
    inner = bind(inner, name, known("decimal", true, bit, () => cell.items))
    return (n) => [value.one(n) ?? bail()]
  })
  const body = compile(f.ast?.() ?? parseXPath(f.body, true) ?? unsupported(), inner)
  const returns = f.as === "xs:decimal" ? body.type === "integer" || body.type === "decimal" : f.as === "xs:boolean" && body.type === "boolean"
  if (!returns || !body.single || (body.depends & (ANY_FOCUS | RULE)) !== 0) unsupported()
  return atom(body.type, (n) => {
    const items = values.map((v) => v(n))
    items.forEach((v, i) => (cells[i]!.items = v))
    return body.one(0) ?? bail()
  }, { safe: false, depends: info(...args).depends })
}

// ---------------------------------------------------------------------------------------------
// Expressions

const ROOT: Expr = nodes((_, f) => f(0), true, true, { safe: true, depends: 0 })

/** Whether the result is 0 if the operand is, so that its type matters as little as that of the result. */
const keepsZero = (ast: Ast): boolean =>
  ast.kind === "call"
    ? ast.prefix === "" && (ast.local === "sum" || ast.local === "round") && ast.args.length === 1
    : ast.kind === "arithmetic" && (ast.op === "*" || ast.op === "div") && ast.right.kind === "number" && ast.right.value !== 0

const compile = (ast: Ast, env: Env): Expr => {
  const e = compileOne(ast, env.anyZero && !keepsZero(ast) ? { ...env, anyZero: false } : env)
  return ast.kind === "var" || ast.kind === "root" ? e : memo(e)
}

const compileOne = (ast: Ast, env: Env): Expr => {
  switch (ast.kind) {
    case "string":
      return constant("string", ast.value)
    case "number":
      return constant(ast.type, ast.value)
    case "var":
      return env.variable(ast.name) ?? unsupported()
    case "context":
      return contextItem(env)
    case "root":
      return ROOT
    case "path":
      return inLoop(ast.text !== undefined && env.focus?.type === "node" ? sharedPath(ast.steps, ast.text, env) : path(ast.steps, env), ast.steps, env)
    case "call":
      return call(ast.prefix, ast.local, ast.args, env)
    case "sequence": {
      const items = ast.items.map((a) => compile(a, env))
      const type = unify(items.map((e) => e.type))
      if (type === "empty") return items.every((e) => e.safe) ? NOTHING : unsupported()
      if (type === "text") unsupported()
      const present = items.filter((e) => e.type !== "empty")
      const i = info(...items)
      if (items.every((e) => e.constant)) {
        const all = present.flatMap((e) => e.all(0))
        return new Constant(type, all)
      }
      const all = (n: number) => present.flatMap((e) => e.all(n))
      if (type !== "node") return atoms(type, all, i)
      return new NodeList((n, f) => present.some((e) => e.walk(n, f)), false, i, all)
    }
    case "and":
    case "or": {
      const tests = ast.items.map((a) => compile(a, env))
      const i = info(...tests.map(testInfo))
      const [a, b] = tests
      if (tests.length === 2) return bool(ast.kind === "and" ? (n) => a!.test(n) && b!.test(n) : (n) => a!.test(n) || b!.test(n), i)
      return bool(ast.kind === "and" ? (n) => tests.every((e) => e.test(n)) : (n) => tests.some((e) => e.test(n)), i)
    }
    case "compare": {
      const operands = { ...env, anyZero: true }
      const l = compile(ast.left, operands)
      const r = compile(ast.right, operands)
      if (!ast.general) return valueComparison(l, ast.op, r)
      const plain = generalComparison(l, ast.op, r)
      return ast.op === "=" ? (amongEarlier(plain, ast.left, l, ast.right, env) ?? amongEarlier(plain, ast.right, r, ast.left, env) ?? plain) : plain
    }
    case "arithmetic":
      return arithmetic(compile(ast.left, env), ast.op, compile(ast.right, env))
    case "minus": {
      const e = compile(ast.of, env)
      if (!isNumber(e.type)) unsupported()
      if (e.constant && e.one(0) !== 0) return constant(e.type, -(e.one(0) as number))
      return atom(e.type, (n) => {
        const v = e.one(n) as Decimal | undefined
        return v === undefined ? undefined : isLong(v) ? numbers.negative(v) : e.type === "double" ? -v : 0 - v
      }, { safe: oneSafe(e), depends: e.depends })
    }
    case "union": {
      const items = ast.items.map((a) => compile(a, env))
      if (!items.every((e) => e.type === "node")) unsupported()
      return nodes((n, f) => {
        for (const e of items) if (e.walk(n, f)) return true
        return false
      }, false, false, info(...items))
    }
    case "map": {
      const left = compile(ast.left, env)
      if (left.type === "empty" || left.type === "text") unsupported()
      const focus = focusOn(left.type)
      const right = compile(ast.right, { ...env, focus })
      if ((right.depends & POSITION) !== 0 || right.type === "text") unsupported()
      const i = info(left, { safe: right.safe, depends: right.depends & ~ANY_FOCUS })
      const isNode = left.type === "node"
      const all = (n: number) =>
        left.all(n).flatMap((v) => {
          focus.item = v
          return right.all(isNode ? (v as number) : 0)
        })
      return known(right.type, left.single && right.single, i.depends, all, i.safe)
    }
    case "cast": {
      if (namespaceOf(env, ast.prefix) !== XS) unsupported()
      const e = cast(ast.local, compile(ast.of, env))
      if (e.type === "empty") unsupported()
      return atom(e.type, (n) => e.one(n) ?? bail(), { safe: false, depends: e.depends })
    }
    case "if": {
      const test = compile(ast.test, env)
      const then = compile(ast.then, env)
      const other = compile(ast.else, env)
      const i = info(testInfo(test), then, other)
      const types = [then.type, other.type]
      if (types.includes("node") && types.some(isNumber)) return { type: "mixed", single: true, constant: false, depends: i.depends, safe: false, walk: bail, all: bail, one: bail, test: bail, branch: { of: [then, other], pick: (n) => (test.test(n) ? 0 : 1) } }
      const type = unify(types)
      if (type === "empty" || type === "text") unsupported()
      const pick = (n: number) => (test.test(n) ? then : other)
      const single = then.single && other.single
      if (type === "node") return new NodeList((n, f) => pick(n).walk(n, f), single, i, (n) => pick(n).all(n))
      return single ? atom(type, (n) => pick(n).one(n), i) : atoms(type, (n) => pick(n).all(n), i)
    }
    case "absent": {
      const { names, attribute } = ast
      const path = new NamePath(names.map((t, i) => idOf(env, t, attribute && i === names.length - 1)), attribute)
      return bool((n) => !path.test(n), path)
    }
    case "quantified": {
      const source = compile(ast.in, env)
      if (source.type === "text") unsupported()
      if (source.type === "empty") return source.safe ? constant("boolean", ast.every) : unsupported()
      const bit = nextBit(env)
      const cell: Item[] = [0]
      const test = compile(ast.satisfies, bind({ ...env, loop: env.focus }, ast.name, new LoopVariable(source.type, true, bit, () => cell)))
      const { every } = ast
      return bool((n) => {
        for (const v of source.all(n)) {
          cell[0] = v
          if (test.test(n) !== every) return !every
        }
        return every
      }, info(source, { ...testInfo(test), depends: test.depends & ~bit }))
    }
    case "for": {
      const source = compile(ast.in, env)
      if (source.type === "text" || source.type === "empty" || source.type === "mixed") unsupported()
      const bit = nextBit(env)
      const cell: Item[] = [0]
      const result = compile(ast.return, bind({ ...env, loop: env.focus }, ast.name, new LoopVariable(source.type, true, bit, () => cell)))
      if (result.type === "text" || result.type === "mixed") unsupported()
      const i = info(source, { safe: result.safe, depends: result.depends & ~bit })
      const all = (n: number) =>
        source.all(n).flatMap((v) => {
          cell[0] = v
          return result.all(n)
        })
      if (!source.single || !result.single || result.type === "node") return known(result.type, source.single && result.single, i.depends, all, i.safe)
      return atom(result.type, (n) => {
        const v = source.one(n)
        if (v === undefined) return undefined
        cell[0] = v
        return result.one(n)
      }, i)
    }
  }
}

// Expressions from images are known to compile, so parts of them can wait until they are evaluated.
// Many never are: `a and b` where `a` does not hold, or `//x[...]` in a document without x.

/**
 * The id of a name on a path that the document does not have, so that the path leads nowhere. Only
 * looks as far as nothing can go wrong. 0 if there is none.
 */
const missingOn = (ast: Ast, env: Env): number => {
  if (ast.kind !== "path") return 0
  for (const s of ast.steps) {
    if (s.kind === "axis") {
      if (s.test.kind === "name") {
        const id = idOf(env, s.test, s.axis === "attribute")
        if (!tree.has(id)) return id
      }
    } else if (s.expr.kind !== "root" && s.expr.kind !== "context") return 0
    if (s.predicates.length > 0) return 0
  }
  return 0
}

/** Compiles an expression when a document has all that it is about; until then its value is the empty sequence. */
class Lazy {
  private readonly ast: Ast
  private readonly env: Env
  private missing = 0
  private compiled: Expr | undefined
  constructor(ast: Ast, env: Env) {
    this.ast = ast
    this.env = env
  }
  get(): Expr | undefined {
    if (this.compiled) return this.compiled
    if (this.missing !== 0 && !tree.has(this.missing)) return undefined
    this.missing = missingOn(this.ast, this.env)
    return this.missing === 0 ? (this.compiled = compile(this.ast, this.env)) : undefined
  }
}

const lazyTest = (ast: Ast, env: Env): Expr["test"] => {
  if (ast.kind === "and" || ast.kind === "or") {
    const { items } = ast
    const until = ast.kind === "or"
    const tests: Array<Expr["test"]> = []
    return (n) => {
      for (let i = 0; i < items.length; i++) if ((tests[i] ??= lazyTest(items[i]!, env))(n) === until) return until
      return !until
    }
  }
  if (ast.kind === "call" && ast.prefix === "" && ast.args.length === 1) {
    const [arg] = ast.args as [Ast]
    if (ast.local === "not") {
      const test = lazyTest(arg, env)
      return (n) => !test(n)
    }
    if (ast.local === "exists" && arg.kind === "path") return lazyTest(arg, env)
  }
  const e = new Lazy(ast, env)
  return (n) => e.get()?.test(n) ?? false
}

const topLevel = (names: Names, variable: Env["variable"]): Env => ({ names, variable, focus: focusOn("node"), bit: FIRST_VARIABLE })

export const mentionId = (test: NameTest, attribute: boolean, names: Names): number => idOf({ names }, test, attribute)

/** A test from an image. */
export const testOf = (ast: Ast, names: Names, variable: Env["variable"]): Expr["test"] => lazyTest(ast, topLevel(names, variable))

const NO_ROWS: ReadonlyArray<number> = []

/** The nodes that the context of a rule selects, from an image. */
export const selectionOf = (ast: Ast, names: Names, variable: Env["variable"]): (() => ReadonlyArray<number>) => {
  const env = topLevel(names, variable)
  const items = (ast.kind === "union" ? ast.items : [ast]).map((a) => new Lazy(a, env))
  return () => {
    let rows = NO_ROWS
    for (const item of items) {
      const own = item.get()?.all(0) as ReadonlyArray<number> | undefined
      if (own && own.length > 0) rows = rows.length === 0 ? own : canonical([...rows, ...own])
    }
    return rows
  }
}

/** Compile an expression evaluated with a node as context item, or undefined if it needs fontoxpath. */
export const compileXPath = (source: string | Ast, names: Names, variable: (name: string) => Expr | undefined): Expr | undefined => {
  const ast = typeof source === "string" ? parseXPath(source) : source
  if (!ast) return undefined
  try {
    return compile(ast, topLevel(names, variable))
  } catch (e) {
    if (e === UNSUPPORTED || e === BAIL) return undefined
    throw e
  }
}

/** `string-join((e) ! string(.), ' ')` */
export const joined = (e: Expr): ((n: number) => string) | undefined => {
  const all = texts(e)
  return all && ((n) => all(n).join(" "))
}
/** Every item as text. */
export const texts = (e: Expr): ((n: number) => string[]) | undefined => {
  try {
    const text = stringOf(e.type)
    return (n) => e.all(n).map(text)
  } catch (x) {
    if (x === UNSUPPORTED) return undefined
    throw x
  }
}
