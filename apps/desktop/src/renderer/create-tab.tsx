// The form is laid out like the invoice it writes.
import { useEffect, useMemo, useRef, useState } from "react"
import { FilePlusIcon, FileTextIcon, PaletteIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { showDecimal } from "../shared/decimal"
import { change, extras, formatPath, getAt, hasRate, newDraft, newLine, withGroups, type Path } from "../shared/draft"
import { accountNumbers, canPutBack, dropsDetails, putBack, type RemovedDetails } from "../shared/recipient"
import type { Design, Draft, Format, InvoiceIssue, NoPdf, Preview, Syntax } from "../shared/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { type ChangeDesign, DesignView } from "./design-view"
import { DiscountFields } from "./discounts"
import { AreaField, DecimalField, FormContext, SelectField, TextField } from "./form"
import { countryCodes } from "./lib/countries"
import { today, useStored } from "./lib/hooks"
import { issueText, refusalText, useText } from "./lib/text"

interface Outcome {
  readonly saved: boolean
  /** Why it failed, if not because of the invoice. */
  readonly message?: string
  readonly issues: ReadonlyArray<InvoiceIssue>
  /** The invoice is fine, but there is no PDF of it. */
  readonly noPdf?: NoPdf
  /** What was changed in the user's PDF, or does not fit. */
  readonly notes?: ReadonlyArray<string>
}

interface Props {
  readonly draft: Draft
  readonly onChange: (draft: Draft) => void
  readonly onReplace: (draft: Draft, message: string) => void
  /** How drawn pages look; missing until it is read. */
  readonly design: Design | undefined
  readonly onDesign: ChangeDesign
}

/** What the user chooses first; for a PDF, also where its pages come from. */
type Kind = Syntax | "pdf"
type Pages = "de" | "en" | "own"
const isKind = (v: unknown): v is Kind => v === "ubl" || v === "cii" || v === "pdf"
const isPages = (v: unknown): v is Pages => v === "de" || v === "en" || v === "own"

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path

export function CreateTab({ draft, onChange, onReplace, design, onDesign }: Props) {
  const { t, locale } = useText()
  const c = t.create
  const [kind, setKind] = useStored<Kind>("syntax", () => "ubl", isKind)
  const [pages, setPages] = useStored<Pages>("pages", () => locale, isPages)
  /** The path of the user's PDF. It shows one invoice, so a new one starts without it. */
  const [ownPdf, setOwnPdf] = useState<string>()
  const [preview, setPreview] = useState<Preview>({ lines: [], totals: null })
  const [outcome, setOutcome] = useState<Outcome>()
  const [saving, setSaving] = useState(false)
  /** The settings of the pages are open, in place of the form. */
  const [designing, setDesigning] = useState(false)
  /** Why saving failed; an object, so that the same one gets the focus again. */
  const [wrongSetting, setWrongSetting] = useState<{ readonly name: string }>()
  /** A colour is being typed that is none yet, so the settings still have the one before. */
  const isColorWrong = useRef(false)
  /** Set to show the messages above the form; an object, so that each one counts. */
  const [toTop, setToTop] = useState<object>()
  const [removed, setRemoved] = useState<RemovedDetails>()
  const notice = useRef<HTMLDivElement>(null)
  const pagesSelect = useRef<HTMLSelectElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const latest = useRef(draft)
  latest.current = draft

  useEffect(() => {
    let current = true
    void window.api.preview(draft).then((p) => current && setPreview(p))
    return () => void (current = false)
  }, [draft])

  useEffect(() => void (wrongSetting && document.getElementById(`design-${wrongSetting.name}`)?.focus()), [wrongSetting])

  // Only now, because the form cannot scroll while the settings are in its place.
  useEffect(() => void (toTop && scroller.current?.scrollTo({ top: 0 })), [toTop])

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
  const setDiscounts = (discounts: ReadonlyArray<unknown>) => {
    onChange(change(draft, ["paymentDiscounts"], discounts).draft)
    setOutcome(undefined)
  }
  const pickPdf = async () => {
    const path = await window.api.pickPages()
    if (path) {
      setOwnPdf(path)
      setOutcome(undefined)
    }
    return path
  }
  const refuseSetting = (name: string) => {
    setOutcome(undefined)
    setDesigning(true) // which says what is wrong at the setting
    setWrongSetting({ name })
    // Not above the settings.
    toast.error(t.design.unsaved, { position: "bottom-right" })
  }
  const save = async (from: Pages = pages) => {
    if (isColorWrong.current) return refuseSetting("accentColor")
    let format: Format
    if (kind !== "pdf") format = { syntax: kind }
    else if (from !== "own") format = { language: from, design: design ?? (await window.api.design()) }
    else {
      const path = ownPdf ?? (await pickPdf())
      if (!path) return
      format = { pages: path }
    }
    setSaving(true)
    const result = await window.api.save(withGroups(draft), format, locale).finally(() => setSaving(false))
    if (result.status === "cancelled") return setOutcome(undefined)
    if (result.status === "design") return refuseSetting(result.setting)
    if (result.status === "saved") {
      toast.success(c.saved, { action: { label: c.show, onClick: () => void window.api.showInFolder(result.path) }, duration: 10_000 })
      const notes = [...result.changes, ...result.warnings]
      if (result.issues.length || notes.length) setDesigning(false)
      setOutcome((result.issues.length || notes.length) && latest.current === draft ? { saved: true, issues: result.issues, notes } : undefined)
      return setToTop({})
    }
    setDesigning(false) // The messages belong to the form.
    if (result.status === "refused" || result.status === "unsuitable") setOutcome({ saved: false, issues: [], noPdf: result })
    else setOutcome({ saved: false, issues: result.status === "rejected" ? result.issues : [], ...(result.status === "failed" ? { message: result.message } : {}) })
    setToTop({})
  }
  const isDrawn = kind === "pdf" && pages !== "own"
  const showDesign = isDrawn && designing && design !== undefined

  const drawInstead = () => {
    setPages(locale)
    setOutcome(undefined)
    // The button that was pressed is gone.
    pagesSelect.current?.focus()
    void save(locale)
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
          <NativeSelect size="sm" aria-label={c.format} value={kind} disabled={saving} onChange={(e) => {
              setKind(e.target.value as Kind)
              setOutcome(undefined)
            }}
          >
            <NativeSelectOption value="ubl">XRechnung UBL</NativeSelectOption>
            <NativeSelectOption value="cii">XRechnung CII</NativeSelectOption>
            <NativeSelectOption value="pdf">{c.zugferd}</NativeSelectOption>
          </NativeSelect>
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving && <Spinner />}
            {saving ? c.saving : c.save}
          </Button>
        </div>
        {kind === "pdf" && (
          <div className="flex min-h-11 shrink-0 items-center gap-3 border-b py-1.5 pr-3 pl-4">
            <label htmlFor="pages" className="text-muted-foreground">
              {c.pages}
            </label>
            <NativeSelect
              id="pages"
              ref={pagesSelect}
              size="sm"
              className="shrink-0"
              aria-describedby="pages-hint"
              value={pages}
              // Not disabled: it holds the focus after "drawn pages instead".
              onChange={(e) => {
                if (saving) return
                setPages(e.target.value as Pages)
                setOutcome(undefined)
              }}
            >
              {(["de", "en", "own"] as const).map((from) => (
                <NativeSelectOption key={from} value={from}>
                  {c.pagesFrom[from]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {pages === "own" && (
              <>
                {ownPdf && (
                  <span className="flex min-w-0 max-w-60 items-center gap-1.5" title={ownPdf}>
                    <FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{fileName(ownPdf)}</span>
                  </span>
                )}
                <Button variant="outline" size="sm" disabled={saving} onClick={() => void pickPdf()}>
                  {ownPdf ? c.otherPdf : c.choosePdf}
                </Button>
              </>
            )}
            <p id="pages-hint" className="min-w-0 flex-1 text-xs text-muted-foreground">
              {pages === "own" ? c.ownHint : showDesign ? "" : c.drawnHint}
            </p>
            {isDrawn && design && (
              <Button variant="outline" size="sm" onClick={() => setDesigning(!designing)}>
                <PaletteIcon /> {designing ? t.design.close : t.design.open}
              </Button>
            )}
          </div>
        )}
        {showDesign && <DesignView draft={draft} language={pages} design={design} onChange={onDesign} isColorWrong={isColorWrong} />}
        {/* Only hidden, so that it stays where it was. */}
        <div ref={scroller} hidden={showDesign} className="relative min-h-0 flex-1 overflow-y-auto px-8">
          <div className="mx-auto flex max-w-4xl flex-col gap-6 py-8">
            {outcome && (outcome.message || outcome.issues.length > 0) && <OutcomeAlert outcome={outcome} />}
            {outcome?.noPdf && <NoPdfAlert reason={outcome.noPdf} onDraw={drawInstead} />}
            {outcome?.notes && outcome.notes.length > 0 && (
              <Alert>
                <AlertTitle>{t.ownPdf.changed}</AlertTitle>
                <AlertDescription>
                  <Notes items={outcome.notes} />
                </AlertDescription>
              </Alert>
            )}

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
                  <DiscountFields draft={draft} due={totals?.due} money={money} onChange={setDiscounts} />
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

function Notes({ items }: { items: ReadonlyArray<string> }) {
  return (
    <ul className="mt-1 flex max-h-44 list-disc flex-col gap-1 overflow-y-auto pl-4 [overflow-wrap:anywhere] select-text">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  )
}

/** Why there is no PDF, in plain words. The user's own one can be replaced by drawn pages. */
function NoPdfAlert({ reason, onDraw }: { reason: NoPdf; onDraw: () => void }) {
  const { t, locale } = useText()
  const o = t.ownPdf
  if (reason.status === "refused")
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.pdf.failed}</AlertTitle>
        <AlertDescription>
          {refusalText(reason.refusal, locale)} {o.useOwn}
        </AlertDescription>
      </Alert>
    )
  const { problems, message } = reason
  // One reason can have many messages, such as one for each font.
  const reasons = problems.filter((p, i) => problems.findIndex(({ code }) => code === p.code) === i)
  return (
    <Alert>
      <AlertTitle className="text-destructive">{o.unsuitable}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3 text-foreground">
        {reasons.length ? (
          <>
            <p className="mb-0!">{o.about}</p>
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {reasons.map(({ code, page }) => (
                <li key={code}>
                  {page !== undefined && o.page(page)} {o.problems[code]}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mb-0!">{o.reasons[reason.reason]}</p>
        )}
        <details className="w-full text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded-md outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">{o.details}</summary>
          <Notes items={problems.length ? problems.map((p) => `${p.page === undefined ? "" : `${o.page(p.page)} `}${p.message}`) : [message]} />
        </details>
        <Button size="sm" variant="outline" onClick={onDraw}>
          {o.draw}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** The label of the field in the form, or its path if it has none. */
const labelOf = (path: Path, c: ReturnType<typeof useText>["t"]["create"]): string => {
  const name = path.filter((p) => typeof p === "string").slice(path[0] === "lines" ? 1 : 0).join(".")
  if (path[0] === "paymentDiscounts" && typeof path[1] === "number") {
    const fields: Record<string, string> = { percent: c.discountPercent, days: c.discountDays, until: c.discountUntil, ...c.discountRare }
    return `${c.discount} ${path[1] + 1}, ${fields[String(path[2])] ?? formatPath(path)}`
  }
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
