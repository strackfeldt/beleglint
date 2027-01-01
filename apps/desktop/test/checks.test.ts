// The file of a checked invoice can change before anyone looks at it. The real engine, with real files.
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { minimal } from "../../../packages/core/test/helpers/invoices.ts"
import { createChecks } from "../src/main/checks.ts"
import { work } from "../src/main/work.ts"
import type { Draft } from "../src/shared/types.ts"

const { check, read, preparePdf } = createChecks(work)
const xmlOf = async (number: string) => {
  const created = await work.create({ ...minimal, number } as unknown as Draft, "ubl")
  if (created.status !== "created") throw new Error(JSON.stringify(created))
  return created.xml
}

let dir: string
let path: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "beleglint-checks-"))
  path = join(dir, "invoice.xml")
})
afterEach(() => rm(dir, { recursive: true }))

it("opens the invoice that was checked, also if it was written again", async () => {
  const xml = await xmlOf("1")
  await writeFile(path, xml)
  const checked = await check(path, {})
  expect(checked).toMatchObject({ ok: true, report: { valid: true } })
  await writeFile(path, xml)
  expect(await read(path, checked.fingerprint)).toMatchObject({ ok: true, result: { invoice: { number: "1" } } })
  expect(await preparePdf(path, "en", checked.fingerprint)).toMatchObject({ status: "ready" })
})

it("does not open another invoice that has taken its place", async () => {
  await writeFile(path, await xmlOf("1"))
  const { fingerprint } = await check(path, {})
  await writeFile(path, await xmlOf("2")) // as long as the first one
  expect(await read(path, fingerprint)).toEqual({ ok: false, kind: "changed" })
  expect(await preparePdf(path, "en", fingerprint)).toEqual({ status: "changed" })
  const again = await check(path, {})
  expect(await read(path, again.fingerprint)).toMatchObject({ ok: true, result: { invoice: { number: "2" } } })
})

it("notices a file that is gone, or there again", async () => {
  await writeFile(path, await xmlOf("1"))
  const { fingerprint } = await check(path, {})
  await rm(path)
  expect(await read(path, fingerprint)).toEqual({ ok: false, kind: "changed" })

  const missing = await check(path, {})
  expect(missing).toMatchObject({ ok: false, error: { kind: "ReadError" } })
  // Still missing: nothing has changed, so there is no reason to check it again and again.
  expect(await read(path, missing.fingerprint)).toMatchObject({ ok: false, kind: "other" })
  await writeFile(path, await xmlOf("1"))
  expect(await read(path, missing.fingerprint)).toEqual({ ok: false, kind: "changed" })
})

it("can still show a file for which there are no rules", async () => {
  await writeFile(path, (await xmlOf("1")).replace(/(<cbc:CustomizationID>)[^<]*/, "$1urn:example"))
  const checked = await check(path, {})
  expect(checked).toMatchObject({ ok: false, error: { kind: "NoMatchingRuleSet" } })
  expect(await read(path, checked.fingerprint)).toMatchObject({ ok: true })
})
