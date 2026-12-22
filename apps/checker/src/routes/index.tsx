import { Checker } from "@beleglint/checker-ui"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/")({ component: Page })

function Page() {
  return (
    <div className="page">
      <header>
        <img src="/icon.svg" width={36} height={36} alt="" />
        <div>
          <h1>beleglint</h1>
          <p className="tagline">Check XRechnung and ZUGFeRD / Factur-X invoices against the official EN 16931 and XRechnung rules.</p>
        </div>
      </header>
      <main>
        <Checker />
      </main>
    </div>
  )
}
