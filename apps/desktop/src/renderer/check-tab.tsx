import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, DownloadIcon, FileInputIcon, FileOutputIcon, InfoIcon, PlusIcon, PrinterIcon, RefreshCwIcon, TriangleAlertIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { csvName, resultsCsv } from "@beleglint/docs/src/components/batch/results-csv.ts"
import { accountingProfileOf, accountingText } from "@beleglint/docs/src/lib/accounting-profiles.ts"
import { noGuarantee } from "@beleglint/docs/src/lib/no-guarantee.ts"
import { notInForceText } from "@beleglint/docs/src/lib/rules-in-force.ts"
import type { Checked, CheckedPdf, CheckResult, PreparedPdf, Report, RuleSet } from "../shared/types"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { InvoicePanel } from "./invoice-panel"
import { fromCommonFolder } from "./lib/paths"
import { ruleTitle, useText } from "./lib/text"
import { PdfPanel } from "./pdf-panel"

interface Options {
  readonly ruleSet: string
  readonly date: string
}
interface Item {
  readonly path: string
  readonly options: Options
  /** Missing while it is being checked. */
  readonly result?: Checked
}
type View = "result" | "invoice"
type Verdict = "valid" | "invalid" | "incomplete" | "failed"

const NO_OPTIONS: Options = { ruleSet: "", date: "" }
const ORDER = { error: 0, warning: 1, information: 2 } as const

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path
const verdictOf = (result: CheckResult): Verdict => (!result.ok ? "failed" : !result.report.complete ? "incomplete" : result.report.valid ? "valid" : "invalid")

const verdictStyle: Record<Verdict, { icon: typeof CircleCheckIcon; color: string }> = {
  valid: { icon: CircleCheckIcon, color: "text-emerald-600 dark:text-emerald-400" },
  invalid: { icon: CircleXIcon, color: "text-destructive" },
  incomplete: { icon: CircleAlertIcon, color: "text-amber-600 dark:text-amber-400" },
  failed: { icon: CircleAlertIcon, color: "text-destructive" },
}

function StatusIcon({ result, className = "size-4" }: { result: CheckResult | undefined; className?: string }) {
  if (!result) return <Spinner className={className} />
  const { icon: Icon, color } = verdictStyle[verdictOf(result)]
  return <Icon className={`${className} shrink-0 ${color}`} aria-hidden />
}

