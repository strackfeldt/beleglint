// The form is laid out like the invoice it writes.
import { useEffect, useMemo, useRef, useState } from "react"
import { FilePlusIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { showDecimal } from "../shared/decimal"
import { change, extras, formatPath, getAt, hasRate, newDraft, newLine, withGroups, type Path } from "../shared/draft"
import { accountNumbers, canPutBack, dropsDetails, putBack, type RemovedDetails } from "../shared/recipient"
import type { Draft, InvoiceIssue, Preview, Syntax } from "../shared/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { AreaField, DecimalField, FormContext, SelectField, TextField } from "./form"
import { countryCodes } from "./lib/countries"
import { today, useStored } from "./lib/hooks"
import { issueText, useText } from "./lib/text"

interface Outcome {
  readonly saved: boolean
  /** Why it failed, if not because of the invoice. */
  readonly message?: string
  readonly issues: ReadonlyArray<InvoiceIssue>
}

interface Props {
  readonly draft: Draft
  readonly onChange: (draft: Draft) => void
  readonly onReplace: (draft: Draft, message: string) => void
}

const isSyntax = (v: unknown): v is Syntax => v === "ubl" || v === "cii"

export function CreateTab({ draft, onChange, onReplace }: Props) {
  const { t, locale } = useText()
  const c = t.create
  const [syntax, setSyntax] = useStored<Syntax>("syntax", () => "ubl", isSyntax)
  const [preview, setPreview] = useState<Preview>({ lines: [], totals: null })
  const [outcome, setOutcome] = useState<Outcome>()
  const [saving, setSaving] = useState(false)
  const [removed, setRemoved] = useState<RemovedDetails>()
  const notice = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const latest = useRef(draft)
  latest.current = draft

  useEffect(() => {
    let current = true
    void window.api.preview(draft).then((p) => current && setPreview(p))
    return () => void (current = false)
  }, [draft])

  // The button that removed the payee is gone. The notice takes the focus, not its button, which a held key would press.
  useEffect(() => removed && notice.current?.focus(), [removed])

  const form = useMemo(
    () => ({
      draft,
      errors: new Map((outcome?.issues ?? []).filter((i) => i.severity === "error").map((i) => [formatPath(i.path), issueText(i, locale)])),
      set: (path: Path, value: unknown) => {
        const next = change(draft, path, value)
        onChange(next.draft)
        if (next.removed) setRemoved(next.removed)
        // The message was about the old value. Removing a line moves the others, so then all go.
        const changed = formatPath(path)
        setOutcome((o) => o && !o.saved ? { ...o, issues: o.issues.filter((i) => formatPath(i.path) !== changed) } : undefined)
      },
    }),
    [draft, onChange, outcome, locale],
  )

  const setLines = (lines: ReadonlyArray<unknown>) => {
    onChange({ ...draft, lines })
    setOutcome(undefined)
  }
  const save = async () => {
    setSaving(true)
    const result = await window.api.save(withGroups(draft), syntax).finally(() => setSaving(false))
    if (result.status === "cancelled") return setOutcome(undefined)
    if (result.status === "saved") {
      toast.success(c.saved, { action: { label: c.show, onClick: () => void window.api.showInFolder(result.path) }, duration: 10_000 })
      setOutcome(result.issues.length && latest.current === draft ? { saved: true, issues: result.issues } : undefined)
    } else setOutcome({ saved: false, issues: result.status === "rejected" ? result.issues : [], ...(result.status === "failed" ? { message: result.message } : {}) })
    scroller.current?.scrollTo({ top: 0 })
  }

  const lines = Array.isArray(draft.lines) ? draft.lines : []
  const currency = typeof draft.currency === "string" && /^[A-Z]{3}$/.test(draft.currency) ? draft.currency : "EUR"
  const money = (amount: string) => new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount as `${number}`)
  const { totals } = preview
  const incomplete = totals && preview.lines.includes(null)
  const others = extras(draft)
  const corrects = ["381", "384"].includes(String(draft.typeCode)) || draft.precedingInvoices !== undefined
  const needsDeliveryAddress = lines.some((l) => getAt(l, ["vat", "category"]) === "K") || getAt(draft, ["delivery", "address"]) !== undefined || getAt(draft, ["delivery", "name"]) !== undefined
  const method = getAt(draft, ["payment", "method"])

  return (
    <FormContext value={form}>
      <div className="flex h-full flex-col">
        <div className="flex min-h-11 shrink-0 items-center gap-2 border-b py-1.5 pr-3 pl-2">
          <Button variant="ghost" size="sm" disabled={saving} onClick={() => onReplace(newDraft(today(), draft), dropsDetails(draft) ? c.freshWithoutAccount : c.freshDone)}>
            <FilePlusIcon /> {c.fresh}
          </Button>
          <span className="ml-auto text-muted-foreground">{c.due}</span>
          <span className="mr-2 font-medium tabular-nums">{totals ? money(totals.due) : "–"}</span>
          <NativeSelect size="sm" aria-label={c.format} value={syntax} onChange={(e) => setSyntax(e.target.value as Syntax)}>
            <NativeSelectOption value="ubl">XRechnung UBL</NativeSelectOption>
            <NativeSelectOption value="cii">XRechnung CII</NativeSelectOption>
          </NativeSelect>
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving && <Spinner />}
            {saving ? c.saving : c.save}
          </Button>
        </div>
        <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto px-8">
          <div className="mx-auto flex max-w-4xl flex-col gap-6 py-8">
            {outcome && (outcome.message || outcome.issues.length > 0) && <OutcomeAlert outcome={outcome} />}

            <fieldset disabled={saving} className="flex min-w-0 flex-col gap-10">
              <PartyFields side="seller" />

              <div className="grid grid-cols-2 gap-x-10 gap-y-8">
                <PartyFields side="buyer" />
                <div className="grid grid-cols-2 content-start gap-3">
                  <SelectField path={["typeCode"]} label={c.type} options={c.types} className="col-span-2" />
                  <TextField path={["number"]} label={c.number} className="col-span-2" />
                  {corrects && (
                    <>
                      <TextField path={["precedingInvoices", 0, "number"]} label={c.preceding} />
                      <TextField path={["precedingInvoices", 0, "issueDate"]} label={c.precedingDate} type="date" />
                    </>
                  )}
                  <TextField path={["issueDate"]} label={c.issueDate} type="date" />
                  <TextField path={["dueDate"]} label={c.dueDate} type="date" />
                  <TextField path={["buyerReference"]} label={c.buyerReference} hint={c.buyerReferenceHint} />
                  <TextField path={["orderReference"]} label={c.orderReference} />
                  <TextField path={["delivery", "date"]} label={c.deliveryDate} type="date" />
                  {needsDeliveryAddress && (
                    <>
                      <TextField path={["delivery", "name"]} label={c.deliveryName} />
                      <AddressFields path={["delivery", "address"]} />
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-col">
                <div className="grid grid-cols-[1fr_5.5rem_8rem_7rem_7rem_2rem] gap-3 border-b pb-2 text-sm font-medium" aria-hidden>
                  <span>{c.item}</span>
                  <span className="text-right">{c.quantity}</span>
                  <span>{c.unit}</span>
                  <span className="text-right">{c.unitPrice}</span>
                  <span className="text-right">{c.amount}</span>
                </div>
                {lines.map((line, i) => {
                  const category = getAt(line, ["vat", "category"])
                  const net = preview.lines[i]
                  return (
                    <div key={i} className="grid grid-cols-[1fr_5.5rem_8rem_7rem_7rem_2rem] items-start gap-x-3 gap-y-2 border-b py-3">
                      <TextField path={["lines", i, "name"]} label={c.item} hideLabel />
                      <DecimalField path={["lines", i, "quantity"]} label={c.quantity} hideLabel />
                      <SelectField path={["lines", i, "unit"]} label={c.unit} options={c.units} hideLabel />
                      <DecimalField path={["lines", i, "unitPrice"]} label={c.unitPrice} hideLabel />
                      <output className="py-1.5 text-right tabular-nums">{net ? money(net) : ""}</output>
                      <Button variant="ghost" size="icon" aria-label={`${c.removeLine} ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))}>
                        <Trash2Icon />
                      </Button>
                      <TextField path={["lines", i, "description"]} label={c.description} />
                      <SelectField
                        path={["lines", i, "vat", "category"]}
                        label={c.vat}
                        options={c.categories}
                        className="col-span-2"
                        // Rate and reason belong to the category; the invoice must not keep the old ones.
                        onSelect={(next) => form.set(["lines", i, "vat"], next === "S" ? { category: next, rate: "19" } : { category: next })}
                      />
                      {hasRate(category) ? (
                        <DecimalField path={["lines", i, "vat", "rate"]} label={c.rate} />
                      ) : (
                        category !== "Z" && <TextField path={["lines", i, "vat", "exemptionReason"]} label={c.exemptionReason} className="col-span-4 col-start-1" />
                      )}
                    </div>
                  )
                })}
                <Button variant="ghost" className="mt-2 self-start" onClick={() => setLines([...lines, newLine()])}>
                  <PlusIcon /> {c.addLine}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-x-10">
                <div className="flex flex-col gap-3">
                  <AreaField path={["paymentTerms"]} label={c.paymentTerms} />
                  <AreaField path={["notes", 0]} label={c.note} />
                </div>
                <dl className="grid grid-cols-[1fr_auto] content-start items-center gap-y-2 tabular-nums">
                  <Amount name={c.net} value={totals && money(totals.net)} />
                  {totals?.vatBreakdown.map((v) => (
                    <Amount key={`${v.category}${v.rate}${v.exemptionReason}`} name={c.vatOf(showDecimal(v.rate, locale), v.category)} value={money(v.tax)} />
                  ))}
                  <Amount name={c.gross} value={totals && money(totals.gross)} />
                  {totals?.vatBreakdown.filter((v) => v.category === "B").map((v) => (
                    <Amount key={v.rate} name={c.splitPayment(showDecimal(v.rate, locale))} value={money(v.tax)} />
                  ))}
                  <dt>{c.prepaid}</dt>
                  <dd className="w-32">
                    <DecimalField path={["prepaidAmount"]} label={c.prepaid} hideLabel />
                  </dd>
                  <div className="col-span-2 mt-1 grid grid-cols-subgrid border-t pt-3 text-base font-semibold">
                    <Amount name={c.due} value={totals && money(totals.due)} />
                  </div>
                  {incomplete && <dd className="col-span-2 text-muted-foreground">{c.partial}</dd>}
                </dl>
              </div>

              <section className="flex flex-col gap-3">
                <h2 className="font-semibold">{c.payment}</h2>
                <div className="grid grid-cols-[1fr_1.6fr_1fr_1fr] gap-3">
                  <SelectField path={["payment", "method"]} label={c.method} options={c.methods} onSelect={(next) => form.set(["payment"], { method: next })} />
                  {method === "transfer" && (
                    <>
                      <TextField path={["payment", "iban"]} label={c.iban} />
                      <TextField path={["payment", "bic"]} label={c.bic} />
                      <TextField path={["payment", "accountName"]} label={c.accountName} />
                    </>
                  )}
                  {method === "sepa-direct-debit" && (
                    <>
                      <TextField path={["payment", "mandateId"]} label={c.mandateId} />
                      <TextField path={["payment", "creditorId"]} label={c.creditorId} />
                      <TextField path={["payment", "debtorIban"]} label={c.debtorIban} />
                    </>
                  )}
                  {method === "other" && <TextField path={["payment", "code"]} label={c.paymentCode} className="col-span-3" />}
                </div>
                {/* Always there, because screen readers only announce changes inside a region they know. */}
                <div role="status">
                  {removed && canPutBack(draft, removed) && (
                    <div ref={notice} tabIndex={-1} className="flex items-center gap-3 rounded-md border bg-card px-4 py-3 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{c.accountRemoved}</p>
                        <p className="text-muted-foreground">{c.accountRemovedHint}</p>
                        <p className="mt-1 text-xs [overflow-wrap:anywhere] select-text">{accountNumbers(removed).join(", ")}</p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          onChange(putBack(draft, removed))
                          setRemoved(undefined)
                          document.getElementById("payment.method")?.focus()
                        }}
                      >
                        {c.putBack}
                      </Button>
                    </div>
                  )}
                </div>
              </section>

              {others.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h2 className="font-semibold">{c.extras}</h2>
                  <p className="text-muted-foreground">{c.extrasHint}</p>
                  <ul className="divide-y border-y">
                    {others.map(({ path, value }) => (
                      <li key={formatPath(path)} className="flex items-center gap-3 py-2">
                        <code className="min-w-0 flex-1 text-xs [overflow-wrap:anywhere] select-text">
                          {formatPath(path)}: {JSON.stringify(value)}
                        </code>
                        <Button variant="ghost" size="sm" onClick={() => form.set(path, undefined)}>
                          {c.remove}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </fieldset>
          </div>
        </div>

      </div>
    </FormContext>
  )
}

function Amount({ name, value }: { name: string; value: string | null | undefined }) {
  return (
    <>
      <dt>{name}</dt>
      <dd className="text-right">{value ?? "–"}</dd>
    </>
  )
}

function OutcomeAlert({ outcome: { saved, message, issues } }: { outcome: Outcome }) {
  const { t, locale } = useText()
  const c = t.create
  return (
    <Alert variant={saved ? "default" : "destructive"}>
      <AlertTitle>{saved ? c.savedWithNotes : message ? c.failed : c.problems(issues.filter((i) => i.severity === "error").length)}</AlertTitle>
      <AlertDescription>
        {message}
        <ul className="mt-1 flex max-h-44 flex-col gap-1 overflow-y-auto">
          {issues.map((issue, i) => {
            const id = formatPath(issue.path)
            return (
              <li key={i}>
                <button
                  type="button"
                  className="text-left underline-offset-4 hover:underline"
                  onClick={() => document.getElementById(id)?.focus()}
                >
                  {id && <span className="font-medium">{labelOf(issue.path, c)}: </span>}
                  {issueText(issue, locale)}
                  {issue.ruleId && ` (${issue.ruleId})`}
                </button>
              </li>
            )
          })}
        </ul>
      </AlertDescription>
    </Alert>
  )
}

/** The label of the field in the form, or its path if it has none. */
const labelOf = (path: Path, c: ReturnType<typeof useText>["t"]["create"]): string => {
  const name = path.filter((p) => typeof p === "string").slice(path[0] === "lines" ? 1 : 0).join(".")
  const labels: Record<string, string> = {
    category: c.vat,
    code: c.paymentCode,
    date: c.deliveryDate,
    exemptionReason: c.exemptionReason,
    line1: c.street,
    prepaidAmount: c.prepaid,
    scheme: c.electronicAddress,
    typeCode: c.type,
    value: c.electronicAddress,
  }
  const last = name === "seller.contact.name" ? "contact" : (name.split(".").at(-1) ?? "")
  const own = labels[last] ?? (c as unknown as Record<string, unknown>)[last]
  if (typeof own !== "string") return formatPath(path)
  if (path[0] === "lines" && typeof path[1] === "number") return `${c.item} ${path[1] + 1}, ${own}`
  return path[0] === "seller" || path[0] === "buyer" ? `${c[path[0]]}, ${own}` : own
}

function AddressFields({ path }: { path: Path }) {
  const { t, locale } = useText()
  const c = t.create
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: "region" })
    return countryCodes.map((code) => [code, names.of(code) ?? code] as const).sort((a, b) => a[1].localeCompare(b[1], locale))
  }, [locale])
  return (
    <>
      <TextField path={[...path, "line1"]} label={c.street} className="col-span-2" />
      <div className="col-span-2 grid grid-cols-[5.5rem_1fr_1fr] gap-3">
        <TextField path={[...path, "postalCode"]} label={c.postalCode} />
        <TextField path={[...path, "city"]} label={c.city} />
        <SelectField path={[...path, "country"]} label={c.country} options={countries} />
      </div>
    </>
  )
}

function PartyFields({ side }: { side: "seller" | "buyer" }) {
  const c = useText().t.create
  const seller = side === "seller"
  const address = (
    <div className="grid grid-cols-2 content-start gap-3">
      <TextField path={[side, "name"]} label={c.name} className="col-span-2" />
      <AddressFields path={[side, "address"]} />
      <SelectField path={[side, "electronicAddress", "scheme"]} label={c.electronicAddress} options={c.schemes} />
      <TextField path={[side, "electronicAddress", "value"]} label={c.electronicAddress} className="*:data-[slot=field-label]:invisible" />
      {!seller && <TextField path={["buyer", "vatId"]} label={c.vatId} />}
      {!seller && <TextField path={["buyer", "registrationId", "value"]} label={c.registrationId} />}
    </div>
  )
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">{c[side]}</h2>
      {seller ? (
        <div className="grid grid-cols-2 gap-x-10">
          {address}
          <div className="grid grid-cols-2 content-start gap-3">
            <TextField path={["seller", "vatId"]} label={c.vatId} />
            <TextField path={["seller", "taxNumber"]} label={c.taxNumber} />
            <TextField path={["seller", "registrationId", "value"]} label={c.registrationId} className="col-span-2" />
            <TextField path={["seller", "contact", "name"]} label={c.contact} className="col-span-2" />
            <TextField path={["seller", "contact", "phone"]} label={c.phone} type="tel" />
            <TextField path={["seller", "contact", "email"]} label={c.email} type="email" />
          </div>
        </div>
      ) : (
        address
      )}
    </section>
  )
}
