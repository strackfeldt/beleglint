"use client"

import Image from "next/image"
import { useRef, useState, type KeyboardEvent } from "react"

export interface Stop {
  /** Part of the file names in public/app. */
  readonly id: string
  readonly title: string
  readonly text: string
  readonly alt: string
}

/** Three screenshots of the desktop app, chosen by the descriptions above them. */
export function AppTour({ locale, label, stops }: { locale: string; label: string; stops: ReadonlyArray<Stop> }) {
  const [shown, setShown] = useState(0)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const move = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    const next = (shown + step + stops.length) % stops.length
    setShown(next)
    tabs.current[next]?.focus()
  }
  return (
    <div>
      <div role="tablist" aria-label={label} onKeyDown={move} className="grid gap-x-8 md:grid-cols-3">
        {stops.map((stop, i) => (
          <button
            key={stop.id}
            ref={(el) => void (tabs.current[i] = el)}
            type="button"
            role="tab"
            id={`tour-tab-${stop.id}`}
            aria-controls={`tour-${stop.id}`}
            aria-selected={shown === i}
            tabIndex={shown === i ? 0 : -1}
            onClick={() => setShown(i)}
            className="group cursor-pointer border-t py-4 text-left transition-colors outline-none hover:border-fd-muted-foreground focus-visible:ring-2 focus-visible:ring-fd-ring aria-selected:border-fd-foreground md:pb-8"
          >
            <span className="block font-medium text-fd-muted-foreground group-hover:text-fd-foreground group-aria-selected:text-fd-foreground">{stop.title}</span>
            <span className="mt-1 block text-[15px] text-fd-muted-foreground">{stop.text}</span>
          </button>
        ))}
      </div>
      {stops.map((stop, i) => (
        <div key={stop.id} role="tabpanel" id={`tour-${stop.id}`} aria-labelledby={`tour-tab-${stop.id}`} hidden={shown !== i} className="max-md:mt-4 max-sm:-mr-4 max-sm:overflow-hidden max-sm:rounded-l-xl max-sm:border max-sm:border-r-0">
          {(["light", "dark"] as const).map((theme) => (
            <Image
              key={theme}
              src={`/app/${stop.id}-${locale}-${theme}.webp`}
              alt={stop.alt}
              width={2400}
              height={1500}
              sizes="(min-width: 1152px) 1120px, 100vw"
              className={`h-auto w-full max-sm:w-[190%] max-sm:max-w-none sm:rounded-xl sm:border sm:shadow-[0_24px_60px_-30px_rgb(0_30_28/0.35)] ${theme === "light" ? "dark:hidden" : "hidden dark:block"}`}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
