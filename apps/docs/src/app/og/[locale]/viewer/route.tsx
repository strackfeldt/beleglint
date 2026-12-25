import { ImageResponse } from "next/og"
import { formats } from "@/components/viewer/format"
import { text } from "@/components/viewer/text"
import { i18n, type Locale } from "@/lib/i18n"
import { appName } from "@/lib/shared"
import { viewerTitle } from "@/site/viewer"

export const revalidate = false
export const dynamicParams = false

/** The page in one picture: a sheet with the amount due, for the sample invoice. */
export async function GET(_req: Request, { params }: RouteContext<"/og/[locale]/viewer">) {
  const locale = (await params).locale as Locale
  const t = text[locale]
  const f = formats(locale)
  const rows = [
    [t.payee, "Musterbüro GmbH"],
    [t.iban, "DE02 1203 0000 0000 2020 51"],
  ]
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", background: "#eef3f2", color: "#101817" }}>
      <div style={{ width: 540, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 0 64px 72px" }}>
        <div style={{ display: "flex", fontSize: 84, lineHeight: 1.05, letterSpacing: "-0.04em" }}>{viewerTitle(locale).replace("\u2060", "")}</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 40, color: "#00776d" }}>{appName}</div>
          <div style={{ marginTop: 8, fontSize: 26, color: "#51605e" }}>XRechnung, ZUGFeRD, Factur-X</div>
        </div>
      </div>
      <div style={{ position: "absolute", left: 620, top: 72, width: 508, height: 620, display: "flex", flexDirection: "column", padding: "44px 44px", background: "#fff", boxShadow: "0 24px 60px rgba(16, 60, 55, 0.18)" }}>
        <div style={{ display: "flex", fontSize: 34 }}>{t.invoice} 2026-0042</div>
        <div style={{ display: "flex", height: 2, margin: "32px 0", background: "#101817" }} />
        <div style={{ display: "flex", fontSize: 24, color: "#51605e" }}>{t.due}</div>
        <div style={{ display: "flex", marginTop: 4, fontSize: 80, letterSpacing: "-0.04em" }}>{f.money("1297", "EUR")}</div>
        <div style={{ display: "flex", marginTop: 4, fontSize: 24 }}>{t.dueBy(f.date("2026-12-31"))}</div>
        <div style={{ display: "flex", height: 2, margin: "32px 0 24px", background: "#101817" }} />
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: "flex", marginTop: 6, fontSize: 20 }}>
            <div style={{ width: 112, flexShrink: 0, color: "#51605e" }}>{label}</div>
            <div>{value}</div>
          </div>
        ))}
      </div>
    </div>,
    { width: 1200, height: 630 },
  )
}

export const generateStaticParams = () => i18n.languages.map((locale) => ({ locale }))
