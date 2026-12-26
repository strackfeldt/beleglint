// Runs a Type 1 font: a small PostScript program that defines the font, the second part of it encrypted. Only the words
// that font files use are known. Anything else throws, because programs then disagree on what the font says.
import { STANDARD } from "./encodings.ts"
import { latin1 } from "./document.ts"
import { table } from "./table.ts"

class Name {
  readonly name: string
  constructor(name: string) {
    this.name = name
  }
}
class Procedure {
  readonly body: ReadonlyArray<Token>
  constructor(body: ReadonlyArray<Token>) {
    this.body = body
  }
}
class Word {
  readonly word: string
  constructor(word: string) {
    this.word = word
  }
}
/** Something whose value does not matter: a string, a file, an empty place in an array. */
class Other {}
/** What the encrypted part has of a glyph or subroutine. */
class Data {
  readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }
}
/** An empty string to read into. */
class Room {
  readonly length: number
  constructor(length: number) {
    this.length = length
  }
}
type PsValue = number | boolean | Name | Procedure | Data | Room | Other | PsValue[] | Map<string, PsValue>
type Token = PsValue | Word

export interface Type1Font {
  readonly encoding: ReadonlyArray<string | undefined>
  /** The first number of the font matrix. */
  readonly scale: number
  /** How many bytes to skip in each glyph and subroutine. Negative if they are not encrypted. */
  readonly skip: number
  readonly glyphs: ReadonlyMap<string, Uint8Array>
  readonly subroutines: ReadonlyMap<number, Uint8Array>
}

const SPACE = /[\0\t\n\f\r ]/
const REGULAR = /[^\0\t\n\f\r ()<>[\]{}/%]/
const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
const MAX_DEPTH = 20
const MAX_STEPS = 1_000_000
const EMPTY = new Other()
const bad = (what: string) => new Error(`bad PostScript: ${what}`)

