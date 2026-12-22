/** public/samples/broken.xml as a person would see it. The amount due has two digits swapped. */
export function Specimen() {
  return (
    <figure className="specimen" lang="de" aria-label="Sample invoice: total 1,297.00 euros, amount due 1,279.00 euros">
      <div className="head">
        <span>
          <b>Musterbüro GmbH</b>
          <br />
          Hafenstraße 12, 20457 Hamburg
        </span>
        <span>
          Rechnung 2026-0042
          <br />
          01.12.2026
        </span>
      </div>
      <table>
        <tbody>
          <tr>
            <td>Beratung</td>
            <td>8 Stunden × 125,00</td>
            <td>1.000,00</td>
          </tr>
          <tr>
            <td>Fachbuch</td>
            <td>4 × 25,00</td>
            <td>100,00</td>
          </tr>
          <tr className="sum">
            <td>Umsatzsteuer</td>
            <td>19 % und 7 %</td>
            <td>197,00</td>
          </tr>
          <tr>
            <td>Gesamt</td>
            <td />
            <td>1.297,00</td>
          </tr>
          <tr className="due">
            <td>Zu zahlen</td>
            <td />
            <td>1.279,00 €</td>
          </tr>
        </tbody>
      </table>
    </figure>
  )
}
