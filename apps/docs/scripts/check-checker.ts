// Checks the parts of the invoice checker that only matter when something goes wrong: rule files that do not
// belong together, reads that never finish, and cancelling. Files, folders and workers are simulated.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createValidator, RuleFileError, type Report, type RuleSource } from "beleglint"
import { checkFile } from "../src/components/batch/check-file.ts"
import { collect, type Source } from "../src/components/batch/files.ts"
import { renewing } from "../src/components/checker/renewing.ts"
import type { Response } from "../src/components/checker/validator.worker.ts"
import { verifiedRules } from "../src/components/checker/verified-rules.ts"
import { ruleFixes } from "../src/lib/rule-fixes.ts"

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
/** Fails instead of waiting forever. */
const soon = <T>(promise: Promise<T>) => Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("still waiting")), 2_000).unref())])

// --- Rule files -------------------------------------------------------------------------------

const root = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const shipped: RuleSource = {
  manifest: async () => JSON.parse(await readFile(join(root, "manifest.json"), "utf8")),
  file: async (path) => new Uint8Array(await readFile(join(root, "data", path))),
}
/** Answers with the rules for the other syntax: they compile, but find nothing in this invoice. */
let mixedUp = true
const swapped: RuleSource = { ...shipped, file: (path) => shipped.file(mixedUp ? path.replace("ubl/XRechnung-UBL-", "cii/XRechnung-CII-") : path) }

const valid = await readFile(join(import.meta.dirname, "../public/samples/valid.xml"), "utf8")
const { right, wrong } = ruleFixes["BR-DE-15"]!
const invalid = valid.replace(right, () => wrong)

const trusting = createValidator({ rules: swapped })
assert.equal((await trusting.validate(invalid)).valid, true, "the swapped file no longer hides the error, so this test shows nothing")
const verifying = createValidator({ rules: verifiedRules(swapped, swapped.file) })
await assert.rejects(verifying.validate(invalid), (e) => e instanceof RuleFileError && /XRechnung-UBL/.test(e.message))
mixedUp = false
assert.equal((await verifying.validate(invalid)).valid, false)
assert.equal((await verifying.validate(valid)).valid, true)
await Promise.all([trusting.dispose(), verifying.dispose()])

// All shipped files have the checksum of the manifest.
const verified = verifiedRules(shipped, () => assert.fail("a correct file was loaded twice"))
for (const { path } of (await shipped.manifest()).files) await verified.file(path)
await assert.rejects(verified.file("not/in/the/manifest.sch"))

// An outdated file from the browser's cache is replaced.
const outdated = verifiedRules({ ...shipped, file: async () => new Uint8Array(3) }, shipped.file)
const { path, bytes } = (await shipped.manifest()).files[0]!
assert.equal((await outdated.file(path)).length, bytes)
console.log("Rule files: ok")

// --- Trying again after the rules could not be loaded -----------------------------------------

{
  const workers: Array<{ stopped: boolean }> = []
  let online = false
  const report = {} as Report
  const validator = renewing(() => {
    // Like the validator, a worker does not recover from a failed manifest by itself.
    const self = { stopped: false }
    let broken = false
    workers.push(self)
    return {
      call: async (): Promise<Response> => {
        assert.ok(!self.stopped, "asked a worker that was stopped")
        broken ||= !online
        return broken ? { id: 1, ok: false, error: { kind: "rules", message: "" } } : { id: 1, ok: true, report }
      },
      stop: () => void (self.stopped = true),
    }
  })
  const request = { kind: "validate", bytes: new Uint8Array(), options: {} } as const
  // Both fail together, as on the home page; that needs only one new worker.
  assert.deepEqual((await Promise.all([validator.call({ kind: "ruleSets" }), validator.call(request)])).map((r) => r.ok), [false, false])
  assert.equal(workers.length, 1)
  online = true
  assert.equal((await validator.call(request)).ok, true)
  assert.equal((await validator.call(request)).ok, true)
  assert.deepEqual(workers.map((w) => w.stopped), [true, false])
  validator.stop()
  assert.ok(workers[1]!.stopped)
}
console.log("Trying again: ok")

// --- Reading files ----------------------------------------------------------------------------

