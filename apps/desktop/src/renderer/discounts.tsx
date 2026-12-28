// Discounts for early payment (Skonto): the fields, and what they mean.
import { useEffect, useRef, useState } from "react"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { meaningOf } from "../shared/discounts"
import { getAt, newDiscount } from "../shared/draft"
import type { Draft } from "../shared/types"
import { Button } from "@/components/ui/button"
import { DecimalField, TextField } from "./form"
import { useText } from "./lib/text"

const ADD = "add-discount"
/** Only an assistant fills these in, so they have a field only where they have a value. */
const RARE = ["baseAmount", "amount"] as const

interface Props {
  readonly draft: Draft
  readonly due: string | undefined
  readonly money: (amount: string) => string
  /** For adding and removing; the fields change themselves. */
  readonly onChange: (discounts: ReadonlyArray<unknown>) => void
}

export function DiscountFields({ draft, due, money, onChange }: Props) {
  const { t, locale } = useText()
  const c = t.create
  const discounts = Array.isArray(draft.paymentDiscounts) ? (draft.paymentDiscounts as ReadonlyArray<unknown>) : []
  /** The rare fields that had a value. They stay while someone clears one to type another. */
  const [rare, setRare] = useState<ReadonlySet<string>>(new Set())
  /** What gets the focus after a row has come or gone. */
  const focus = useRef<string>(undefined)

  const filled = discounts.flatMap((d, i) => RARE.filter((field) => getAt(d, [field]) !== undefined).map((field) => `${i}.${field}`))
  if (filled.some((key) => !rare.has(key))) setRare(new Set([...rare, ...filled]))

  useEffect(() => {
    if (!focus.current) return
    const target = document.getElementById(focus.current)
    focus.current = undefined
    target?.focus()
    if (target instanceof HTMLInputElement) target.select()
  }, [discounts.length])

  const add = () => {
    focus.current = `paymentDiscounts[${discounts.length}].percent`
    onChange([...discounts, newDiscount(discounts.length === 0)])
  }
  const remove = (index: number) => {
    focus.current = ADD
    setRare(new Set()) // The others move up; what they have is found again.
    onChange(discounts.filter((_, i) => i !== index))
  }
  const day = (date: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))

  return (
    <div className="flex flex-col gap-3">
      {discounts.map((discount, i) => {
        const path = ["paymentDiscounts", i] as const
        const [days, until] = [getAt(discount, ["days"]), getAt(discount, ["until"])]
        const meaning = meaningOf(discount, draft.issueDate, due)
        const { discount: off, payable, base } = meaning?.amounts ?? {}
        return (
          <div key={i} role="group" aria-label={`${c.discount} ${i + 1}`} className="grid grid-cols-[1fr_1fr_2rem] items-start gap-x-3 gap-y-2">
            <DecimalField path={[...path, "percent"]} label={c.discountPercent} />
            {until !== undefined && <TextField path={[...path, "until"]} label={c.discountUntil} type="date" />}
            {(until === undefined || days !== undefined) && <DecimalField path={[...path, "days"]} label={c.discountDays} className={until === undefined ? "" : "col-start-1 row-start-2"} />}
            <Button variant="ghost" size="icon" className="col-start-3 row-start-1 mt-6.5" aria-label={`${c.removeDiscount} ${i + 1}`} onClick={() => remove(i)}>
              <Trash2Icon />
            </Button>
            {RARE.filter((field) => rare.has(`${i}.${field}`)).map((field) => (
              <DecimalField key={field} path={[...path, field]} label={c.discountRare[field]} />
            ))}
            {/* Always there, so that screen readers announce what changes in it. */}
            <output className="col-span-full min-h-4 text-xs text-muted-foreground tabular-nums" htmlFor={["percent", until === undefined ? "days" : "until"].map((field) => `paymentDiscounts[${i}].${field}`).join(" ")}>
              {meaning && (off !== undefined && payable !== undefined ? c.discountMeaning(day(meaning.until), money(off), money(payable), base && money(base)) : c.discountEnd(day(meaning.until)))}
            </output>
          </div>
        )
      })}
      <Button id={ADD} variant="ghost" className="self-start" onClick={add}>
        <PlusIcon /> {discounts.length ? c.addAnotherDiscount : c.addDiscount}
      </Button>
    </div>
  )
}
