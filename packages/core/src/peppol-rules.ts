// Peppol BIS Billing 3. OpenPeppol's files may not be redistributed without its consent, so beleglint
// has none of them and none of their texts: the caller supplies them, or asks for them to be loaded from
// OpenPeppol's own repository. Nothing here runs unless it is called.
//
// The rules come in two files. One is CEN's for EN 16931, byte for byte the file in @beleglint/rules;
// the other, PEPPOL-EN16931-UBL.sch, is the one needed here.
import { publicError } from "./public-errors.ts"
import { PEPPOL_BILLING } from "./unsupported.ts"
import type { CustomRuleSet, RuleSet, Syntax } from "./types.ts"

const REPOSITORY = "OpenPEPPOL/peppol-bis-invoice-3"
const FILE = "PEPPOL-EN16931-UBL.sch"
const STEP = "Peppol BIS Billing 3.0"

interface Version {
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
export const PEPPOL_VERSIONS: ReadonlyArray<Version> = [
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

const isOlder = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) < 0

interface Rules extends Omit<Version, "sha256" | "en16931"> {
  readonly text: string
  readonly en16931?: string
  readonly known: boolean
}

/** Which version a file is. Only an unchanged file counts as the version it says it is. */
const identify = async (file: string | Uint8Array): Promise<Rules> => {
  // Git and editors may have changed the line ends.
  const text = (typeof file === "string" ? file : new TextDecoder().decode(file)).replace(/\r\n/g, "\n")
  if (!text.includes('"http://purl.oclc.org/dsdl/schematron"') || !text.includes('"PEPPOL-EN16931-R004"') || !text.includes("urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"))
    return fail(`this is not OpenPeppol's file ${FILE}. beleglint needs only that one, for UBL; the EN 16931 rules are included`)
  const hash = await sha256(new TextEncoder().encode(text))
  const same = PEPPOL_VERSIONS.find((v) => v.sha256 === hash)
  if (same) return { ...same, text, known: true }
  const stated = /Last update:[^\n]*?(\d+\.\d+\.\d+)/.exec(text)?.[1]
  const changed = PEPPOL_VERSIONS.find((v) => v.version === stated)
  if (changed) return { ...changed, version: `${stated}-modified`, text, known: true }
  const oldest = PEPPOL_VERSIONS[0]!.version
  if (stated && isOlder(stated, oldest)) return fail(`these are the Peppol rules ${stated}, which have been replaced. beleglint supports ${oldest} and later`)
  // Newer than this version of beleglint: it runs with the newest EN 16931 rules, whatever the invoice date.
  return { version: stated ?? "unknown", validFrom: "0000-01-01", releasedAt: "0000-01-01", text, known: false }
}

const ruleSetFor = (rules: Rules, syntax: Syntax & `ubl-${string}`, root: "Invoice" | "CreditNote"): CustomRuleSet => {
  const file = `peppol/${rules.version}/${FILE}`
  const ruleSet: RuleSet = {
    id: `peppol-bis-billing-${syntax}`,
    version: rules.version,
    title: `Peppol BIS Billing 3.0 (UBL ${root === "Invoice" ? "Invoice" : "Credit Note"})`,
    syntax,
    match: {
      xpath: `/doc:${root}[starts-with(normalize-space(cbc:CustomizationID), '${PEPPOL_BILLING}')]`,
      namespaces: { doc: `urn:oasis:names:specification:ubl:schema:xsd:${root}-2`, cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" },
    },
    spec: `peppol-bis-billing-${rules.version}`,
    validFrom: rules.validFrom,
    releasedAt: rules.releasedAt,
    steps: [{ kind: "schematron", name: STEP, file, includes: [] }],
    severityOverrides: {},
    origin: { kind: "publisher", name: "OpenPeppol" },
    kositComparable: false,
  }
  return { ruleSet, files: { [file]: rules.text }, after: { ruleSet: `en16931-${syntax}`, ...(rules.en16931 ? { version: rules.en16931 } : {}) } }
}

/**
 * Rule sets for Peppol BIS Billing 3, for `customRuleSets` of a validator. Pass the content of
 * OpenPeppol's file `PEPPOL-EN16931-UBL.sch`, or of several versions of it; the invoice date then
 * decides which one is used. Rejects with a `RuleFileError` if it is a different file.
 */
export const peppolRules = async (files: string | Uint8Array | ReadonlyArray<string | Uint8Array>): Promise<CustomRuleSet[]> => {
  const list = typeof files === "string" || files instanceof Uint8Array ? [files] : files
  if (list.length === 0) fail(`no file given; pass the content of OpenPeppol's ${FILE}`)
  const versions = new Map<string, Rules>()
  for (const rules of await Promise.all(list.map(identify))) {
    const other = versions.get(rules.version)
    if (other && other.text !== rules.text) fail(`there are two different files for the Peppol rules ${rules.version}; pass only one`)
    versions.set(rules.version, rules)
  }
  const all = [...versions.values()]
  const unknown = all.find((r) => !r.known)
  if (unknown && all.length > 1) fail(`this version of beleglint does not know from when the Peppol rules ${unknown.version} apply. Pass only that file, or update beleglint`)
  const pairs = all.filter((r) => !r.version.endsWith("-modified")).filter((r) => versions.has(`${r.version}-modified`))
  if (pairs[0]) fail(`there are two different files for the Peppol rules ${pairs[0].version}; pass only one`)
  return all.flatMap((rules) => [ruleSetFor(rules, "ubl-invoice", "Invoice"), ruleSetFor(rules, "ubl-creditnote", "CreditNote")])
}

export interface LoadPeppolRulesOptions {
  /** Used instead of the global `fetch`. */
  readonly fetch?: (url: URL, init: { readonly signal: AbortSignal }) => Promise<globalThis.Response>
  /** Default: give up after 30 seconds. */
  readonly signal?: AbortSignal
}

/** Loads one version from OpenPeppol's repository. */
export const loadPeppolFile = async ({ version, sha256: expected }: Version, options: LoadPeppolRulesOptions = {}): Promise<Uint8Array> => {
  const url = new URL(`https://raw.githubusercontent.com/${REPOSITORY}/${version}/rules/sch/${FILE}`)
  const init = { signal: options.signal ?? AbortSignal.timeout(30_000) }
  let bytes: Uint8Array
  try {
    const res = await (options.fetch ? options.fetch(url, init) : fetch(url, init))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    bytes = new Uint8Array(await res.arrayBuffer())
  } catch (e) {
    const reason = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
    return fail(`could not load the Peppol rules ${version} from OpenPeppol: ${reason}`, url.href)
  }
  if ((await sha256(bytes)) !== expected) return fail(`the Peppol rules ${version} from OpenPeppol are not the file that beleglint was tested with, so they are not used`, url.href)
  return bytes
}

/**
 * Loads the rules from OpenPeppol's repository on GitHub, each time it is called, and returns them
 * like `peppolRules`. Only versions tested with this version of beleglint are loaded, and their
 * checksums are compared. Rejects with a `RuleFileError` if that fails.
 */
export const loadPeppolRules = async (options: LoadPeppolRulesOptions = {}): Promise<CustomRuleSet[]> =>
  peppolRules(await Promise.all(PEPPOL_VERSIONS.map((v) => loadPeppolFile(v, options))))
