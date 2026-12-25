// The conversion itself, as strict as `beleglint convert`: the result is read again and compared, and every
// difference is reported. Whether the result follows the rules is checked by the caller.
import { createInvoice, InvoiceInputError, type InvoiceInput, type InvoiceIssue } from "beleglint/create"
import { compareInvoices, readInvoice, type Difference } from "beleglint/read"

export type Target = "ubl" | "cii"
export type Converted = {
  /** What the result does not say like the original. If there is no result: what could not be in it. */
  readonly differences: ReadonlyArray<Difference>
} & (
  | { readonly xml: string; readonly specification?: { readonly before?: string; readonly after?: string } }
  /** Without `xml`, the invoice cannot be written, and these are the reasons. */
  | { readonly xml?: undefined; readonly issues: ReadonlyArray<Pick<InvoiceIssue, "path" | "message">> }
)

export const convertInvoice = async (bytes: Uint8Array, to: Target): Promise<Converted> => {
  const before = await readInvoice(bytes)
  const { specificationId, otherFiles } = before.document
  // Files next to the invoice in a PDF have no place in XML.
  const files: ReadonlyArray<Difference> = otherFiles?.length ? [{ path: ["document", "otherFiles"], before: otherFiles }] : []
  let xml: string
  try {
    // createInvoice checks the input itself.
    ;({ xml } = await createInvoice(before.invoice as unknown as InvoiceInput, { syntax: to, profile: (specificationId?.includes("xrechnung") ? "xrechnung" : "en16931") as "xrechnung", validate: false }))
  } catch (e) {
    if (!(e instanceof InvoiceInputError)) throw e
    return { issues: e.issues.map(({ path, message }) => ({ path, message })), differences: [...files, ...before.unmapped.map((content, i): Difference => ({ path: ["unmapped", i], before: content }))] }
  }
  const after = await readInvoice(xml)
  const now = after.document.specificationId
  return {
    xml,
    differences: [...files, ...compareInvoices(before, after)],
    ...(now === specificationId ? {} : { specification: { ...(specificationId === undefined ? {} : { before: specificationId }), ...(now === undefined ? {} : { after: now }) } }),
  }
}
