import { useEffect, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import type { McpState } from "../shared/types"
import { Alert, AlertAction, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { useText } from "./lib/text"

export function McpTab() {
  const { t, locale } = useText()
  const m = t.mcp
  const [state, setState] = useState<McpState>()

  useEffect(() => {
    void window.api.mcp().then(setState)
    return window.api.onMcp(setState)
  }, [])
  if (!state) return null

  const { enabled, running, port, token, error, calls } = state
  const url = `http://127.0.0.1:${port}/mcp`
  const command = `claude mcp add --transport http beleglint ${url} --header "Authorization: Bearer ${token}"`
  const config = JSON.stringify({ mcpServers: { beleglint: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight">{m.title}</h1>
        <p className="text-muted-foreground">{m.about}</p>
      </div>

      <div className="flex flex-col gap-3">
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="mcp">{m.toggle}</FieldLabel>
            <FieldDescription aria-live="polite">{running ? m.on(port) : m.off}</FieldDescription>
          </FieldContent>
          <Switch id="mcp" checked={enabled} onCheckedChange={(on) => void window.api.setMcpEnabled(on).then(setState)} />
        </Field>
        {error && (
          <Alert variant="destructive" className="pr-44!">
            <AlertTitle>{error === "port-in-use" ? m.portInUse(port) : m.failed}</AlertTitle>
            <AlertAction>
              <Button variant="outline" size="sm" onClick={() => void window.api.changeMcpPort().then(setState)}>
                {m.changePort}
              </Button>
            </AlertAction>
          </Alert>
        )}
      </div>

      {running && (
        <section className="flex flex-col gap-4">
          <h2 className="text-base font-medium">{m.connect}</h2>
          <Snippet label={m.claude} text={command} secret={token} />
          <Snippet label={m.others} text={config} secret={token} />
          <p className="text-muted-foreground">{m.secret}</p>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-medium">{m.can}</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          {m.tools.map(([name, about]) => (
            <div key={name} className="contents">
              <dt>{name}</dt>
              <dd className="text-muted-foreground">{about}</dd>
            </div>
          ))}
        </dl>
      </section>

      {running && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-medium">{m.calls}</h2>
          {calls.length === 0 && <p className="text-muted-foreground">{m.none}</p>}
          <ul className="flex flex-col gap-1">
            {calls.map((call, i) => (
              <li key={i} className="flex gap-4 tabular-nums">
                <time className="text-muted-foreground">{new Date(call.at).toLocaleTimeString(locale)}</time>
                <span className="flex-1">{call.tool}</span>
                <span className={call.ok ? "" : "text-destructive"}>{call.ok ? m.ok : m.error}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Shows the text without the secret and copies it with it. */
function Snippet({ label, text, secret }: { label: string; text: string; secret: string }) {
  const { t } = useText()
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span>{label}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            })
          }
        >
          {copied ? <CheckIcon /> : <CopyIcon />} {copied ? t.copied : t.copy}
        </Button>
      </div>
      <pre className="rounded-xl bg-muted p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{text.replace(secret, "••••••••")}</pre>
    </div>
  )
}
