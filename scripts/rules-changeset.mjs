// node scripts/rules-changeset.mjs <manifest.json before> <manifest.json after>
// Writes the changeset for new official rules (upstream-watch.yml), because without one they would never be released.
// Nothing if the rule files are the same, for example because only the test invoices are new.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"

const NAMES = {
  "ConnectingEurope/eInvoicing-EN16931": (version) => `the EN 16931 rules ${version}`,
  "itplr-kosit/xrechnung-schematron": (version) => `the XRechnung rules ${version}`,
  "itplr-kosit/validator-configuration-xrechnung": (version) => `the KoSIT configuration for XRechnung of ${version}`,
  "LandrixSoftware/validator-configuration-zugferd": (version) => `the rules of ZUGFeRD ${version}`,
}

const [before, after] = process.argv.slice(2).map((path) => JSON.parse(readFileSync(path, "utf8")))
if (!after) throw new Error("Usage: rules-changeset.mjs <manifest.json before> <manifest.json after>")

const filesOf = ({ files }) => files.map(({ path, sha256 }) => `${sha256} ${path}`).sort().join("\n")
if (filesOf(before) === filesOf(after)) console.log("The rule files are the same: no changeset.")
else {
  const known = new Set(before.sources.map(({ repo, tag }) => `${repo}@${tag}`))
  const added = after.sources.filter(({ repo, tag }) => NAMES[repo] && !known.has(`${repo}@${tag}`)).map(({ repo, version }) => NAMES[repo](version))
  const list = added.length ? new Intl.ListFormat("en").format(added) : "the latest official rule files"
  // The same name for the same rules, and another one for the next update, also if this one is not released yet.
  const file = `.changeset/official-rules-${createHash("sha256").update(filesOf(after)).digest("hex").slice(0, 8)}.md`
  writeFileSync(file, `---\n"@beleglint/rules": patch\n---\n\n**New official rules.** Invoices are now checked with ${list}.\n`)
  console.log(file)
}
