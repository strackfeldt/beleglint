// The picture that link previews show, drawn by next/og: https://nextjs.org/docs/app/api-reference/functions/image-response
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { appName } from "./shared"

const icon = `data:image/svg+xml;base64,${readFileSync(join(process.cwd(), "public/icon.svg")).toString("base64")}`

export function ogImage(title: string, area?: string) {
  const fontSize = title.length > 40 ? 72 : title.length > 26 ? 82 : 94
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", background: "#06302c", color: "#f1fbf9" }}>
      <img src={icon} alt="" width={620} height={620} style={{ position: "absolute", left: 700, top: 60 }} />
      <div style={{ width: 760, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "68px 0 60px 72px" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {area && <div style={{ marginBottom: 18, fontSize: 28, color: "#8fc7be" }}>{area}</div>}
          {/* "E-Rechnung" stays on one line. */}
          <div style={{ fontSize, lineHeight: 1.06, letterSpacing: "-0.04em" }}>{title.replace(/\u2060/g, "").replace(/\b(e)-/gi, "$1\u2011")}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 46, color: "#5cecd2" }}>{appName}</div>
          <div style={{ marginTop: 6, fontSize: 26, color: "#8fc7be" }}>XRechnung, ZUGFeRD, Factur-X</div>
        </div>
      </div>
    </div>,
    { width: 1200, height: 630 },
  )
}
