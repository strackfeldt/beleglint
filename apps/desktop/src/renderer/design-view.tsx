// How the user's own PDFs look, beside the pages of the invoice in the form.
import { type RefObject, useEffect, useRef, useState } from "react"
import { ImageIcon } from "lucide-react"
import type { Design, Draft, PagesPreview } from "../shared/types"
import type { Locale } from "../shared/decimal"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { refusalText, useText } from "./lib/text"

/** Changes the settings as they are by then: a logo arrives after others may have been changed. */
export type ChangeDesign = (change: (design: Design) => Design) => void

interface Props {
  readonly draft: Draft
  readonly language: Locale
  readonly design: Design
  readonly onChange: ChangeDesign
  /** Tells the button that saves whether the colour is still being typed. */
  readonly isColorWrong: RefObject<boolean>
}

/** A setting without a value is left out. */
const withSetting = (design: Design, setting: "logo" | "accentColor" | "footerText", value: string | undefined): Design => {
  const { [setting]: _, ...rest } = design
  return value ? { ...rest, [setting]: value } : rest
}

/** Draws again after every change, but one at a time: what comes in between is skipped. */
const usePages = (draft: Draft, language: Locale, design: Design) => {
  const [pages, setPages] = useState<PagesPreview>()
  const wanted = useRef<() => Promise<PagesPreview>>(undefined)
  const busy = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  useEffect(() => {
    wanted.current = () => window.api.previewPages(draft, language, design)
    const run = async () => {
      if (busy.current) return
      busy.current = true
      while (wanted.current && open.current) {
        const draw = wanted.current
        wanted.current = undefined
        const next = await draw().catch((e: Error): PagesPreview => ({ status: "failed", message: e.message }))
        if (open.current) setPages(next)
      }
      busy.current = false
    }
    const timer = setTimeout(() => void run(), 150)
    return () => clearTimeout(timer)
  }, [draft, language, design])
  return pages
}

export function DesignView({ draft, language, design, onChange, isColorWrong }: Props) {
  const { t, locale } = useText()
  const d = t.design
  const pages = usePages(draft, language, design)
  /** The last pages stay while there is something to correct. */
  const [drawn, setDrawn] = useState<Extract<PagesPreview, { status: "drawn" }>>()
  useEffect(() => {
    if (pages?.status === "drawn") setDrawn(pages)
  }, [pages])
  /** The footer is below what the viewer shows at first, so it opens there after a change of it. */
  const [atFooter, setAtFooter] = useState(false)
  const change = (next: Parameters<ChangeDesign>[0], isFooter = false) => {
    setAtFooter(isFooter)
    onChange(next)
  }
  const wrong = pages?.status === "design" ? pages.setting : undefined

  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label={d.settings} className="flex w-80 shrink-0 flex-col gap-7 overflow-y-auto border-r px-5 py-6">
        <Layouts value={design.layout} onChange={(layout) => change((d) => ({ ...d, layout }))} />
        <Logo value={design.logo} isWrong={wrong === "logo"} onChange={(logo) => change((d) => withSetting(d, "logo", logo))} />
        <Colour value={design.accentColor} otherwise={PLAIN[design.layout]} onChange={(color) => change((d) => withSetting(d, "accentColor", color))} isWrongRef={isColorWrong} />
        <Field className="gap-1.5" data-invalid={wrong === "footerText" || undefined}>
          <FieldLabel htmlFor="design-footerText">{d.footer}</FieldLabel>
          <Textarea
            id="design-footerText"
            rows={3}
            maxLength={500}
            value={design.footerText ?? ""}
            aria-invalid={wrong === "footerText"}
            aria-describedby="design-footerText-hint"
            onChange={({ target: { value } }) => change((d) => withSetting(d, "footerText", value), true)}
          />
          {wrong === "footerText" ? (
            <FieldError id="design-footerText-hint" className="text-xs">{d.footerWrong}</FieldError>
          ) : (
            <FieldDescription id="design-footerText-hint" className="text-xs">{d.footerHint}</FieldDescription>
          )}
        </Field>
        <p className="text-xs text-muted-foreground">{d.kept}</p>
      </section>
      <section aria-label={d.preview} className="flex min-w-0 flex-1 flex-col bg-muted">
        <div role="status" className="shrink-0 text-muted-foreground empty:hidden *:border-b *:bg-background *:px-4 *:py-2">
          {pages?.status === "drawn" && pages.hasGaps && <p>{d.gaps}</p>}
          {pages?.status === "incomplete" && <p>{d.incomplete}</p>}
          {pages?.status === "refused" && <p>{refusalText(pages.refusal, locale)}</p>}
          {pages?.status === "failed" && <p>{d.failed} {pages.message}</p>}
        </div>
        <Pages pdf={drawn?.pdf} title={d.preview} atFooter={atFooter} />
      </section>
    </div>
  )
}

