import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, FileInputIcon, RefreshCwIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import type { CheckResult, Report, RuleSet } from "../shared/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { ruleTitle, useText } from "./lib/text"

interface Options {
  readonly ruleSet: string
  readonly date: string
}
interface Item {
  readonly path: string
  readonly options: Options
  /** Missing while it is being checked. */
  readonly result?: CheckResult
}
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
  const { t } = useText()
  const [items, setItems] = useState<ReadonlyArray<Item>>([])
  const [selected, setSelected] = useState<string>()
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

  const start = useCallback(
    (paths: ReadonlyArray<string>, given: Options) => {
      const options = { ...given } // a new object, which marks this request
      setItems((all) => [...all.filter((i) => !paths.includes(i.path)), ...paths.map((path) => ({ path, options }))].sort((a, b) => a.path.localeCompare(b.path)))
      setSelected(paths[0])
      void run(paths, options)
    },
    [run],
  )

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

  if (!items.length)
    return (
      <div className="flex h-full p-6">
        <Empty className="border-2">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileInputIcon />
            </EmptyMedia>
            <EmptyTitle>{t.check.drop}</EmptyTitle>
            <EmptyDescription>{t.check.about}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="lg" onClick={() => void pick()}>
              {t.check.choose}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )

  const current = items.find((i) => i.path === selected) ?? items[0]!
  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col border-r">
        <ul className="min-h-0 flex-1 overflow-y-auto p-2">
          {items.map((item) => (
            <li key={item.path} className="group relative [content-visibility:auto]">
              <button
                type="button"
                title={item.path}
                aria-current={item === current || undefined}
                onClick={() => setSelected(item.path)}
                className="flex w-full items-center gap-2 rounded-xl py-1.5 pr-8 pl-2.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 aria-[current]:bg-muted aria-[current]:font-medium"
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
        <div className="flex gap-2 border-t p-2">
          <Button variant="outline" size="sm" className="flex-1" onClick={() => void pick()}>
            {t.check.add}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => remove(items.map((i) => i.path))}>
            {t.check.clear}
          </Button>
        </div>
      </aside>
      <section key={current.path} className="min-w-0 flex-1 overflow-y-auto">
        <Detail item={current} ruleSets={ruleSets} onCheck={(options) => start([current.path], options)} />
      </section>
    </div>
  )
}

function Detail({ item, ruleSets, onCheck }: { item: Item; ruleSets: ReadonlyArray<RuleSet>; onCheck: (options: Options) => void }) {
  const { t } = useText()
  const { path, options, result } = item
  const c = t.check

  let title = c.busy
  let summary = ""
  if (result && !result.ok) [title, summary] = [c.failed, t.error(result.error)]
  if (result?.ok) {
    const { counts, complete } = result.report
    title = c.verdicts[verdictOf(result) as "valid"]
    summary = [counts.error && c.errors(counts.error), counts.warning && c.warnings(counts.warning), counts.information && c.notes(counts.information)].filter(Boolean).join(", ") || c.noFindings
    if (!complete) summary += `. ${c.incomplete}`
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <div className="flex items-start gap-3" aria-live="polite">
        <StatusIcon result={result} className="mt-1 size-6" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p>{summary}</p>
          <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere] select-text">{path}</p>
        </div>
        <Button variant="outline" disabled={!result} onClick={() => onCheck(options)}>
          <RefreshCwIcon /> {c.again}
        </Button>
      </div>
      {result?.ok && <Findings report={result.report} />}
      {result && (
        <details className="group border-t pt-4" open={!result.ok || undefined}>
          <summary className="w-fit cursor-pointer rounded-md font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30">{c.how}</summary>
          <div className="mt-4 flex flex-col gap-6">
            {result.ok && <Facts report={result.report} />}
            <RuleChoice ruleSets={ruleSets} options={options} onChange={onCheck} />
          </div>
        </details>
      )}
    </div>
  )
}

/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
const withoutId = (message: string) => message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

function Findings({ report }: { report: Report }) {
  const { t, locale } = useText()
  const findings = useMemo(() => report.findings.toSorted((a, b) => ORDER[a.severity] - ORDER[b.severity]), [report])
  const schematron = new Set(report.steps.filter((s) => s.kind === "schematron").map((s) => s.name))
  return (
    <>
      {report.problems.length > 0 && (
        <ul className="flex flex-col gap-1 select-text">
          {report.problems.map((p, i) => (
            <li key={i}>
              {p.ruleId} {t.check.problem} {p.error}
            </li>
          ))}
        </ul>
      )}
      {findings.length > 0 && (
        <ol className="divide-y border-t select-text">
          {findings.map((f, i) => {
            const title = ruleTitle(f.ruleId, locale)
            return (
              <li key={i} className="flex flex-col gap-1 py-4">
                <div className="flex items-baseline gap-2">
                  <Badge variant={f.severity === "error" ? "destructive" : "secondary"}>{t.check.severities[f.severity]}</Badge>
                  {/* The rule reference has a page for every business rule, but none for schema errors. */}
                  {schematron.has(f.step) ? (
                    <a href={`https://beleglint.vercel.app/${locale === "de" ? "de/" : ""}rules/${encodeURIComponent(f.ruleId)}`} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline dark:text-sidebar-primary">
                      {f.ruleId}
                    </a>
                  ) : (
                    <span>{f.ruleId}</span>
                  )}
                </div>
                {title && <p className="font-medium first-letter:uppercase">{title}</p>}
                <p className={title ? "text-muted-foreground" : ""}>{withoutId(f.message)}</p>
                {f.location && <code className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.location}</code>}
                {f.line !== undefined && <span className="text-muted-foreground">{t.check.line(f.line)}</span>}
              </li>
            )
          })}
        </ol>
      )}
    </>
  )
}

function Facts({ report: { ruleSet, document, steps } }: { report: Report }) {
  const { check: c } = useText().t
  const facts: ReadonlyArray<readonly [string, React.ReactNode]> = [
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
        <Input id="rule-date" type="date" value={options.date} onChange={(e) => onChange({ ...options, date: e.target.value })} />
      </Field>
    </div>
  )
}