export function CheckTab({ dropped }: { dropped: ReadonlyArray<string> }) {
  const { t, locale } = useText()
  const [items, setItems] = useState<ReadonlyArray<Item>>([])
  const [selected, setSelected] = useState<string>()
  /** Stays the same from file to file. */
  const [view, setView] = useState<View>("result")
  const [ruleSets, setRuleSets] = useState<ReadonlyArray<RuleSet>>([])
  /** The latest request for each file; answers to earlier ones are out of date. */
  const requests = useRef(new Map<string, Options>())

  useEffect(() => void window.api.ruleSets().then(setRuleSets, () => {}), [])

  // One file after the other: a folder can hold thousands, and the engine takes one at a time anyway.
  const run = useCallback(async (paths: ReadonlyArray<string>, options: Options) => {
    for (const path of paths) requests.current.set(path, options)
    for (const path of paths) {
      if (requests.current.get(path) !== options) continue
      const result = await window.api.check(path, { ...(options.ruleSet ? { ruleSet: options.ruleSet } : {}), ...(options.date ? { date: options.date } : {}) })
      if (requests.current.get(path) === options) setItems((all) => all.map((item) => (item.path === path ? { ...item, result } : item)))
    }
  }, [])

  const checkAll = useCallback(
    (paths: ReadonlyArray<string>, given: Options) => {
      const options = { ...given } // a new object, which marks this request
      setItems((all) => [...all.filter((i) => !paths.includes(i.path)), ...paths.map((path) => ({ path, options }))].sort((a, b) => a.path.localeCompare(b.path)))
      void run(paths, options)
    },
    [run],
  )
  const start = useCallback(
    (paths: ReadonlyArray<string>, options: Options) => {
      setSelected(paths[0])
      checkAll(paths, options)
    },
    [checkAll],
  )
  /** The file has another content than when it was checked, so its verdict must go. Not if it is gone already. */
  const checkChanged = ({ path, options }: Item) => {
    if (requests.current.get(path) !== options) return
    toast(t.check.changed(fileName(path)))
    checkAll([path], options)
  }

  const add = useCallback(
    async (paths: ReadonlyArray<string>) => {
      if (!paths.length) return
      const files = await window.api.expand(paths).catch(() => [])
      if (files.length) start(files, NO_OPTIONS)
      else toast(t.check.nothing)
    },
    [start, t],
  )
  const addRef = useRef(add)
  addRef.current = add
  useEffect(() => void addRef.current(dropped), [dropped])

  const pick = async () => add(await window.api.pickFiles())
  const remove = (paths: ReadonlyArray<string>) => {
    for (const path of paths) requests.current.delete(path)
    setItems((all) => all.filter((i) => !paths.includes(i.path)))
  }

  const saveCsv = async () => {
    const all = items.map((i) => i.path)
    const names = fromCommonFolder(all)
    const files = items.map(({ result }, i) => ({ path: names[i]!, result: result && (result.ok ? { report: result.report } : { failure: t.error(result.error) }) }))
    const csv = resultsCsv(files, locale, (id) => ruleTitle(id, locale))
    const saved = await window.api.saveFile(csvName(locale), csv, locale, all).catch((e: Error) => ({ status: "failed" as const, message: e.message }))
    if (saved.status === "saved") toast.success(t.check.saved)
    if (saved.status === "failed") toast.error(t.check.unsaved, { description: saved.message })
  }

  if (!items.length)
    return (
      <div className="flex h-full flex-col items-center gap-6 p-8">
        <Empty className="my-auto max-h-80 w-full max-w-2xl border border-input bg-card">
          <EmptyHeader>
            <EmptyMedia>
              <FileInputIcon className="size-5 text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle className="text-base">{t.check.drop}</EmptyTitle>
            <EmptyDescription>{t.check.about}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => void pick()}>{t.check.choose}</Button>
          </EmptyContent>
        </Empty>
        <p className="max-w-xl text-center text-xs text-muted-foreground">{t.check.zugferd}</p>
      </div>
    )

  const current = items.find((i) => i.path === selected) ?? items[0]!
  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r">
        <div className="flex min-h-11 items-center justify-between gap-2 border-b pr-2 pl-4">
          <span className="mr-auto text-muted-foreground">{t.check.files(items.length)}</span>
          <Button variant="ghost" size="sm" title={t.check.csv} aria-label={t.check.csv} disabled={items.some((i) => !i.result)} onClick={() => void saveCsv()}>
            <DownloadIcon /> CSV
          </Button>
          <Button variant="ghost" size="sm" onClick={() => remove(items.map((i) => i.path))}>
            {t.check.clear}
          </Button>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto p-2">
          {items.map((item) => (
            <li key={item.path} className="group relative [content-visibility:auto]">
              <button
                type="button"
                title={item.path}
                aria-current={item === current || undefined}
                onClick={() => setSelected(item.path)}
                className="flex h-8 w-full items-center gap-2 rounded-md pr-8 pl-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 aria-[current]:bg-accent"
              >
                <StatusIcon result={item.result} />
                <span className="truncate">{fileName(item.path)}</span>
                <span className="sr-only">{item.result ? (item.result.ok ? t.check.verdicts[verdictOf(item.result) as "valid"] : t.check.failed) : t.check.busy}</span>
              </button>
              <Button variant="ghost" size="icon-xs" aria-label={t.check.remove} onClick={() => remove([item.path])} className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      </aside>
      <section key={current.path} className="flex min-w-0 flex-1 flex-col">
        <Detail item={current} view={view} onView={setView} ruleSets={ruleSets} onCheck={(options) => start([current.path], options)} onChanged={() => checkChanged(current)} onAdd={() => void pick()} />
      </section>
    </div>
  )
}

function Detail({ item, view, onView, ruleSets, onCheck, onChanged, onAdd }: { item: Item; view: View; onView: (view: View) => void; ruleSets: ReadonlyArray<RuleSet>; onCheck: (options: Options) => void; onChanged: () => void; onAdd: () => void }) {
  const { t, locale } = useText()
  const { path, options, result } = item
  const c = t.check
  const profile = result?.ok ? accountingProfileOf(result.report) : undefined
  const notInForce = result?.ok ? notInForceText(result.report, locale) : undefined
  // Belongs to one check and one language. After another one, or for another file, a late answer is out of date.
  const [pdf, setPdf] = useState<{ readonly of: CheckResult; readonly language: string; readonly prepared?: PreparedPdf }>()
  const shown = pdf?.of === result && pdf?.language === locale ? pdf : undefined
  const [isInvoiceShown, setInvoiceShown] = useState(false)
  const pdfButton = useRef<HTMLButtonElement>(null)
  // A PDF looks fine whatever is wrong. One with an invoice inside already has the pages of the seller.
  const canBePdf = result?.ok && verdictOf(result) === "valid" && result.report.document.source === "xml"
  const createPdf = async () => {
    if (!result || shown) return
    const started = { of: result, language: locale }
    setPdf(started)
    const prepared = await window.api.preparePdf(path, locale, result.fingerprint).catch((e: Error): CheckedPdf => ({ status: "failed", message: e.message }))
    if (prepared.status === "changed") return onChanged()
    setPdf((now) => (now === started ? { ...started, prepared } : now))
  }

  let title = c.busy
  let summary = ""
  if (result && !result.ok) [title, summary] = [c.failed, `${t.error(result.error)}${result.error.kind === "NoMatchingRuleSet" ? ` ${t.chooseRuleSet}` : ""}`]
  if (result?.ok) {
    const { counts, complete } = result.report
    title = c.verdicts[verdictOf(result) as "valid"]
    summary = [counts.error && c.errors(counts.error), counts.warning && c.warnings(counts.warning), counts.information && c.notes(counts.information)].filter(Boolean).join(", ") || c.noFindings
    if (!complete) summary += `. ${c.incomplete}`
  }

  return (
    <>
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b py-1.5 pr-3 pl-6">
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={path}>
          {fileName(path)}
        </span>
        <div role="group" aria-label={c.views} className="flex gap-0.5">
          {(["result", "invoice"] as const).map((v) => (
            <Button key={v} variant="ghost" size="sm" aria-pressed={v === view} className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground" onClick={() => onView(v)}>
              {v === "result" && <StatusIcon result={result} />} {c[v]}
            </Button>
          ))}
        </div>
        {view === "result" && canBePdf && (
          <Button ref={pdfButton} variant="ghost" size="sm" aria-disabled={!!shown} className="aria-disabled:opacity-50" onClick={() => void createPdf()}>
            {shown && !shown.prepared ? <Spinner /> : <FileOutputIcon />} {shown && !shown.prepared ? t.pdf.working : t.pdf.start}
          </Button>
        )}
        {view === "result" ? (
          <Button variant="ghost" size="sm" title={c.again} disabled={!result} onClick={() => onCheck(options)}>
            {/* German labels do not all fit into the smallest window. */}
            <RefreshCwIcon /> <span className="max-[1040px]:sr-only">{c.again}</span>
          </Button>
        ) : (
          <Button variant="ghost" size="sm" disabled={!isInvoiceShown} onClick={() => window.print()}>
            <PrinterIcon /> {c.print}
          </Button>
        )}
        <Button size="sm" onClick={onAdd}>
          <PlusIcon /> {c.add}
        </Button>
      </div>
      {view === "invoice" && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <InvoicePanel path={path} name={fileName(path)} checked={result} onShown={setInvoiceShown} onChanged={onChanged} />
        </div>
      )}
      {/* Kept while the invoice is shown, with the PDF that may be in it. */}
      <div hidden={view !== "result"} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
          <div className="flex flex-col gap-6" aria-live="polite">
            <div className="flex items-start gap-3">
              <StatusIcon result={result} className="mt-1 size-5" />
              <div className="min-w-0 flex-1">
                <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
                <p className="text-muted-foreground">{summary}</p>
              </div>
            </div>
            {profile && (
              <p className="flex gap-3 rounded-md bg-muted px-3 py-2.5 select-text">
                <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>
                  {accountingText[locale].one(profile)}{" "}
                  <a href={`https://beleglint.com${accountingText[locale].path}`} target="_blank" rel="noreferrer" className="whitespace-nowrap text-primary underline-offset-4 hover:underline">
                    {accountingText[locale].link}
                  </a>
                </span>
              </p>
            )}
            {notInForce && <p className="text-muted-foreground select-text">{notInForce}</p>}
          </div>
          {/* Always there, because screen readers only announce changes inside a region they know. */}
          <p role="status" className="sr-only">
            {shown && !shown.prepared && t.pdf.working}
          </p>
          {shown?.prepared && (
            <PdfPanel
              path={path}
              prepared={shown.prepared}
              onClose={() => {
                setPdf(undefined)
                pdfButton.current?.focus()
              }}
            />
          )}
          {result?.ok && <Findings report={result.report} />}
          {result && (
            <details className="group" open={!result.ok || undefined}>
              <summary className="w-fit cursor-pointer rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">{c.how}</summary>
              <div className="mt-4 flex flex-col gap-6">
                {result.ok && <Facts report={result.report} path={path} />}
                <RuleChoice ruleSets={ruleSets} options={options} onChange={onCheck} />
              </div>
            </details>
          )}
          {result?.ok && <p className="text-xs text-muted-foreground">{noGuarantee[locale]}</p>}
        </div>
      </div>
    </>
  )
}