/** Never finishes, unless told to. */
class StalledReader {
  static readonly open = new Set<StalledReader>()
  static readonly all: StalledReader[] = []
  result: ArrayBuffer | null = null
  error: Error | null = null
  onload?: () => void
  onerror?: () => void
  onloadend?: () => void
  readAsArrayBuffer() {
    StalledReader.open.add(this)
    StalledReader.all.push(this)
  }
  abort() {
    StalledReader.open.delete(this)
    this.onloadend?.()
  }
  finish() {
    StalledReader.open.delete(this)
    this.result = new ArrayBuffer(4)
    this.onload?.()
    this.onloadend?.()
  }
}
Object.assign(globalThis, { FileReader: StalledReader })

let calls = 0
const worker = { call: async (): Promise<Response> => (calls++, { id: 1, ok: true, report: {} as Report }), isReady: () => true }
const picked = { path: "a.xml", file: new File(["<a/>"], "a.xml") }

for (let i = 0; i < 12; i++) {
  assert.deepEqual(await soon(checkFile(worker, picked, new AbortController().signal, 5)), { error: { kind: "timeout" } })
  assert.equal(StalledReader.open.size, 0, "a read goes on after its time limit")
}
{
  const controller = new AbortController()
  const check = checkFile(worker, picked, controller.signal)
  await tick()
  assert.equal(StalledReader.open.size, 1)
  controller.abort()
  await assert.rejects(soon(check), { name: "AbortError" })
  assert.equal(StalledReader.open.size, 0, "a read goes on after Cancel")
}
for (const reader of StalledReader.all) reader.finish()
await tick()
assert.equal(calls, 0, "a late read was still sent to the worker")
{
  // Finished, but cancelled before anything else could happen.
  const controller = new AbortController()
  const check = checkFile(worker, picked, controller.signal)
  StalledReader.all.at(-1)!.finish()
  controller.abort()
  await assert.rejects(soon(check), { name: "AbortError" })
  assert.equal(calls, 0)

  const next = checkFile(worker, picked, new AbortController().signal)
  StalledReader.all.at(-1)!.finish()
  assert.ok("report" in (await soon(next)))
  assert.equal(calls, 1)

  const unreadable = checkFile(worker, picked, new AbortController().signal)
  StalledReader.all.at(-1)!.onerror!()
  assert.deepEqual(await soon(unreadable), { error: { kind: "unreadable" } })

  // The worker is what never answers here.
  const silent = checkFile({ call: () => new Promise(() => {}), isReady: () => false }, picked, new AbortController().signal, 5)
  StalledReader.all.at(-1)!.finish()
  assert.deepEqual(await soon(silent), { error: { kind: "start" } })
}
console.log("Reading files: ok")

// --- Looking through folders ------------------------------------------------------------------

const entry = (fullPath: string, rest: object) => ({ name: fullPath.split("/").at(-1)!, fullPath, ...rest }) as unknown as FileSystemEntry
const file = (path: string, open: (done: (file: File) => void) => void = (done) => done(new File([], path))) => entry(path, { isDirectory: false, file: open })
const folder = (path: string, readEntries: (done: (entries: FileSystemEntry[]) => void) => void) => entry(path, { isDirectory: true, createReader: () => ({ readEntries }) })
const listing = (...entries: FileSystemEntry[]) => {
  const batches = [entries, []]
  return (done: (entries: FileSystemEntry[]) => void) => done(batches.shift()!)
}

const all = await collect([folder("/f", listing(file("/f/2.xml"), file("/f/10.pdf"), file("/f/.hidden.xml"), file("/f/a.txt")))], new AbortController().signal)
assert.deepEqual([all.files.map((f) => f.path), all.skipped], [["f/2.xml", "f/10.pdf"], 1])

let finish = () => {}
const stalled: Record<string, Source> = {
  "a folder that never lists its files": folder("/f", (done) => void (finish = () => done([file("/f/late.xml")]))),
  "a file that never opens": folder("/f", listing(file("/f/a.xml", (done) => void (finish = () => done(new File([], "a.xml")))), file("/f/b.xml", () => assert.fail("went on after Cancel")))),
}
for (const [name, source] of Object.entries(stalled)) {
  const controller = new AbortController()
  const collecting = collect([source], controller.signal)
  await tick()
  controller.abort()
  await assert.rejects(soon(collecting), { name: "AbortError" }, name)
  finish() // too late
  await tick()
}
console.log("Folders: ok")
