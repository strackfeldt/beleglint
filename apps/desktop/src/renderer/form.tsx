// Inputs that read and write one field of the draft.
import { createContext, use, useState } from "react"
import { parseDecimal, showDecimal } from "../shared/decimal"
import { formatPath, getAt, type Path } from "../shared/draft"
import type { Draft } from "../shared/types"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { useText } from "./lib/text"

interface Form {
  readonly draft: Draft
  readonly set: (path: Path, value: unknown) => void
  /** Messages by formatted path. */
  readonly errors: ReadonlyMap<string, string>
}
export const FormContext = createContext<Form>({ draft: {}, set: () => {}, errors: new Map() })

interface Common {
  readonly path: Path
  readonly label: string
  readonly hint?: string
  /** For table cells, where the column says it. */
  readonly hideLabel?: boolean
  readonly className?: string
}

const useField = (path: Path) => {
  const { draft, set, errors } = use(FormContext)
  const id = formatPath(path)
  const error = errors.get(id)
  const value = getAt(draft, path)
  return { id, error, value, text: value === undefined || value === null ? "" : String(value), set: (next: unknown) => set(path, next) }
}

function Shell({ id, label, hint, hideLabel, error, className, children }: Omit<Common, "path"> & { id: string; error: string | undefined; children: React.ReactNode }) {
  return (
    <Field className={`gap-1.5 ${className ?? ""}`} data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id} className={hideLabel ? "sr-only" : "font-normal text-muted-foreground"}>
        {label}
      </FieldLabel>
      {children}
      {hint && !error && <FieldDescription className="text-xs">{hint}</FieldDescription>}
      {error && <FieldError className="text-xs">{error}</FieldError>}
    </Field>
  )
}

export function TextField({ path, type = "text", ...shell }: Common & { type?: "text" | "date" | "email" | "tel" }) {
  const f = useField(path)
  return (
    <Shell {...shell} id={f.id} error={f.error}>
      <Input id={f.id} type={type} value={f.text} aria-invalid={!!f.error} onChange={(e) => f.set(e.target.value)} />
    </Shell>
  )
}

export function AreaField({ path, ...shell }: Common) {
  const f = useField(path)
  return (
    <Shell {...shell} id={f.id} error={f.error}>
      <Textarea id={f.id} rows={2} value={f.text} aria-invalid={!!f.error} onChange={(e) => f.set(e.target.value)} />
    </Shell>
  )
}

export function DecimalField({ path, ...shell }: Common) {
  const { locale } = useText()
  const f = useField(path)
  /** What is being typed; afterwards the field shows how it was understood. */
  const [typed, setTyped] = useState<string>()
  return (
    <Shell {...shell} id={f.id} error={f.error}>
      <Input
        id={f.id}
        inputMode="decimal"
        className="text-right tabular-nums"
        value={typed ?? showDecimal(f.value, locale)}
        aria-invalid={!!f.error}
        onChange={(e) => {
          setTyped(e.target.value)
          f.set(parseDecimal(e.target.value, locale))
        }}
        onBlur={() => setTyped(undefined)}
      />
    </Shell>
  )
}

export function SelectField({ path, options, onSelect, ...shell }: Common & { options: Readonly<Record<string, string>> | ReadonlyArray<readonly [string, string]>; onSelect?: (value: string) => void }) {
  const f = useField(path)
  const entries = Array.isArray(options) ? (options as ReadonlyArray<readonly [string, string]>) : Object.entries(options as Record<string, string>)
  return (
    <Shell {...shell} id={f.id} error={f.error}>
      <NativeSelect id={f.id} className="w-full" value={f.text} aria-invalid={!!f.error} onChange={(e) => (onSelect ?? f.set)(e.target.value)}>
        {/* Also a value from an assistant that is not in the list; otherwise the first option would seem to be chosen. */}
        {!entries.some(([value]) => value === f.text) && <NativeSelectOption value={f.text}>{f.text}</NativeSelectOption>}
        {entries.map(([value, name]) => (
          <NativeSelectOption key={value} value={value}>
            {name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Shell>
  )
}
