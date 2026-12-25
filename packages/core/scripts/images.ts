// Writes dist/images: the shipped rule files in compiled form (see src/image/image.ts).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { imageName } from "../src/default-rules-node.ts"
import { imageFile } from "../src/image/image.ts"
import { createImages } from "../src/image/write.ts"
import { readManifest } from "../src/manifest.ts"

const rules = join(import.meta.dirname, "../../rules")
const out = join(import.meta.dirname, "../dist/images")
const { ruleSets } = readManifest(JSON.parse(readFileSync(join(rules, "manifest.json"), "utf8")))!
mkdirSync(out, { recursive: true })
for (const [path, image] of createImages(ruleSets, (p) => readFileSync(join(rules, "data", p)))) writeFileSync(join(out, imageName(path)), imageFile(image))
