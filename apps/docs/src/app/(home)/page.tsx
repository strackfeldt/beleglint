import Link from "next/link"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { Demo } from "@/components/demo"
import { repoUrl } from "@/lib/shared"

const example = `import { readFile } from "node:fs/promises"
import { validate } from "beleglint"

const report = await validate(
  await readFile("invoice.xml"),
)

report.valid     // false
report.findings  // [{ ruleId: "BR-CO-16", … }]`

const coverage = [
  ["XRechnung 3.0 in UBL and CII, including the extension", "ZUGFeRD profiles MINIMUM, BASIC WL, BASIC and EXTENDED"],
  ["EN 16931 invoices and credit notes", "Whether a PDF is valid PDF/A-3"],
  ["ZUGFeRD and Factur-X PDFs with the EN 16931 or XRECHNUNG profile", "Whether the PDF shows the same amounts as its XML"],
  ["Your own Schematron rules", undefined],
] as const

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-12 pb-20 md:pt-16">
      <h1 className="max-w-3xl text-4xl font-semibold leading-[1.08] tracking-tight text-balance md:text-5xl">
        Check e-invoices against the official rules, without Java
      </h1>
      <p className="mt-5 max-w-2xl text-lg text-fd-muted-foreground">
        beleglint is a TypeScript library that validates XRechnung, ZUGFeRD, Factur-X and other EN 16931 invoices. It runs in Node, in browsers and on Cloudflare Workers. This is the
        library, running in your browser:
      </p>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] items-start gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Demo />
        <section aria-labelledby="use">
          <h2 id="use" className="text-xl font-semibold">
            In your code
          </h2>
          <ServerCodeBlock lang="bash" code="npm install beleglint" />
          <ServerCodeBlock lang="ts" code={example} />
          <p className="mt-4 text-fd-muted-foreground">
            Each finding names the rule, its severity and the XML element.{" "}
            <Link href="/docs" className="font-medium text-fd-primary underline underline-offset-4">
              Read the quick start
            </Link>{" "}
            or{" "}
            <Link href="/rules" className="font-medium text-fd-primary underline underline-offset-4">
              look up a rule
            </Link>
            .
          </p>
          <p className="mt-4 text-fd-muted-foreground">
            beleglint also writes XRechnung invoices from a plain object and checks them before you get them.{" "}
            <Link href="/docs/create" className="font-medium text-fd-primary underline underline-offset-4">
              Create an invoice
            </Link>
          </p>
        </section>
      </div>

      <section aria-labelledby="coverage" className="mt-20 max-w-4xl">
        <h2 id="coverage" className="text-2xl font-semibold">
          What it checks, and what it does not
        </h2>
        <div className="mt-5 grid gap-x-12 gap-y-8 sm:grid-cols-2">
          {(["Checked", "Not checked"] as const).map((title, column) => (
            <div key={title}>
              <h3 className="border-b-2 border-fd-foreground pb-2 font-semibold">{title}</h3>
              <ul>
                {coverage.map((row) => row[column] && (
                  <li key={row[column]} className="border-b py-2.5">
                    {row[column]}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="trust" className="mt-20 max-w-2xl">
        <h2 id="trust" className="text-2xl font-semibold">
          Why trust the result
        </h2>
        <p className="mt-4">
          beleglint does not rewrite the rules. It runs the published EN 16931 and XRechnung rule files, and every change is compared with the official KoSIT validator on more than 1,000
          invoices before release.{" "}
          <Link href="/docs/conformance" className="font-medium text-fd-primary underline underline-offset-4">
            How the comparison works
          </Link>
        </p>
        <p className="mt-4 text-sm text-fd-muted-foreground">
          beleglint is an independent project, not affiliated with KoSIT, CEN or FeRD.{" "}
          <a href={repoUrl} className="underline underline-offset-4">
            Source on GitHub
          </a>
          , MIT licence.
        </p>
      </section>
    </div>
  )
}
