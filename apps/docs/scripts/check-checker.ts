// Checks the parts of the invoice checker that only matter when something goes wrong: rule files that do not
// belong together, reads that never finish, and cancelling. Files, folders and workers are simulated.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createValidator, RuleFileError, type Manifest, type Report, type RuleSource } from "beleglint"
import { checkFile } from "../src/components/batch/check-file.ts"
import { collect, type Source } from "../src/components/batch/files.ts"
import { renewing } from "../src/components/checker/renewing.ts"
import type { Response } from "../src/components/checker/validator.worker.ts"
import { describeError } from "../src/components/checker/describe-error.ts"
import { startValidator } from "../src/components/checker/start-validator.ts"
import { text } from "../src/components/checker/text.ts"
import { canVerify, OUTDATED, verifiedRules } from "../src/components/checker/verified-rules.ts"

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
/** Without the buyer reference, BR-DE-15 is reported. */
const invalid = valid.replace(/\s*<cbc:BuyerReference>.*<\/cbc:BuyerReference>/, "")
assert.notEqual(invalid, valid)

// The website has no Peppol rules, and says where they are used. Other documents of Peppol have none at all.
const billing = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
const refused = await createValidator({ rules: shipped }).validate(valid.replace(/(<cbc:CustomizationID>)[^<]*/, `$1${billing}`)).then(() => assert.fail("not refused"), describeError)
assert.ok(refused.kind === "NoMatchingRuleSet")
for (const locale of ["en", "de"] as const) {
  assert.match(text[locale].error(refused), /„Peppol“|“Peppol”/)
  assert.match(text[locale].error(refused), /UBL.*CII/) // the error does not say which of them the file is
  assert.doesNotMatch(text[locale].error({ ...refused, specificationId: billing.replace("billing", "selfbilling") }), /UBL/)
}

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
// A page that is still open gets the manifest of a newer deployment. What it does not know must not lead to a verdict.
const manifest = await shipped.manifest()
const key = (await createValidator().validate(valid)).ruleSet!
const changed = (change: (ruleSet: Record<string, any>) => void) => {
  const newer = structuredClone(manifest) as unknown as { ruleSets: Array<Record<string, any>> }
  change(newer.ruleSets.find((r) => r.id === key.id && r.version === key.version)!)
  return { ...shipped, manifest: async () => newer as unknown as Manifest }
}
const newer = {
  "unknown step kind": (r) => r.steps.push({ kind: "json-schema", name: "New", file: "new.json" }),
  "step kind named like an object's own function": (r) => r.steps.push({ kind: "toString", name: "New" }),
  "unknown field of a step": (r) => (r.steps[1].variables = { strict: true }),
  "unknown field of a rule set": (r) => (r.alsoRun = ["another"]),
  "unknown field of the match": (r) => (r.match.unless = "true()"),
} satisfies Record<string, (ruleSet: Record<string, any>) => void>
for (const [name, change] of Object.entries(newer)) {
  const source = changed(change)
  await assert.rejects(createValidator({ rules: verifiedRules(source, source.file) }).validate(invalid), (e) => e instanceof RuleFileError && e.message === OUTDATED, name)
}
// The same for the rule sets of the ZUGFeRD publishers, which have a list of their own.
type Raw = { publisherRuleSets: Array<Record<string, any>> }
assert.ok((manifest as unknown as Raw).publisherRuleSets.length, "the manifest no longer has publisherRuleSets, so nothing here is checked")
const minimum = await readFile(join(import.meta.dirname, "../../../packages/conformance/mutated-zugferd/zugferd-minimum-02-value-none.cii.xml"), "utf8")
const minimumWith = (change: (raw: Raw) => void) => {
  const raw = structuredClone(manifest) as unknown as Raw
  change(raw)
  return createValidator({ rules: verifiedRules({ ...shipped, manifest: async () => raw as unknown as Manifest }, shipped.file) }).validate(minimum)
}
assert.equal((await minimumWith(() => {})).ruleSet?.id, "zugferd-minimum")
for (const [name, change] of Object.entries(newer))
  await assert.rejects(minimumWith((raw) => change(raw.publisherRuleSets.find((r) => r.id === "zugferd-minimum")!)), (e) => e instanceof RuleFileError && e.message === OUTDATED, `publisher: ${name}`)
