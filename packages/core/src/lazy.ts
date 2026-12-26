// The parts that most validations do without, each loaded on first use: fontoxpath, the full XML
// parser (with Effect), libxml2, and what compiles Schematron files that there is no image of.
// Synchronous code asks for them with `get`; if a part is not there yet, that throws a Missing, and
// `withMissing` loads it and starts again. Each entry says how: index.ts loads them on demand,
// effect.ts up front (eager.ts).

export class Missing {
  readonly load: () => Promise<unknown>
  constructor(load: () => Promise<unknown>) {
    this.load = load
  }
}

const part = <M>() => {
  let module: M | undefined
  let load: (() => Promise<M>) | undefined
  return {
    get: (): M => {
      if (module === undefined) throw new Missing(async () => (module = await load!()))
      return module
    },
    set: (m: M) => {
      module = m
    },
    loadWith: (f: () => Promise<M>) => {
      load = f
    },
  }
}

export const xmlParser = part<typeof import("./xml.ts")>()
export const fontoxpath = part<typeof import("./xpath.ts")>()
export const libxml2 = part<typeof import("./libxml2.ts")>()
export const schematron = part<typeof import("./schematron/compile.ts")>()

/** Run code, loading what it turns out to need. */
export const withMissing = async <A>(f: () => A | Promise<A>): Promise<A> => {
  for (;;) {
    try {
      return await f()
    } catch (e) {
      if (!(e instanceof Missing)) throw e
      await e.load()
    }
  }
}
