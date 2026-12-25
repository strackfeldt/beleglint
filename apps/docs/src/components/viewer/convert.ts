// The conversion itself, as strict as `beleglint convert`: the result is read again and compared, and every
// difference is reported. Whether the result follows the rules is checked by the caller.
import { createInvoice, InvoiceInputError, type InvoiceInput, type InvoiceIssue } from "beleglint/create"
import { compareInvoices, readInvoice, type Difference, type ReadResult } from "beleglint/read"
import { paymentFacts, type Topic } from "./payment.ts"

export type Target = "ubl" | "cii"
export type Converted = {
  /** What the result does not say like the original. If there is no result: what could not be in it. */
  readonly differences: ReadonlyArray<Difference>
} & (
  | { readonly xml: string; /** What the result says differently about the payment. */ readonly changed: ReadonlyArray<Topic>; readonly specification?: { readonly before?: string; readonly after?: string } }
  /** Without `xml`, the invoice cannot be written, and these are the reasons. */
  | { readonly xml?: undefined; readonly issues: ReadonlyArray<Pick<InvoiceIssue, "path" | "message">> }
)

/** These say more about an account, but not which one it is. */
const ACCOUNT_DETAILS: ReadonlyArray<unknown> = ["bic", "text", "reference", "creditorIdOwner"]

/** Whoever pays by the new file must not pay another amount, another one or into another account without knowing. */
const changedPayment = (before: ReadResult, after: ReadResult, differences: ReadonlyArray<Difference>): ReadonlyArray<Topic> => {
  const { doubts, direction } = paymentFacts(before)
  const { payee, payment } = before.invoice
  const changed = new Set<Topic>()
  if (direction !== undefined && direction !== paymentFacts(after).direction) changed.add("kind")
  // Named only where it cannot be read from: the new file would look as if there were none.
  if (!payee && doubts.payee?.kind === "also") changed.add("payee")
  if (!payment && doubts.account?.kind === "also") changed.add("account")
  for (const { path: [part, field, detail] } of differences) {
    if ((part === "totals" && field === "due") || (part === "invoice" && field === "currency")) changed.add("amount")
    if (part !== "invoice") continue
    if (field === "dueDate") changed.add("due")
    if (field === "payee") changed.add("payee")
    if (field === "payment" && !ACCOUNT_DETAILS.includes(detail)) changed.add("account")
  }
  return [...changed]
}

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
  const differences = compareInvoices(before, after)
  return {
    xml,
    changed: changedPayment(before, after, differences),
    differences: [...files, ...differences],
    ...(now === specificationId ? {} : { specification: { ...(specificationId === undefined ? {} : { before: specificationId }), ...(now === undefined ? {} : { after: now }) } }),
  }
}
