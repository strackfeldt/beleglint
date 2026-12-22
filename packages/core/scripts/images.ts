// Writes dist/images: the shipped rule files in compiled form (see src/image/image.ts).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { imageName } from "../src/default-rules-node.ts"
import { createImages } from "../src/image/write.ts"
import type { Manifest } from "../src/types.ts"

const rules = join(import.meta.dirname, "../../rules")
const out = join(import.meta.dirname, "../dist/images")
const { ruleSets } = JSON.parse(readFileSync(join(rules, "manifest.json"), "utf8")) as Manifest
mkdirSync(out, { recursive: true })
for (const [path, image] of createImages(ruleSets, (p) => readFileSync(join(rules, "data", p)))) writeFileSync(join(out, imageName(path)), JSON.stringify(image).replace(/[^\0-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")))