await assert.rejects(minimumWith((raw) => (raw.publisherRuleSets = {} as never)), RuleFileError)
// The validator itself also refuses a kind it does not know.
await assert.rejects(createValidator({ rules: changed(newer["unknown step kind"]) }).validate(invalid), RuleFileError)
// More rule sets, sources or files are no problem.
const more = { ...shipped, manifest: async () => ({ ...manifest, comment: "new", ruleSets: [...manifest.ruleSets, { ...manifest.ruleSets[0]!, id: "another" }] }) }
assert.equal((await createValidator({ rules: verifiedRules(more, more.file) }).validate(invalid)).valid, false)

// A part of the validator's own code that does not arrive is no fault of the file.
assert.deepEqual(describeError(Object.assign(new Error("Failed to load chunk"), { name: "ChunkLoadError" })), { kind: "start" })
const kindFor = (rules: RuleSource) => createValidator({ rules }).validate(valid).then(() => "ok", (e) => describeError(e).kind)
const old = changed(newer["unknown step kind"])
assert.equal(await kindFor(verifiedRules(old, old.file)), "outdated")
assert.equal(await kindFor({ ...shipped, manifest: () => Promise.reject(new Error("503")) }), "rules")
assert.equal(describeError(new Error("unexpected")).kind, "other")

// On a page without a secure connection, browsers leave out crypto.subtle.
assert.ok(canVerify())
const { crypto } = globalThis
for (const value of [{}, undefined]) {
  Object.defineProperty(globalThis, "crypto", { value, configurable: true })
  assert.equal(canVerify(), false)
}
Object.defineProperty(globalThis, "crypto", { value: crypto, configurable: true })
console.log("Rule files: ok")

// --- Stopping a worker ------------------------------------------------------------------------

{
  const posted: unknown[] = []
  let terminated = false
  class FakeWorker {
    onmessage?: (e: { data: unknown }) => void
    onerror?: () => void
    postMessage(message: unknown) {
      assert.ok(!terminated, "sent something to a stopped worker")
      posted.push(message)
    }
    terminate() {
      terminated = true
    }
  }
  let worker!: FakeWorker
  Object.assign(globalThis, { Worker: class extends FakeWorker { constructor() { super(); worker = this } } })
  const kindOf = async (response: Promise<Response>) => {
    const r = await soon(response)
    return r.ok ? "ok" : r.error.kind
  }

  // Both a request that was sent and those after the end are answered.
  const running = startValidator()
  worker.onmessage!({ data: { ready: true } })
  const sent = running.call({ kind: "ruleSets" })
  await tick()
  assert.equal(posted.length, 1)
  running.stop()
  assert.equal(await kindOf(sent), "cancelled")
  assert.equal(await kindOf(running.call({ kind: "ruleSets" })), "cancelled")
  worker.onmessage!({ data: { id: 1, ok: true } }) // too late

  // Stopped before it was ready, and in the same moment as it became ready.
  for (const isReady of [false, true]) {
    terminated = false
    const starting = startValidator()
    const waiting = [starting.call({ kind: "ruleSets" }), starting.call({ kind: "ruleSets" })]
    if (isReady) worker.onmessage!({ data: { ready: true } })
    starting.stop()
    worker.onmessage!({ data: { ready: true } })
    assert.deepEqual(await Promise.all(waiting.map(kindOf)), ["cancelled", "cancelled"])
    await tick()
  }
  assert.equal(posted.length, 1)

  // The case of the home page: one request fails, another is still running, and the next one starts a new worker.
  terminated = false
  const renewed = renewing(startValidator)
  const old = worker
  old.onmessage!({ data: { ready: true } })
  const [failing, stuck] = [renewed.call({ kind: "ruleSets" }), renewed.call({ kind: "ruleSets" })]
  await tick()
  old.onmessage!({ data: { id: 1, ok: false, error: { kind: "rules", message: "" } } })
  assert.equal(await kindOf(failing), "rules")
  const again = renewed.call({ kind: "ruleSets" })
  assert.equal(await kindOf(stuck), "cancelled")
  assert.ok(terminated && worker !== old)
  terminated = false // the new one runs
  worker.onmessage!({ data: { ready: true } })
  await tick()
  worker.onmessage!({ data: { id: 1, ok: true } })
  assert.equal(await kindOf(again), "ok")
}
console.log("Stopping a worker: ok")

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
