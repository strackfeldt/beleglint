// Peppol BIS Billing 3. OpenPeppol's terms apply to its files, so beleglint
// has none of them and none of their texts: the caller supplies them, or asks for them to be loaded from
// OpenPeppol's own repository. Nothing here runs unless it is called.
//
// The rules come in two files. One is CEN's for EN 16931 and has the same rules as the file in @beleglint/rules
// (since 3.1.0 with other texts for UBL-SR-25 and UBL-SR-59); the other, PEPPOL-EN16931-UBL.sch, is the one needed here.
import { fun, having, isBytes, requireOptions } from "./arguments.ts"
import { publicError } from "./public-errors.ts"
import { IS_PEPPOL_BILLING, PEPPOL_RULE_SETS, PEPPOL_STEP } from "./unsupported.ts"
import { officialSteps } from "./official-steps.ts"
import type { CustomRuleSet, RuleSet, Syntax } from "./types.ts"

const REPOSITORY = "OpenPEPPOL/peppol-bis-invoice-3"
const FILE = "PEPPOL-EN16931-UBL.sch"
/** Far more than any version has, so that nothing else is read, hashed and compiled by mistake. */
export const MAX_BYTES = 5 * 1024 * 1024
const TOO_LARGE = `it is larger than ${MAX_BYTES / 1024 / 1024} MB, which no version of ${FILE} is`
const SCH = "http://purl.oclc.org/dsdl/schematron"

export interface PeppolVersion {
  readonly version: string
  /** Of the file at that tag. */
  readonly sha256: string
  /** "Mandatory to use from" in the release notes; a hotfix counts from the release it corrects. */
  readonly validFrom: string
  readonly releasedAt: string
  /** The EN 16931 rules published with it. */
  readonly en16931: string
}

/** The versions compared with a reference (packages/conformance/src/peppol.ts), oldest first. The tags in the repository are the same as the versions. */
export const PEPPOL_VERSIONS: ReadonlyArray<PeppolVersion> = [
  { version: "3.0.22", sha256: "f637444fab75a6da7e5004f94a6de8e71383ef5658dafe6c68925103b17ea148", validFrom: "2026-08-17", releasedAt: "2026-10-28", en16931: "1.3.16" },
  { version: "3.1.0", sha256: "6436303f7a2c1a4bf5eddd5c89fb0c60e2d563cd725f2ab12b2fd5ad98680ad6", validFrom: "2027-02-22", releasedAt: "2026-11-23", en16931: "1.3.17" },
]

const fail = (message: string, path = FILE): never => {
  throw publicError("RuleFileError", message, { path })
}

const sha256 = async (bytes: Uint8Array): Promise<string> => {
  if (!globalThis.crypto?.subtle) throw new Error("the Web Crypto API is missing; in browsers it needs a page served over https")
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>))
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("")
}

/** Whether a file is that version, unchanged. */
export const isVersion = async (version: PeppolVersion, bytes: Uint8Array): Promise<boolean> => (await sha256(bytes)) === version.sha256

const isOlder = (a: string, b: string) => {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)]
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i]! < y[i]!
}

interface Rules extends Omit<PeppolVersion, "sha256" | "en16931"> {
  readonly text: string
  readonly en16931?: string
  /** What the title says about a file that is not OpenPeppol's, as far as beleglint knows. */
  readonly note?: string
}

const MODIFIED = "-modified"
const UNVERIFIED = "-unverified"
const stated = (version: string) => version.replace(/-(?:modified|unverified)$/, "")

