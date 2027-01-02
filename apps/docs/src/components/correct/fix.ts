// Changes fields of an invoice and proves that nothing else changed. Runs in a worker.
import { TRANSFER_CODES } from "beleglint/create"
import { compareInvoices, readInvoice, type ReadResult } from "beleglint/read"
import { CannotEdit, hasElement, readField, writeField, type Value } from "./edit-xml.ts"
import { field, fieldIds, lockedByProfile, pathOf, plain, tidy, type Change, type FieldId, type Values } from "./fields.ts"
import type { Locale } from "../../lib/i18n.ts"
import type { Pages } from "./pages.ts"

const TRANSFER = new Set<string>(TRANSFER_CODES)
const CII_PROPRIETARY_ACCOUNT =
  "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:ProprietaryID"

export type Fields =
  /** What the document has, and the fields that cannot be changed because it has several. */
  | { readonly values: Values; readonly locked: ReadonlyArray<FieldId> }
  | { readonly refusal: "ubl-pdf" | "encoding" | "doctype" }

const isRefusal = (e: unknown): e is CannotEdit & { readonly reason: "encoding" | "doctype" } => e instanceof CannotEdit && e.reason !== "repeated"

export const fieldsIn = async (file: Uint8Array): Promise<Fields> => {
  const { document, invoice } = await readInvoice(file)
  // ZUGFeRD and Factur-X are always CII, so beleglint cannot write such a PDF again.
  if (document.source === "pdf" && document.syntax !== "cii") return { refusal: "ubl-pdf" }
  const bytes = document.source === "pdf" ? await (await import("./pages.ts")).xmlOf(file) : file
  const values: Values = {}
  const locked: FieldId[] = []
  const excluded = new Set(lockedByProfile(document.specificationId))
  for (const id of fieldIds) {
    try {
      const path = pathOf(id, document.syntax)
      const value = readField(bytes, path)
      if (value) values[id] = value
      const needs = field(id).needs
      const nonTransfer = id === "BT-84" && invoice.payment?.code !== undefined && !TRANSFER.has(invoice.payment.code)
      const hasProprietary = id === "BT-84" && document.syntax === "cii" && hasElement(bytes, CII_PROPRIETARY_ACCOUNT)
      if (excluded.has(id) || nonTransfer || hasProprietary || (!value && needs && !hasElement(bytes, document.syntax === "cii" ? needs.cii : needs.ubl))) locked.push(id)
    } catch (e) {
      if (isRefusal(e)) return { refusal: e.reason }
      if (!(e instanceof CannotEdit)) throw e
      locked.push(id)
    }
  }
  return { values, locked }
}

export interface Fixed {
  /** XML or PDF, like the original. */
  readonly file: Uint8Array<ArrayBuffer>
  readonly changes: ReadonlyArray<Change>
  /** Of a PDF. */
  readonly pages?: Pages
}

/** Writes the values into the document. Throws if anything else would change, which would be a mistake of ours. `locale`: of new pages, if the old ones do not tell. */
export const fixInvoice = async (file: Uint8Array, values: Values, locale: Locale): Promise<Fixed> => {
  const opened = await readInvoice(file)
  const pdf = opened.document.source === "pdf" ? await import("./pages.ts") : undefined
  const bytes = pdf ? await pdf.xmlOf(file) : file
  const before = pdf ? await readInvoice(bytes) : opened
  const { syntax } = before.document
  const changes: Change[] = []
  let xml = Uint8Array.from(bytes)
  for (const id of fieldIds) {
    const wanted = values[id]
    if (!wanted) continue
    const after: Value = { value: tidy(id, wanted.value), ...(wanted.scheme ? { scheme: wanted.scheme } : {}) }
    const old = readField(bytes, pathOf(id, syntax))
    if (!after.value || (old?.value === after.value && old.scheme === after.scheme)) continue
    xml = writeField(xml, pathOf(id, syntax), after)
    changes.push({ id, ...(old ? { before: old } : {}), after })
  }
  onlyChanged(before, await readInvoice(xml), changes)
  for (const { id, after } of changes) {
    const now = readField(xml, pathOf(id, syntax))
    if (now?.value !== after.value || now.scheme !== (after.scheme ?? now.scheme)) throw new Error(`${id} was not written as it should be`)
  }
  return pdf && changes.length ? { changes, ...(await pdf.fixPdf(file, xml, before.invoice.number, changes, locale)) } : { file: pdf ? Uint8Array.from(file) : xml, changes }
}

/** Throws if the documents differ in anything but these fields. */
export const onlyChanged = (before: ReadResult, after: ReadResult, changes: ReadonlyArray<Change>) => {
  const allowed = changes.map(({ id }) => field(id).read)
  const other = compareInvoices(before, after).find(({ path: [part, ...rest] }) => part !== "unmapped" && !(part === "invoice" && allowed.some((a) => `${rest.join(".")}.`.startsWith(`${a}.`) || `${a}.`.startsWith(`${rest.join(".")}.`))))
  if (other) throw new Error(`${other.path.join(".")} would change as well`)
  // Without a valid IBAN, the BIC and the name of the account have no place in the object. With one, they do.
  const placed = new Set<string>()
  if (allowed.includes("payment")) {
    const ibanChange = changes.find(({ id }) => id === "BT-84")
    if (ibanChange) {
      const expected = ibanChange.after.value.replace(/\s+/g, "").toUpperCase()
      const actual = after.invoice.payment?.method === "transfer" ? after.invoice.payment.iban?.replace(/\s+/g, "").toUpperCase() : undefined
      if (actual !== expected) throw new Error("BT-84 was not accepted as a transfer IBAN")
      const bad = after.unmapped.find(({ term, reason }) => term === "BT-84" && (reason === "conflict" || reason === "unsupported-value"))
      if (bad) throw new Error(`BT-84 has ${bad.reason}`)
    }
    // The same goes for the method: some codes only mean a transfer if there is an account. The code itself is compared.
    const isTransferNow = before.invoice.payment?.method === "other" && after.invoice.payment?.method === "transfer"
    const [was, is] = [before, after].map(({ invoice }) => new Map(Object.entries(invoice.payment ?? {}).filter(([key]) => key !== "iban" && key !== "accountId"))) as [Map<string, unknown>, Map<string, unknown>]
    for (const key of new Set([...was.keys(), ...is.keys()])) {
      if (was.get(key) === is.get(key) || (key === "method" && isTransferNow)) continue
      const from = before.unmapped.find(({ term, value }) => (term === "BT-85" || term === "BT-86") && value.trim() === is.get(key))
      if (was.has(key) || !from) throw new Error(`payment.${key} would change as well`)
      placed.add(from.location)
    }
  }
  // What has no place in the object, for example an IBAN that is none, must be the same, too.
  const paths = changes.map(({ id }) => plain(pathOf(id, before.document.syntax)))
  const rest = ({ unmapped }: ReadResult) => unmapped.filter(({ location }) => !placed.has(location) && !paths.some((p) => plain(location).includes(`/${p}`))).map((u) => JSON.stringify(u))
  const [was, is] = [rest(before), rest(after)]
  const moved = [...was.filter((u) => !is.includes(u)), ...is.filter((u) => !was.includes(u))][0]
  if (moved) throw new Error(`${moved} would change as well`)
}
