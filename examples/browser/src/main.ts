import type { Answer, Request } from "./validator.worker.ts"

const input = document.querySelector<HTMLInputElement>("#file")!
const verdict = document.querySelector<HTMLElement>("#verdict")!
const findings = document.querySelector<HTMLElement>("#findings")!

const worker = new Worker(new URL("./validator.worker.ts", import.meta.url), { type: "module" })
const ready = Promise.withResolvers<void>()
let latest = 0

const show = (text: string, items: ReadonlyArray<string> = []) => {
  verdict.textContent = text
  findings.replaceChildren(
    ...items.map((item) => {
      const li = document.createElement("li")
      li.textContent = item // never innerHTML: the text can come from the invoice
      return li
    }),
  )
}

worker.onmessage = ({ data }: MessageEvent<Answer>) => {
  if ("ready" in data) return ready.resolve()
  if (data.id !== latest) return // another file was chosen meanwhile
  if ("error" in data) return show("Cannot be checked", [data.error])
  const { valid, complete, findings } = data.report
  show(
    valid ? "Valid" : complete ? "Invalid" : "Not fully checked",
    findings.map(({ severity, ruleId, message }) => `${severity} ${ruleId}: ${message}`),
  )
}
worker.onerror = () => {
  input.disabled = true // it would wait forever
  show("The checker could not be started. Reload the page to try again.")
}

input.onchange = async () => {
  const file = input.files?.[0]
  if (!file) return
  const id = ++latest
  show("Checking …")
  await ready.promise // an earlier message could be lost
  worker.postMessage({ id, file } satisfies Request)
}