/** Which version a file is. Only an unchanged file is called by the version it states; any other gets a suffix that no release has. */
const identify = async (file: string | Uint8Array): Promise<Rules> => {
  if (typeof file !== "string" && !isBytes(file)) return fail("the Peppol rules must be given as text or bytes")
  // A text has at least as many bytes as units, so a huge one is not encoded.
  if (file.length > MAX_BYTES || (typeof file === "string" && new TextEncoder().encode(file).length > MAX_BYTES)) return fail(`this cannot be the Peppol rules: ${TOO_LARGE}`)
  // Git and editors may have changed the line ends, or added a byte order mark.
  const text = (typeof file === "string" ? file.replace(/^\ufeff/, "") : new TextDecoder().decode(file)).replace(/\r\n/g, "\n")
  const isSchematron = text.includes(`"${SCH}"`)
  if (isSchematron && text.includes("PEPPOL-EN16931-") && text.includes("CrossIndustryInvoice:100") && !text.includes("ubl:schema:xsd:Invoice-2"))
    return fail(`these are the Peppol rules for CII. beleglint checks Peppol invoices only in UBL and needs ${FILE}`)
  if (!isSchematron || !text.includes('"PEPPOL-EN16931-R004"') || !text.includes("urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"))
    return fail(`this is not OpenPeppol's file ${FILE}. beleglint needs only that one, for UBL; the EN 16931 rules are included`)
  if (!/<\/(?:[\w.-]+:)?schema\s*>/.test(text)) return fail(`the file ${FILE} is incomplete: its end is missing`)
  const hash = await sha256(new TextEncoder().encode(text))
  const same = PEPPOL_VERSIONS.find((v) => v.sha256 === hash)
  if (same) return { ...same, text }
  const version = /Last update:[^\n]*?(\d+\.\d+\.\d+)/.exec(text)?.[1]
  const changed = PEPPOL_VERSIONS.find((v) => v.version === version)
  if (changed) return { ...changed, version: `${version}${MODIFIED}`, text, note: "modified, not the rules as OpenPeppol published them" }
  const oldest = PEPPOL_VERSIONS[0]!.version
  if (version && isOlder(version, oldest)) return fail(`these are the Peppol rules ${version}, which have been replaced. beleglint supports ${oldest} and later`)
  // Perhaps newer than this version of beleglint: it runs with the newest EN 16931 rules, whatever the invoice date.
  return { version: `${version ?? "unknown"}${UNVERIFIED}`, validFrom: "0000-01-01", releasedAt: "0000-01-01", text, note: "a file that beleglint does not know" }
}

const ruleSetFor = (rules: Rules, syntax: Syntax & `ubl-${string}`, root: "Invoice" | "CreditNote"): CustomRuleSet => {
  const file = `peppol/${rules.version}/${FILE}`
  const ruleSet: RuleSet = {
    id: `${PEPPOL_RULE_SETS}${syntax}`,
    version: rules.version,
    title: `Peppol BIS Billing 3.0 (UBL ${root === "Invoice" ? "Invoice" : "Credit Note"})${rules.note ? ` — ${rules.note}` : ""}`,
    syntax,
    match: {
      xpath: `/doc:${root}[cbc:CustomizationID[${IS_PEPPOL_BILLING}]]`,
      namespaces: { doc: `urn:oasis:names:specification:ubl:schema:xsd:${root}-2`, cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" },
    },
    spec: `peppol-bis-billing-${rules.version}`,
    validFrom: rules.validFrom,
    releasedAt: rules.releasedAt,
    steps: [officialSteps(`en16931-${syntax}`, rules.en16931), { kind: "schematron", name: PEPPOL_STEP, file, includes: [] }],
    severityOverrides: {},
    origin: { kind: "publisher", name: "OpenPeppol" },
    kositComparable: false,
  }
  return { ruleSet, files: { [file]: rules.text } }
}

/**
 * Rule sets for Peppol BIS Billing 3, for `customRuleSets` of a validator. Pass the content of
 * OpenPeppol's file `PEPPOL-EN16931-UBL.sch`, or of several versions of it; the invoice date then
 * decides which one is used. Rejects with a `RuleFileError` if it is a different file.
 */
export const peppolRules = async (files: string | Uint8Array | ReadonlyArray<string | Uint8Array>): Promise<CustomRuleSet[]> => {
  if (typeof files !== "string" && !isBytes(files) && !Array.isArray(files))
    throw new TypeError(`peppolRules needs the content of ${FILE} as text or bytes, or an array of several.${typeof (files as { then?: unknown } | undefined)?.then === "function" ? " Await it first." : ""}`)
  const list = (Array.isArray(files) ? files : [files]) as ReadonlyArray<string | Uint8Array>
  if (list.length === 0) fail(`no file given; pass the content of OpenPeppol's ${FILE}`)
  const versions = new Map<string, Rules>()
  for (const rules of await Promise.all(list.map(identify))) {
    const other = versions.get(rules.version)
    if (other && other.text !== rules.text) fail(`there are two different files for the Peppol rules ${rules.version}; pass only one`)
    versions.set(rules.version, rules)
  }
  const all = [...versions.values()]
  const unknown = all.find((r) => r.version.endsWith(UNVERIFIED))
  if (unknown && all.length > 1) fail(`this version of beleglint does not know from when the Peppol rules ${stated(unknown.version)} apply. Pass only that file, or update beleglint`)
  const twice = all.find((r) => versions.has(`${r.version}${MODIFIED}`))
  if (twice) fail(`there are two different files for the Peppol rules ${twice.version}; pass only one`)
  return all.flatMap((rules) => [ruleSetFor(rules, "ubl-invoice", "Invoice"), ruleSetFor(rules, "ubl-creditnote", "CreditNote")])
}

export interface LoadPeppolRulesOptions {
  /** Used instead of the global `fetch`. */
  readonly fetch?: (url: URL, init: { readonly signal: AbortSignal; readonly redirect: "error" }) => Promise<globalThis.Response>
  /** To give up earlier. After 30 seconds it gives up anyway. */
  readonly signal?: AbortSignal
}

/** Waits no longer than until `signal`, also for what does not look at it. */
const until = async <A>(signal: AbortSignal, work: Promise<A>): Promise<A> => {
  let stop = () => {}
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener("abort", stop)
  })
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener("abort", stop)
  }
}

