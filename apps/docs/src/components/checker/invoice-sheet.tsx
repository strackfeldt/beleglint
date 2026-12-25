import type { ReactNode } from "react"

export type SampleName = "broken" | "valid"

/** public/samples/broken.xml or valid.xml as a person would see it, with the mistakes underlined. */
export function InvoiceSheet({ sample, label, active, onActive }: { sample: SampleName; label: string; active: string | undefined; onActive: (rule: string | undefined) => void }) {
  const broken = sample === "broken"
  const mark = (rule: string, severity: "error" | "warning", children: ReactNode) =>
    broken ? (
      <span className={`mark ${severity}`} data-active={active === rule || undefined} onMouseEnter={() => onActive(rule)} onMouseLeave={() => onActive(undefined)}>
        {children}
      </span>
    ) : (
      children
    )

  return (
    <figure className="sheet" lang="de" aria-label={label}>
      <header>
        <div>
          <b>Musterbüro GmbH</b>
          <br />
          Hafenstraße 12
          <br />
          20457 Hamburg
        </div>
        <div>
          <b>Rechnung 2026-0042</b>
          <br />
          01.12.2026
        </div>
      </header>
      <div className="to">
        <div>
          Stadt Beispielstadt
          <br />
          Rathausplatz 1
          <br />
          12345 Beispielstadt
        </div>
        <div>
          Käuferreferenz
          <br />
          {broken ? mark("BR-DE-15", "error", "fehlt") : "04011000-12345-34"}
        </div>
      </div>
      <table>
        <tbody>
          <tr>
            <td>Beratung</td>
            <td>8 {broken ? mark("BR-CL-23", "warning", "Stunden") : "HUR"} × 125,00</td>
            <td>1.000,00</td>
          </tr>
          <tr>
            <td>Fachbuch</td>
            <td>4 C62 × 25,00</td>
            <td>100,00</td>
          </tr>
          <tr className="sum">
            <td>Umsatzsteuer</td>
            <td>19 % und 7 %</td>
            <td>197,00</td>
          </tr>
          <tr>
            <td colSpan={2}>Gesamt</td>
            <td>1.297,00</td>
          </tr>
          <tr className="due">
            <td colSpan={2}>Zu zahlen</td>
            <td>{broken ? mark("BR-CO-16", "error", "1.279,00 €") : "1.297,00 €"}</td>
          </tr>
        </tbody>
      </table>
    </figure>
  )
}