/** `decrypt` gives the second part of the font, whose data starts at this place of the first. */
export const runType1 = (first: Uint8Array, decrypt: (start: number) => Uint8Array, visit: (count: number) => void): Type1Font => {
  let bytes = first
  let source = latin1(bytes)
  let at = 0

  const regular = () => {
    const start = at
    while (at < source.length && REGULAR.test(source[at]!)) at++
    return source.slice(start, at)
  }
  const token = (depth: number): Token | undefined => {
    for (;;) {
      while (at < source.length && SPACE.test(source[at]!)) at++
      if (source[at] !== "%") break
      while (at < source.length && source[at] !== "\n" && source[at] !== "\r") at++
    }
    const c = source[at]
    if (c === undefined) return undefined
    if (c === "/") {
      at++
      return new Name(regular())
    }
    if (c === "(") {
      let open = 0
      do {
        const s = source[at++]
        if (s === undefined) throw bad("open string")
        if (s === "\\") at++
        else if (s === "(") open++
        else if (s === ")") open--
      } while (open)
      return EMPTY
    }
    if (c === "{") {
      at++
      if (depth >= MAX_DEPTH) throw bad("too deep")
      const body: Token[] = []
      let open = 0
      for (;;) {
        const t = token(depth + 1)
        if (t === undefined) throw bad("open procedure")
        if (t instanceof Word && t.word === "[") open++
        if (t instanceof Word && t.word === "]" && --open < 0) throw bad("]")
        if (t instanceof Word && t.word === "}") {
          if (open) throw bad("open array")
          return new Procedure(body)
        }
        body.push(t)
      }
    }
    if (c === "[" || c === "]" || c === "}") {
      at++
      return new Word(c)
    }
    const word = regular()
    if (!word) throw bad(c)
    return NUMBER.test(word) ? Number(word) : new Word(word)
  }

  let steps = 0
  const count = (n: number) => {
    steps += n
    if (steps > MAX_STEPS) throw bad("too long")
  }
  const stack: PsValue[] = []
  const dictionaries: Array<Map<string, PsValue>> = []
  const marks: number[] = []
  const pop = (): PsValue => {
    // What stands before a mark belongs to someone else.
    if (stack.length <= (marks.at(-1) ?? 0)) throw bad("nothing to use")
    return stack.pop()!
  }
  const integer = () => {
    const v = pop()
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 65535) throw bad("no number")
    return v
  }
  const name = () => {
    const v = pop()
    if (!(v instanceof Name)) throw bad("no name")
    return v.name
  }
  const procedure = () => {
    const v = pop()
    if (!(v instanceof Procedure)) throw bad("no procedure")
    return v
  }
  const truth = () => {
    const v = pop()
    if (typeof v !== "boolean") throw bad("no condition")
    return v
  }
  const same = (a: PsValue, b: PsValue) => (a instanceof Name && b instanceof Name ? a.name === b.name : a === b)
  const run = (body: Procedure, depth: number) => {
    if (depth > MAX_DEPTH) throw bad("too deep")
    for (const t of body.body) execute(t, depth)
  }

  const WORDS = table<(depth: number) => void>({
    dict: () => (integer(), stack.push(new Map())),
    array: () => {
      const length = integer()
      count(length)
      stack.push(Array.from({ length }, () => EMPTY))
    },
    string: () => stack.push(new Room(integer())),
    // One space, and then as many bytes as there is room for.
    readstring: () => {
      const room = pop()
      if (!(room instanceof Room) || !(pop() instanceof Other) || at + 1 + room.length > bytes.length) throw bad("readstring")
      stack.push(new Data(bytes.subarray(at + 1, at + 1 + room.length)), true)
      at += 1 + room.length
    },
    definefont: () => {
      const font = pop()
      name()
      stack.push(font)
    },
    mark: () => {
      marks.push(stack.length)
    },
    begin: () => {
      const v = pop()
      if (!(v instanceof Map)) throw bad("no dictionary")
      dictionaries.push(v)
    },
    end: () => {
      if (!dictionaries.pop()) throw bad("end without begin")
    },
    def: () => {
      const v = pop()
      const key = name()
      const dictionary = dictionaries.at(-1)
      if (!dictionary) throw bad("no dictionary")
      dictionary.set(key, v)
    },
    dup: () => {
      const v = pop()
      stack.push(v, v)
    },
    pop: () => void pop(),
    exch: () => {
      const [b, a] = [pop(), pop()]
      stack.push(b, a)
    },
    index: () => {
      const n = integer()
      if (n >= stack.length - (marks.at(-1) ?? 0)) throw bad("nothing to use")
      stack.push(stack[stack.length - 1 - n]!)
    },
    readonly: () => stack.push(pop()),
    noaccess: () => stack.push(pop()),
    executeonly: () => stack.push(pop()),
    put: () => {
      const v = pop()
      const key = pop()
      const list = pop()
      if (Array.isArray(list) && typeof key === "number" && key >= 0 && key < list.length && Number.isInteger(key)) list[key] = v
      else if (list instanceof Map && key instanceof Name) list.set(key.name, v)
      else throw bad("put")
    },
    get: () => {
      const key = pop()
      const list = pop()
      const v = list instanceof Map && key instanceof Name ? list.get(key.name) : Array.isArray(list) && typeof key === "number" ? list[key] : undefined
      if (v === undefined) throw bad("get")
      stack.push(v)
    },
    known: () => {
      const key = name()
      const dictionary = pop()
      if (!(dictionary instanceof Map)) throw bad("no dictionary")
      stack.push(dictionary.has(key))
    },
    eq: () => stack.push(same(pop(), pop())),
    ne: () => stack.push(!same(pop(), pop())),
    not: () => stack.push(!truth()),
    and: () => {
      const [b, a] = [truth(), truth()]
      stack.push(a && b)
    },
    or: () => {
      const [b, a] = [truth(), truth()]
      stack.push(a || b)
    },
    if: (depth) => {
      const yes = procedure()
      if (truth()) run(yes, depth + 1)
    },
    ifelse: (depth) => {
      const [no, yes] = [procedure(), procedure()]
      run(truth() ? yes : no, depth + 1)
    },
    for: (depth) => {
      const body = procedure()
      const [last, step, first] = [integer(), integer(), integer()]
      if (!step) throw bad("endless")
      for (let i = first; i <= last; i += step) {
        stack.push(i)
        run(body, depth + 1)
      }
    },
    true: () => stack.push(true),
    false: () => stack.push(false),
    currentdict: () => {
      const dictionary = dictionaries.at(-1)
      if (!dictionary) throw bad("no dictionary")
      stack.push(dictionary)
    },
    currentfile: () => stack.push(EMPTY),
    // Neither other fonts nor words of the printer are there.
    FontDirectory: () => stack.push(new Map()),
    systemdict: () => stack.push(new Map()),
    userdict: () => stack.push(new Map()),
    StandardEncoding: () => (count(256), stack.push(Array.from({ length: 256 }, (_, i) => new Name(STANDARD[i] ?? ".notdef")))),
    "[": () => marks.push(stack.length),
    "]": () => {
      const mark = marks.pop()
      if (mark === undefined) throw bad("]")
      stack.push(stack.splice(mark))
    },
  })
  const execute = (t: Token, depth: number) => {
    count(1)
    if (!(t instanceof Word)) return void stack.push(t)
    // Fonts give short names to what stands around each glyph.
    for (let i = dictionaries.length - 1; i >= 0; i--) {
      const own = dictionaries[i]!.get(t.word)
      if (own instanceof Procedure) return run(own, depth + 1)
      if (own !== undefined) return void stack.push(own)
    }
    const word = WORDS[t.word]
    if (!word) throw bad(t.word.slice(0, 40))
    word(depth)
  }

  /** Skips the code that improves the shape of small letters. It is the same in most fonts, and long. */
  const hints = () => {
    let open = 0
    do {
      const t = token(0)
      if (t === undefined) throw bad("open array")
      count(1)
      if (t instanceof Word && t.word === "[") open++
      else if (t instanceof Word && t.word === "]") open--
      else if (!open) throw bad("OtherSubrs")
    } while (open)
    stack.push(EMPTY)
  }
  const runTo = (last: string) => {
    for (;;) {
      const t = token(0)
      if (t === undefined) throw bad(`no ${last}`)
      if (t instanceof Word && t.word === last) break
      execute(t, 0)
      if (t instanceof Name && t.name === "OtherSubrs") hints()
    }
    if (!(pop() instanceof Other)) throw bad(last)
  }
  try {
    runTo("eexec")
    bytes = decrypt(at)
    source = latin1(bytes)
    at = 0
    const font = stack.at(-1)
    runTo("closefile")
    if (!(font instanceof Map) || font.get("FontType") !== 1) throw bad("no font")
    const matrix = font.get("FontMatrix")
    const numbers = matrix instanceof Procedure ? matrix.body : matrix
    if (!Array.isArray(numbers) || numbers.length !== 6 || !numbers.every((n) => typeof n === "number")) throw bad("no matrix")
    const encoding = font.get("Encoding")
    if (!Array.isArray(encoding) || encoding.length !== 256) throw bad("no encoding")
    const inner = font.get("Private")
    const glyphs = font.get("CharStrings")
    if (!(inner instanceof Map) || !(glyphs instanceof Map)) throw bad("no glyphs")
    const skip = inner.get("lenIV") ?? 4
    if (typeof skip !== "number") throw bad("lenIV")
    const data = (v: PsValue) => {
      if (!(v instanceof Data)) throw bad("no glyph")
      return v.bytes
    }
    const subroutines = inner.get("Subrs") ?? []
    if (!Array.isArray(subroutines)) throw bad("no subroutines")
    return {
      scale: numbers[0] as number,
      encoding: encoding.map((n) => (n instanceof Name && n.name !== ".notdef" ? n.name : undefined)),
      skip,
      glyphs: new Map([...glyphs].map(([name, v]) => [name, data(v)])),
      subroutines: new Map(subroutines.flatMap((v, i) => (v === EMPTY ? [] : [[i, data(v)] as const]))),
    }
  } finally {
    visit(steps)
  }
}