const severityStyle = {
  error: { icon: CircleXIcon, color: "text-destructive" },
  warning: { icon: TriangleAlertIcon, color: "text-amber-600 dark:text-amber-400" },
  information: { icon: InfoIcon, color: "text-muted-foreground" },
} as const

/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
const withoutId = (message: string) => message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

/** More than anyone reads, and few enough to show at once. */
const MAX_SHOWN = 1000

export function Findings({ report }: { report: Report }) {
  const { t, locale } = useText()
  const findings = useMemo(() => report.findings.toSorted((a, b) => ORDER[a.severity] - ORDER[b.severity]).slice(0, MAX_SHOWN), [report])
  const { error, warning, information } = report.counts
  const more = error + warning + information - findings.length
  const problems = report.problems.slice(0, MAX_SHOWN)
  const moreProblems = report.problems.length + (report.omittedProblems ?? 0) - problems.length
  const schematron = new Set(report.steps.filter((s) => s.kind === "schematron").map((s) => s.name))
  return (
    <>
      {problems.length > 0 && (
        <ul className="flex flex-col gap-1 select-text">
          {problems.map((p, i) => (
            <li key={i}>
              {p.ruleId} {t.check.problem} {p.error}
            </li>
          ))}
        </ul>
      )}
      {moreProblems > 0 && <p className="text-muted-foreground">{t.check.moreProblems(moreProblems)}</p>}
      {findings.length > 0 && (
        <ol className="divide-y border-y select-text">
          {findings.map((f, i) => {
            const title = ruleTitle(f.ruleId, locale)
            const { icon: Icon, color } = severityStyle[f.severity]
            return (
              <li key={i} className="grid grid-cols-[1rem_7.5rem_1fr] gap-x-3 py-3">
                <Icon className={`mt-0.5 size-4 ${color}`} role="img" aria-label={t.check.severities[f.severity]} />
                {/* The rule reference has a page for every business rule, but none for schema errors. */}
                {schematron.has(f.step) ? (
                  <a href={`https://beleglint.com/${locale === "de" ? "de/" : ""}rules/${encodeURIComponent(f.ruleId)}`} target="_blank" rel="noreferrer" className="h-fit text-primary underline-offset-4 [overflow-wrap:anywhere] hover:underline">
                    {f.ruleId}
                  </a>
                ) : (
                  <span className="[overflow-wrap:anywhere]">{f.ruleId}</span>
                )}
                <div className="flex min-w-0 flex-col gap-0.5">
                  {title && <p className="font-medium first-letter:uppercase">{title}</p>}
                  <p className={title ? "text-muted-foreground" : ""}>{withoutId(f.message)}</p>
                  {f.location && <code className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.location}</code>}
                  {f.line !== undefined && <span className="text-muted-foreground">{t.check.line(f.line)}</span>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {more > 0 && <p className="text-muted-foreground">{t.check.more(more)}</p>}
    </>
  )
}

function Facts({ report: { ruleSet, document, steps }, path }: { report: Report; path: string }) {
  const { check: c } = useText().t
  const facts: ReadonlyArray<readonly [string, React.ReactNode]> = [
    [c.file, path],
    ...(ruleSet ? [[c.ruleSet, `${ruleSet.title} (${ruleSet.id}@${ruleSet.version})`] as const] : []),
    ...(document.attachment ? [[c.embeddedFile, document.attachment] as const] : []),
    ...(document.specificationId ? [[c.specification, document.specificationId] as const] : []),
    [
      c.steps,
      <ul key="steps">
        {steps.map((s) => (
          <li key={s.name}>
            {s.name}: {c.statuses[s.status]}
          </li>
        ))}
      </ul>,
    ],
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 select-text">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="[overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function RuleChoice({ ruleSets, options, onChange }: { ruleSets: ReadonlyArray<RuleSet>; options: Options; onChange: (options: Options) => void }) {
  const { check: c } = useText().t
  const families = useMemo(() => Object.entries(Object.groupBy(ruleSets, (r) => r.id)).sort(([a], [b]) => a.localeCompare(b)), [ruleSets])
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field>
        <FieldLabel htmlFor="rule-set">{c.checkWith}</FieldLabel>
        <NativeSelect id="rule-set" className="w-full" value={options.ruleSet} onChange={(e) => onChange({ ...options, ruleSet: e.target.value })}>
          <NativeSelectOption value="">{c.auto}</NativeSelectOption>
          {families.map(([id, versions = []]) => (
            <NativeSelectOptGroup key={id} label={versions[0]?.title ?? id}>
              <NativeSelectOption value={id}>
                {id}, {c.byDate}
              </NativeSelectOption>
              {versions.map((v) => (
                <NativeSelectOption key={v.version} value={`${id}@${v.version}`}>
                  {id}@{v.version}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          ))}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="rule-date">{c.date}</FieldLabel>
        <Input id="rule-date" type="date" max="9999-12-31" value={options.date} onChange={(e) => onChange({ ...options, date: e.target.value })} />
      </Field>
    </div>
  )
}
