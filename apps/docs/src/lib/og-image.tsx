// The picture that link previews show, drawn by next/og: https://nextjs.org/docs/app/api-reference/functions/image-response
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { appName } from "./shared"

const icon = `data:image/svg+xml;base64,${readFileSync(join(process.cwd(), "public/icon.svg")).toString("base64")}`

const ink = "#101817"
const pale = "#dfe7e5"

const bar = (width: number, color = pale, height = 16) => <div style={{ width, height, background: color }} />
const line = (margin: string) => <div style={{ height: 2, margin, background: ink }} />
const row = (label: number, amount: number) => (
  <div style={{ display: "flex", justifyContent: "space-between", marginTop: 24 }}>
    {bar(label)}
    {bar(amount)}
  </div>
)

/** The title beside an invoice whose total is marked as wrong. */
export function ogImage(title: string, area?: string) {
  const fontSize = title.length > 40 ? 70 : title.length > 26 ? 81 : 92
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", background: "#eef3f2", color: ink }}>
      <div style={{ width: 740, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "68px 0 60px 72px" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {area && <div style={{ marginBottom: 18, fontSize: 28, color: "#51605e" }}>{area}</div>}
          {/* "E-Rechnung" stays on one line. */}
          <div style={{ fontSize, lineHeight: 1.06, letterSpacing: "-0.04em" }}>{title.replace(/\u2060/g, "").replace(/\b(e)-/gi, "$1\u2011")}</div>
        </div>
        <div style={{ display: "flex", alignItems: "center" }}>
          <img src={icon} alt="" width={72} height={72} />
          <div style={{ marginLeft: 16, fontSize: 42, color: "#00776d" }}>{appName}</div>
        </div>
      </div>
      <div style={{ position: "absolute", left: 800, top: 72, width: 440, height: 620, display: "flex", flexDirection: "column", padding: "48px 44px", background: "#fff", boxShadow: "0 24px 60px rgba(16, 60, 55, 0.18)", transform: "rotate(-4deg)" }}>
        {bar(190, ink, 24)}
        <div style={{ height: 20 }} />
        {bar(130)}
        <div style={{ height: 12 }} />
        {bar(160)}
        {line("34px 0 10px")}
        {row(170, 60)}
        {row(140, 70)}
        {row(190, 50)}
        {line("34px 0 30px")}
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          {bar(110, ink, 22)}
          {bar(130, ink, 22)}
        </div>
        <svg width={140} height={22} viewBox="0 0 140 22" style={{ marginTop: 8, marginLeft: 212 }}>
          <path d="M6 16L22 6L38 16L54 6L70 16L86 6L102 16L118 6L134 16" fill="none" stroke="#f4472c" strokeWidth={6} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      </div>
    </div>,
    { width: 1200, height: 630 },
  )
}
