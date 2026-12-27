// Has veraPDF, the reference validator, confirm that files labelled PDF/A-3b are PDF/A-3b. Runs only if
// VERAPDF is set to the command, with {} for the directory to check, for example:
//
//   VERAPDF="docker run --rm -v {}:{}:ro verapdf/cli" pnpm exec vitest run test/pdf-verapdf.test.ts
import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { deflateSync } from "node:zlib"
import { join } from "node:path"
import { expect, it } from "vitest"
import { createInvoice } from "../src/create.ts"
import { sRgbProfile } from "../src/pdf/icc.ts"
import { chunk, LOGO, makePng } from "./helpers/images.ts"
import { createInvoicePdf, embedInvoice, PdfInputError } from "../src/pdf.ts"
import { full, minimal, randomInvoice } from "./helpers/invoices.ts"
import { makePdf } from "./helpers/pdf.ts"
import { CASES } from "./helpers/pdf-cases.ts"
import { changePdf, randomOf } from "./helpers/pdf-changes.ts"

const command = process.env["VERAPDF"]

it.skipIf(!command)(
  "veraPDF confirms PDF/A-3b",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "beleglint-verapdf-"))
    try {
      chmodSync(dir, 0o755) // the container has its own user
      const names: string[] = []
      const save = (name: string, { pdf, pdfa }: { pdf: Uint8Array; pdfa: string | undefined }) => {
        expect(pdfa, name).toBe("PDF/A-3b")
        writeFileSync(join(dir, `${name}.pdf`), pdf)
        names.push(name)
      }
      const xml = async (input = minimal) => (await createInvoice(input, { syntax: "cii", validate: false })).xml
      const invoice = await xml()
      for (const name of ["fpdf2", "react-pdf", "libreoffice"]) save(name, await embedInvoice(readFileSync(new URL(`fixtures/pdf/${name}.pdf`, import.meta.url)), invoice))
      save("attachments", await embedInvoice(await makePdf([{ name: "a.csv", bytes: new Uint8Array([97]) }, { name: "factur-x.xml", bytes: new Uint8Array([97]) }]), invoice)) // prettier-ignore
      for (const language of ["de", "en"] as const) {
        save(`full-${language}`, await createInvoicePdf(await xml(full), { language }))
        for (let seed = 1; seed <= 15; seed++) save(`random-${seed}-${language}`, await createInvoicePdf((await xml(randomInvoice(seed))).replaceAll("数量", "Menge"), { language }))
      }
      for (const layout of ["letter", "banner"] as const) {
        const png = (type: number, pixel: number[], more: Uint8Array[] = []) => makePng({ width: 9, height: 7, bits: 8, type, pixel: () => pixel, more })
        const profile = chunk("iCCP", Buffer.concat([Buffer.from("sRGB\0\0", "latin1"), deflateSync(sRgbProfile())]))
        const logos = { alpha: LOGO, grey: png(4, [90, 90]), profile: png(6, [1, 2, 3, 90], [profile]), ...Object.fromEntries(["rgb", "gray", "cmyk"].map((name) => [name, new Uint8Array(readFileSync(new URL(`fixtures/logo/${name}.jpg`, import.meta.url)))])) }
        for (const [name, logo] of Object.entries(logos)) save(`${layout}-${name}`, await createInvoicePdf(await xml(full), { language: "de", design: { version: 1, layout, logo, accentColor: "#ffe100", footerText: "Beispiel" } }))
        for (let seed = 1; seed <= 10; seed++) save(`${layout}-random-${seed}`, await createInvoicePdf((await xml(randomInvoice(seed))).replaceAll("数量", "Menge"), { language: "en", design: { version: 1, layout } }))
      }
      const extended = await createInvoice<"extended">({ ...full, paymentDiscounts: [{ percent: 2, days: 7 }, { percent: "1.5", days: 14, baseAmount: "10.00" }], deliveryNoteReference: { number: "LS-1", issueDate: "2026-12-18" }, lines: full.lines.map((l) => ({ ...l, orderReference: { number: full.orderReference!, issueDate: "2026-12-01" } })) }, { syntax: "cii", profile: "extended", validate: false })
      save("extended", await createInvoicePdf(extended.xml, { language: "de" }))
      for (const layout of ["letter", "banner"] as const) save(`extended-${layout}`, await createInvoicePdf(extended.xml, { language: "de", design: { version: 1, layout } }))
      // PDFs at the edge of the rules: whatever gets the label must have earned it.
      const sources: Array<readonly [string, Uint8Array]> = []
      for (const [name, pdf] of Object.entries(CASES)) {
        const result = await embedInvoice(pdf, invoice, { allowNonConformant: true })
        if (!result.pdfa) continue
        save(`case-${name.replace(/\W+/g, "-")}`, result)
        if (pdf.length < 100_000) sources.push([name, pdf])
      }
      // The same PDFs and those of common programs, changed at random. Another seed tries others.
      const random = randomOf(Number(process.env["SEED"] ?? 1))
      for (const name of ["fpdf2", "react-pdf"]) for (let i = 0; i < 20; i++) sources.push([name, readFileSync(new URL(`fixtures/pdf/${name}.pdf`, import.meta.url))])
      const notes: Record<string, string> = {}
      for (let i = 0; i < 600; i++) {
        const [name, source] = sources[random(sources.length)]!
        const changed = await changePdf(source, random)
        const result = changed && (await embedInvoice(changed.pdf, invoice, { allowNonConformant: true }).catch((e: unknown) => void expect(e, changed.what).toBeInstanceOf(PdfInputError)))
        if (!result?.pdfa) continue
        notes[`changed-${i}`] = `${name}: ${changed!.what}`
        save(`changed-${i}`, result)
      }
      expect(names.length).toBeGreaterThan(400)
      const [program, ...args] = [...command!.split(" "), "-f", "3b", "--format", "text", "-r", "{}"].map((a) => a.replaceAll("{}", dir))
      // veraPDF ends with an error if a file fails; the report then says which.
      const { stdout } = spawnSync(program!, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      const passed = stdout.split("\n").flatMap((l) => /^PASS .*\/(.+)\.pdf/.exec(l)?.[1] ?? [])
      expect(names.filter((name) => !passed.includes(name)).map((name) => notes[name] ?? name)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  180_000,
)
