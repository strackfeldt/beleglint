// The packages that are compared, each as a function that says whether an invoice is valid.
// The others are pinned to exact versions in package.json. To compare with a newer one, change it there.

type Validate = (invoice: Uint8Array) => Promise<boolean>

export const VALIDATORS = {
  beleglint: async (): Promise<Validate> => {
    const { validate } = await import(process.env.BELEGLINT ?? "beleglint")
    return async (invoice) => (await validate(invoice)).valid
  },
  /** An older build of beleglint. */
  before: async (): Promise<Validate> => {
    const { validate } = await import(process.env.BEFORE!)
    return async (invoice) => (await validate(invoice)).valid
  },
  attestwire: async (): Promise<Validate> => {
    const { validate } = await import("@attestwire/en16931")
    return async (invoice) => validate(invoice).valid
  },
  summand: async (): Promise<Validate> => {
    const { validateInvoice } = await import("@sweberdev/summand")
    return async (invoice) => validateInvoice(invoice).valid
  },
  "xrechnung-validator": async (): Promise<Validate> => {
    const { validate } = await import("xrechnung-validator")
    return async (invoice) => (await validate(Buffer.from(invoice))).valid
  },
}
export type Validator = keyof typeof VALIDATORS
