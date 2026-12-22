import Link from "next/link"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { Checker } from "@/components/checker/checker"
import { repoUrl } from "@/lib/shared"

const validate = `import { validate } from "beleglint"

const report = await validate(xmlOrPdfBytes)

report.valid     // false
report.findings  // [{ ruleId: "BR-CO-16", … }]`

const create = `import { createInvoice } from "beleglint/create"

const { xml, totals } = await createInvoice(
  { number: "2026-0042", lines: [/* … */], /* … */ },
  { syntax: "ubl" },
)`

const checked = [
  "XRechnung 3.0 in UBL and CII, including the extension",
  "EN 16931 invoices and credit notes",
  "ZUGFeRD and Factur-X PDFs with the EN 16931 or XRECHNUNG profile",
]
const notChecked = [
  "ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED",
  "Whether a PDF is valid PDF/A-3",
  "Whether the PDF shows the same amounts as its XML",
]

const link = "font-semibold text-fd-primary underline underline-offset-4"

export default function HomePage() {
  return (
    <>
      <div className="bg-fd-secondary">
        <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-10 md:pt-16">
          <h1 className="max-w-3xl text-4xl font-semibold leading-[1.08] tracking-tight text-balance md:text-5xl">Check your e-invoice against the official rules</h1>
          <p className="mt-4 mb-8 max-w-2xl text-lg text-fd-muted-foreground">For XRechnung, ZUGFeRD, Factur-X and other EN 16931 invoices. You see which rule failed and where.</p>
          <Checker />
          <div className="mt-8 flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
            <p className="max-w-xl text-lg">
              The checker runs on beleglint, a free TypeScript library. Use it to check and create invoices in your own software.
            </p>
            <Link href="/docs" className="rounded-md bg-fd-foreground px-6 py-3 text-lg font-semibold text-fd-background transition-opacity hover:opacity-85">
              Read the docs
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 pt-16 pb-20">
        <div className="grid gap-x-12 gap-y-12 md:grid-cols-2">
          <section aria-labelledby="validate" className="min-w-0">
            <h2 id="validate" className="text-2xl font-semibold">
              Check invoices in your code
            </h2>
            <p className="mt-2">In Node, browsers and Cloudflare Workers, without Java.</p>
            <ServerCodeBlock lang="ts" code={validate} />
            <Link href="/docs" className={link}>
              Quick start
            </Link>
          </section>
          <section aria-labelledby="create" className="min-w-0">
            <h2 id="create" className="text-2xl font-semibold">
              Create XRechnung invoices
            </h2>
            <p className="mt-2">Totals are calculated, and the result is checked before you get it.</p>
            <ServerCodeBlock lang="ts" code={create} />
            <Link href="/docs/create" className={link}>
              Create an invoice
            </Link>
          </section>
        </div>

        <section aria-labelledby="coverage" className="mt-20">
          <h2 id="coverage" className="text-2xl font-semibold">
            What it checks, and what it does not
          </h2>
          <div className="mt-5 grid gap-x-12 gap-y-8 md:grid-cols-2">
            {([["Checked", checked], ["Not checked", notChecked]] as const).map(([title, items]) => (
              <div key={title}>
                <h3 className="border-b border-fd-foreground pb-2 font-semibold">{title}</h3>
                <ul>
                  {items.map((item) => (
                    <li key={item} className="border-b py-2.5">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-5">
            <Link href="/rules" className={link}>
              Look up a rule
            </Link>
          </p>
        </section>

        <section aria-labelledby="trust" className="mt-20 max-w-2xl">
          <h2 id="trust" className="text-2xl font-semibold">
            Why trust the result
          </h2>
          <p className="mt-4">
            beleglint does not rewrite the rules. It runs the published EN 16931 and XRechnung rule files, and every change is compared with the official KoSIT validator on more than 1,000
            invoices before release.{" "}
            <Link href="/docs/conformance" className={link}>
              How the comparison works
            </Link>
          </p>
          <p className="mt-4 text-sm text-fd-muted-foreground">
            beleglint is an independent project, not the official KoSIT validator and not affiliated with KoSIT, CEN or FeRD.{" "}
            <a href={repoUrl} className="underline underline-offset-4">
              Source on GitHub
            </a>
            , MIT licence.
          </p>
        </section>
      </div>
    </>
  )
}
