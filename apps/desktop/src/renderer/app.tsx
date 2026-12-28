import { useCallback, useEffect, useRef, useState } from "react"
import { BotIcon, DownloadIcon, FileCheckIcon, FilePenLineIcon, RotateCwIcon, SparklesIcon } from "lucide-react"
import { toast } from "sonner"
import icon from "../../../../assets/icon.svg"
import type { Locale } from "../shared/decimal"
import { getAt, newDraft, offeredDraft } from "../shared/draft"
import type { Design, Draft, Update } from "../shared/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/sonner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CheckTab } from "./check-tab"
import { CreateTab } from "./create-tab"
import type { ChangeDesign } from "./design-view"
import { today, useStored } from "./lib/hooks"
import { LocaleContext, texts } from "./lib/text"
import { McpTab } from "./mcp-tab"

const isDraft = (value: unknown): value is Draft => typeof value === "object" && value !== null && !Array.isArray(value)

export function App() {
  const [locale, setLocale] = useStored<Locale>("locale", () => (navigator.language.startsWith("de") ? "de" : "en"), (v): v is Locale => v === "de" || v === "en")
  const t = texts[locale]
  const [tab, setTab] = useState("check")
  const [draft, setDraft] = useStored<Draft>("draft", () => newDraft(today()), isDraft)
  // Counts replaced drafts. A new Create tab for each one drops the messages, and late results, of the one before.
  const [replaced, setReplaced] = useState(0)
  const [offer, setOffer] = useState<Draft | null>(null)
  const [update, setUpdate] = useState<Update | null>(null)
  const [design, setDesign] = useState<Design>()
  const latestDesign = useRef<Design>(undefined)
  const [dropped, setDropped] = useState<ReadonlyArray<string>>([])

  useEffect(() => void (document.documentElement.lang = locale), [locale])

  useEffect(() => {
    // Leaves an earlier offer alone when there is nothing new.
    const take = () => void window.api.takeDraft().then((next) => next && setOffer(next))
    take()
    return window.api.onDraft(take)
  }, [])

  useEffect(() => {
    void window.api.update().then((found) => found && setUpdate(found))
    return window.api.onUpdate(setUpdate)
  }, [])

  useEffect(() => void window.api.design().then((kept) => setDesign((latestDesign.current = kept))), [])
  const changeDesign = useCallback<ChangeDesign>((change) => {
    if (!latestDesign.current) return
    latestDesign.current = change(latestDesign.current)
    setDesign(latestDesign.current)
    void window.api.setDesign(latestDesign.current)
  }, [])

  const replaceDraft = useCallback(
    (next: Draft, message: string) => {
      const previous = draft
      const show = (value: Draft) => {
        setDraft(value)
        setReplaced((n) => n + 1)
      }
      show(next)
      toast(message, { action: { label: t.undo, onClick: () => show(previous) } })
    },
    [draft, setDraft, t],
  )

  return (
    <LocaleContext value={locale}>
      <Tabs
        value={tab}
        onValueChange={setTab}
        className="h-screen gap-0 overflow-hidden px-2 pb-2"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const paths = [...e.dataTransfer.files].map(window.api.pathOf).filter(Boolean)
          if (!paths.length) return
          setDropped(paths)
          setTab("check")
        }}
      >
        <header className="title-bar flex h-11 shrink-0 items-center gap-3">
          <img src={icon} alt="" className="size-[22px]" />
          <TabsList className="gap-0.5 bg-transparent">
            <TabsTrigger value="check" className="px-2.5 data-active:bg-accent data-active:shadow-none dark:data-active:bg-accent">
              <FileCheckIcon /> {t.tabs.check}
            </TabsTrigger>
            <TabsTrigger value="create" className="px-2.5 data-active:bg-accent data-active:shadow-none dark:data-active:bg-accent">
              <FilePenLineIcon /> {t.tabs.create}
            </TabsTrigger>
            <TabsTrigger value="mcp" className="px-2.5 data-active:bg-accent data-active:shadow-none dark:data-active:bg-accent">
              <BotIcon /> {t.tabs.mcp}
            </TabsTrigger>
          </TabsList>
          {update && (
            <Button variant="outline" size="sm" className="ml-auto min-w-0 shrink" title={t.update[update.action](update.version)} onClick={() => void window.api.applyUpdate()}>
              {update.action === "restart" ? <RotateCwIcon /> : <DownloadIcon />} <span className="truncate">{t.update[update.action](update.version)}</span>
            </Button>
          )}
          <Button variant="ghost" size="sm" className={update ? undefined : "ml-auto"} lang={locale === "de" ? "en" : "de"} onClick={() => setLocale(locale === "de" ? "en" : "de")}>
            {t.language}
          </Button>
        </header>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-background shadow-xs">
        {offer && (
          <Alert className="flex items-center gap-3 rounded-none border-x-0 border-t-0">
            <SparklesIcon className="size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <AlertTitle>{t.offer.title(typeof getAt(offer, ["number"]) === "string" ? (offer.number as string) : undefined)}</AlertTitle>
              <AlertDescription>{t.offer.about}</AlertDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setOffer(null)}>
              {t.offer.dismiss}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                replaceDraft(offeredDraft(today(), draft, offer), t.offer.opened)
                setOffer(null)
                setTab("create")
              }}
            >
              {t.offer.open}
            </Button>
          </Alert>
        )}

        {/* Kept mounted, so that switching tabs loses neither results nor messages. */}
        <TabsContent value="check" keepMounted className="min-h-0">
          <CheckTab dropped={dropped} />
        </TabsContent>
        <TabsContent value="create" keepMounted className="min-h-0">
          <CreateTab key={replaced} draft={draft} onChange={setDraft} onReplace={replaceDraft} design={design} onDesign={changeDesign} />
        </TabsContent>
        <TabsContent value="mcp" keepMounted className="min-h-0 overflow-y-auto">
          <McpTab />
        </TabsContent>
        </main>
      </Tabs>
      <Toaster position="bottom-left" offset={{ bottom: 24, left: 24 }} />
    </LocaleContext>
  )
}
