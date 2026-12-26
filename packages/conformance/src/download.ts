// Downloads the KoSIT validator, its configurations and the published ZUGFeRD files into .cache/, or checks
// those that are there, so that the comparison itself needs no network.
import { kositConfigs, loadManifest } from "./compare.ts"
import { kositConfigDir, validatorJar } from "./kosit.ts"
import { zugferdConfigDir } from "./zugferd.ts"

const manifest = loadManifest()
await validatorJar()
for (const config of kositConfigs(manifest)) await kositConfigDir(manifest.sources.find((s) => s.repo === "itplr-kosit/validator-configuration-xrechnung" && s.version === config)!.tag)
await zugferdConfigDir()
console.log("The programs and rules for the comparison are there, with the right checksums")