/** The body of a response, as long as it is not larger than the file can be. */
const readBody = async (res: globalThis.Response, signal: AbortSignal): Promise<Uint8Array> => {
  if (Number(res.headers.get("content-length")) > MAX_BYTES) throw new Error(TOO_LARGE)
  if (!res.body) return new Uint8Array()
  const parts: Uint8Array[] = []
  let length = 0
  const reader = res.body.getReader()
  try {
    for (let r = await until(signal, reader.read()); !r.done; r = await until(signal, reader.read())) {
      parts.push(r.value)
      length += r.value.length
      if (length > MAX_BYTES) throw new Error(TOO_LARGE)
    }
  } catch (e) {
    // Not waited for: a body that does not end may not end now either.
    reader.cancel().catch(() => {})
    throw e
  }
  const bytes = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return bytes
}

const TIMEOUT = 30_000

const loadFile = async (wanted: PeppolVersion, signal: AbortSignal, load: NonNullable<LoadPeppolRulesOptions["fetch"]>): Promise<Uint8Array> => {
  const { version } = wanted
  const url = new URL(`https://raw.githubusercontent.com/${REPOSITORY}/${version}/rules/sch/${FILE}`)
  let bytes: Uint8Array
  let request: Promise<globalThis.Response> | undefined
  try {
    if (signal.aborted) throw signal.reason
    // The address is fixed and leads to the file itself, so nothing else is asked.
    request = load(url, { signal, redirect: "error" })
    const res = await until(signal, request)
    if (res.redirected) throw new Error("the address leads to another one")
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    bytes = await readBody(res, signal)
  } catch (e) {
    // What is still to come is of no use. Not waited for, as it may never end; readBody has ended what it began.
    request?.then((res) => res.body?.cancel()).catch(() => {})
    const reason = e instanceof Error ? (e.cause instanceof Error && e.cause.message ? e.cause.message : e.message) : String(e)
    return fail(`could not download the Peppol rules ${version} from ${url.host}: ${reason}. Check the network connection, or get the file ${FILE} from OpenPeppol yourself`, url.href)
  }
  if (!(await isVersion(wanted, bytes))) return fail(`the downloaded Peppol rules ${version} have another checksum than the file that beleglint was tested with, so they are not used. Something on the way may have changed them; if it stays like this, update beleglint`, url.href)
  return bytes
}

/** Loads versions from OpenPeppol's repository, from fixed tags: all of them with the right checksums, or none. */
export const loadPeppolFiles = async (versions: ReadonlyArray<PeppolVersion>, options: LoadPeppolRulesOptions = {}): Promise<Uint8Array[]> => {
  const { signal } = options
  // Not AbortSignal.any() and timeout(), which not every environment has.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`no answer within ${TIMEOUT / 1000} seconds`)), TIMEOUT)
  const stop = () => controller.abort(signal?.reason)
  if (signal?.aborted) stop()
  else signal?.addEventListener("abort", stop)
  try {
    return await Promise.all(versions.map((v) => loadFile(v, controller.signal, options.fetch ?? ((url, init) => fetch(url, init)))))
  } catch (e) {
    controller.abort(e) // one that failed ends the others
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", stop)
  }
}

/**
 * Loads the rules from OpenPeppol's repository on GitHub, each time it is called, and returns them
 * like `peppolRules`. Only versions tested with this version of beleglint are loaded, and their
 * checksums are compared. Rejects with a `RuleFileError` if that fails.
 */
export const loadPeppolRules = async (options: LoadPeppolRulesOptions = {}): Promise<CustomRuleSet[]> => {
  requireOptions("loadPeppolRules", options, { fetch: fun, signal: having("an AbortSignal", { addEventListener: fun }) })
  return peppolRules(await loadPeppolFiles(PEPPOL_VERSIONS, options))
}
