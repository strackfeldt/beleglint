// readInvoice with CII documents that are wrong in one place. One file for each syntax, because it takes long.
import { describe, expect, it } from "vitest"
import { DOCUMENTS, mistakesIn, unnoticedIn } from "./helpers/changes.ts"
import { fixture, write } from "./helpers/read.ts"

describe("documents that are wrong in one place", { timeout: 120_000 }, () => {
  it.each(Object.entries(DOCUMENTS))("never puts a value where it does not belong: %s", async (_, input) => expect(await mistakesIn(await write(input, "cii"))).toEqual([]))
  it("nor in a document of somebody else", async () => expect(await mistakesIn(fixture("xrechnung.cii.xml"))).toEqual([]))
  it.each(Object.entries(DOCUMENTS))("shows that something is missing: %s", async (_, input) => expect(await unnoticedIn(await write(input, "cii"))).toEqual([]))
  it("also in a document of somebody else", async () => expect(await unnoticedIn(fixture("xrechnung.cii.xml"))).toEqual([]))
})