/**
 * The PDF viewer of the browser. A new one loads behind the one that is shown, because loading looks like flickering.
 */
function Pages({ pdf, title, atFooter }: { pdf: Uint8Array | undefined; title: string; atFooter: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const isAtFooter = useRef(atFooter)
  isAtFooter.current = atFooter
  const [frames, setFrames] = useState<ReadonlyArray<{ readonly url: string; readonly isReady: boolean }>>([])
  useEffect(() => {
    if (!pdf) return
    const blob = URL.createObjectURL(new Blob([pdf as Uint8Array<ArrayBuffer>], { type: "application/pdf" }))
    const url = `${blob}#toolbar=0&navpanes=0&view=FitH${isAtFooter.current && box.current ? `,${endOfPage(box.current)}` : ""}`
    // At most two: the one that is shown, and the newest.
    setFrames((all) => [...all.filter((f) => f.isReady).slice(-1), { url, isReady: false }])
    return () => URL.revokeObjectURL(blob)
  }, [pdf])
  const show = (url: string) => setTimeout(() => setFrames((all) => (all.some((f) => f.url === url) ? [{ url, isReady: true }] : all)), PAINTED_MS)
  return (
    <div ref={box} className="relative min-h-0 flex-1">
      {frames.map(({ url, isReady }) => (
        <iframe
          key={url}
          src={url}
          title={title}
          aria-hidden={!isReady}
          tabIndex={isReady ? 0 : -1}
          className={`absolute inset-0 size-full border-0 ${isReady ? "" : "-z-10 opacity-0"}`}
          onLoad={() => show(url)}
        />
      ))}
    </div>
  )
}
/** The viewer says that it has loaded before the pages can be seen. */
const PAINTED_MS = 250
/** How far down the viewer has to start to show the end of the first page (A4, in pixels at full size), which is as wide as the viewer. */
const endOfPage = ({ clientWidth, clientHeight }: HTMLElement) => Math.max(0, Math.round(1123 - (clientHeight * 794) / clientWidth))

function Layouts({ value, onChange }: { value: Design["layout"]; onChange: (layout: Design["layout"]) => void }) {
  const d = useText().t.design
  return (
    <FieldSet className="gap-0">
      <FieldLegend variant="label" className="mb-1.5">{d.layout}</FieldLegend>
      <div className="grid grid-cols-2 gap-3">
        {(["letter", "banner"] as const).map((layout) => (
          <label key={layout} className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border p-3 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
            <input type="radio" name="layout" value={layout} checked={value === layout} onChange={() => onChange(layout)} className="sr-only" aria-describedby={`design-${layout}`} />
            <Sketch layout={layout} />
            <span className="font-medium">{d.layouts[layout]}</span>
            <span id={`design-${layout}`} className="text-center text-xs text-muted-foreground">{d.about[layout]}</span>
          </label>
        ))}
      </div>
    </FieldSet>
  )
}

/** Where things are on the page. */
function Sketch({ layout }: { layout: Design["layout"] }) {
  const lines = (y: number, count: number) => Array.from({ length: count }, (_, i) => <path key={i} d={`M7 ${y + i * 5}h36`} />)
  return (
    <svg viewBox="0 0 50 70" className="h-20 text-muted-foreground" aria-hidden>
      <rect x="0.5" y="0.5" width="49" height="69" rx="1.5" className="fill-background stroke-input" />
      {layout === "letter" ? (
        <>
          <rect x="30" y="5" width="13" height="5" className="fill-primary" />
          <path d="M7 17h13M7 20h10M7 23h11M30 17h13M30 20h9" stroke="currentColor" />
          <g stroke="currentColor" opacity="0.5">{lines(33, 5)}</g>
          <path d="M7 63h9M20 63h9M33 63h10" stroke="currentColor" />
        </>
      ) : (
        <>
          <rect x="7" y="5" width="13" height="5" className="fill-primary" />
          <rect x="1" y="14" width="48" height="10" className="fill-primary" />
          <path d="M7 30h13M7 33h10M30 30h13M30 33h9" stroke="currentColor" />
          <g stroke="currentColor" opacity="0.5">{lines(41, 5)}</g>
        </>
      )}
    </svg>
  )
}

function Logo({ value, isWrong, onChange }: { value: string | undefined; isWrong: boolean; onChange: (logo: string | undefined) => void }) {
  const d = useText().t.design
  const [refused, setRefused] = useState(false)
  const [picking, setPicking] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const pick = async () => {
    setPicking(true)
    const result = await window.api.pickLogo().finally(() => setPicking(false))
    if (result.status === "cancelled") return
    setRefused(result.status !== "picked")
    if (result.status === "picked") onChange(result.logo)
  }
  return (
    <div role="group" aria-labelledby="design-logo-label" className="flex flex-col gap-1.5">
      <span id="design-logo-label" className="font-medium">{d.logo}</span>
      {value && (
        // Always on white, as on the page.
        <div className="flex h-20 items-center justify-center rounded-md border bg-white p-3">
          <img src={value} alt={d.logoAlt} className="max-h-full max-w-full object-contain" />
        </div>
      )}
      <div className="flex gap-2">
        {/* Not disabled while the dialog is open, so that it keeps the focus. */}
        <Button id="design-logo" ref={button} variant="outline" size="sm" aria-describedby="design-logo-hint" onClick={() => !picking && void pick()}>
          <ImageIcon /> {value ? d.otherLogo : d.chooseLogo}
        </Button>
        {value && (
          <Button variant="ghost" size="sm" onClick={() => {
              onChange(undefined)
              setRefused(false)
              button.current?.focus()
            }}
          >
            {d.removeLogo}
          </Button>
        )}
      </div>
      {refused || isWrong ? (
        <FieldError id="design-logo-hint" className="text-xs">{d.logoWrong}</FieldError>
      ) : (
        <p id="design-logo-hint" className="text-xs text-muted-foreground">{d.logoHint}</p>
      )}
    </div>
  )
}

/** What the layouts use without an accent colour. */
const PLAIN: Readonly<Record<Design["layout"], string>> = { letter: "#000000", banner: "#24424a" }

function Colour({ value, otherwise, onChange, isWrongRef }: { value: string | undefined; otherwise: string; onChange: (color: string | undefined) => void; isWrongRef: RefObject<boolean> }) {
  const d = useText().t.design
  /** What is being typed, until it is a colour. */
  const [typed, setTyped] = useState<string>()
  const isWrong = typed !== undefined && typed.trim() !== "" && !HEX.test(typed.trim())
  useEffect(() => {
    isWrongRef.current = isWrong
    return () => void (isWrongRef.current = false)
  }, [isWrong, isWrongRef])
  return (
    <Field className="gap-1.5" data-invalid={isWrong || undefined}>
      <FieldLabel htmlFor="design-accentColor">{d.color}</FieldLabel>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={d.pickColor}
          value={value ?? otherwise}
          className="h-8 w-10! shrink-0 cursor-pointer rounded-md border bg-transparent p-1 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          onChange={(e) => {
            setTyped(undefined)
            onChange(e.target.value)
          }}
        />
        <Input
          id="design-accentColor"
          className="font-mono"
          placeholder={d.noColor}
          spellCheck={false}
          value={typed ?? value ?? ""}
          aria-invalid={isWrong}
          aria-describedby="design-accentColor-hint"
          onChange={(e) => {
            const text = e.target.value.trim()
            setTyped(e.target.value)
            if (!text) onChange(undefined)
            else if (HEX.test(text)) onChange(`#${text.replace("#", "").toLowerCase()}`)
          }}
          onBlur={() => !isWrong && setTyped(undefined)}
        />
      </div>
      {isWrong ? (
        <FieldError id="design-accentColor-hint" className="text-xs">{d.colorWrong}</FieldError>
      ) : (
        <FieldDescription id="design-accentColor-hint" className="text-xs">{d.colorHint}</FieldDescription>
      )}
    </Field>
  )
}
const HEX = /^#?[\da-f]{6}$/i
