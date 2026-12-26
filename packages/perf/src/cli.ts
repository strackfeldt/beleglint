// Performance tests: has beleglint become slower, and does it keep up with comparable packages?
//
//   node src/cli.ts [--alone] [--beleglint <path of another build's dist/index.js>] [--before <path of an older one's>]
//
// Needs a build (pnpm --filter beleglint build). Every number is the median of several processes, and whoever
// is compared takes turns, so that a slow phase of the machine hits all of them. A check is measured until it
// is clear whether it passes. If that is still unclear in the end, the difference is smaller than the noise,
// and the check passes; see decide.ts. Exit code 1 if any check fails:
//
//   before   beleglint does not take over 10 % longer than the older build. In CI, that is the base of a pull
//            request, and on main the last release. With ACCEPT_SLOWER=true, this is only reported: in CI, for a
//            pull request with the label `accept-slower`, and on main if one was merged since the release.
//   others   nor over 15 % longer than each of the other packages (not with --alone); `ratio` has exceptions.
//   limit    beleglint alone. Far above the usual time, because machines differ; the aim is to catch
//            what makes validation several times slower, such as an expression that cannot be compiled.
//   growth   the time per line of a large invoice compared with a smaller one, in the same process.
//
// The other packages are third-party code. Their processes get no environment variables, and Node's
// permission model denies them the network, writing files and starting programs.
import { execFile } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { promisify } from "node:util"
import { median, settling } from "./decide.ts"
import { invoice } from "./invoices.ts"
import { VALIDATORS, type Validator } from "./validators.ts"

interface Measure {
  readonly name: string
  readonly what: "first" | "small" | "large"
  readonly syntax: "ubl" | "cii"
  readonly lines: number
  /** Milliseconds. */
  readonly limit: number
  /** Allowed for beleglint's time divided by that of another package, instead of OTHERS. */
  readonly ratio?: Partial<Record<Validator, number>>
}

const MEASURES: ReadonlyArray<Measure> = [
  { name: "first validation, UBL", what: "first", syntax: "ubl", lines: 1, limit: 200 },
  { name: "first validation, CII", what: "first", syntax: "cii", lines: 1, limit: 200 },
  // Attestwire has rules of its own in JavaScript. beleglint evaluates the official ones, and once V8 has optimised
  // both, that takes about 15 % longer here. The time is spread over all rules, so there is no single thing to improve.
  { name: "1 line, UBL", what: "small", syntax: "ubl", lines: 1, limit: 3, ratio: { attestwire: 1.3 } },
  { name: "1 line, CII", what: "small", syntax: "cii", lines: 1, limit: 3 },
  { name: "1000 lines, UBL", what: "large", syntax: "ubl", lines: 1000, limit: 250 },
  { name: "1000 lines, CII", what: "large", syntax: "cii", lines: 1000, limit: 250 },
]
/** How many times as long as an older build, and as another package, a validation may take. */
const BEFORE = 1.1
const OTHERS = 1.15
const GROWTH = { from: 250, to: 2000, limit: 1.6 }
/** Processes per number: at first, then in total as long as a check is unclear. */
const ROUNDS = [9, 21, 45]

const args = process.argv.slice(2)
const alone = args.includes("--alone")
const pathOf = (option: string) => (args.includes(option) ? resolve(args[args.indexOf(option) + 1]!) : undefined)
const build = pathOf("--beleglint")
const before = pathOf("--before")
const acceptSlower = process.env.ACCEPT_SLOWER === "true"

const root = resolve(import.meta.dirname, "../../..")
const dir = mkdtempSync(join(tmpdir(), "beleglint-perf-"))
const run = async (validator: Validator, what: string, ...files: string[]): Promise<number[]> => {
  const permissions = ["--permission", ...[root, dir, ...[build, before].flatMap((b) => (b ? [resolve(b, "../../../..")] : []))].map((p) => `--allow-fs-read=${p}`)]
  const { stdout } = await promisify(execFile)(process.execPath, [...permissions, join(import.meta.dirname, "measure.ts"), validator, what, ...files], {
    env: validator === "beleglint" && build ? { BELEGLINT: build } : validator === "before" ? { BEFORE: before } : {},
    timeout: 180_000,
  }).catch((e) => {
    throw e.killed ? new Error(`${validator} took more than three minutes: ${what} ${files.map((f) => basename(f)).join(" ")}`) : e
  })
  const ms = stdout.trim().split(/\s+/).map(Number)
  if (ms.length !== (what === "growth" ? 2 : 1) || !ms.every((n) => Number.isFinite(n) && n > 0)) throw new Error(`${validator} ${what}: expected milliseconds, got ${JSON.stringify(stdout.slice(0, 200))}`)
  return ms
}
const file = async (syntax: "ubl" | "cii", lines: number) => {
  const path = join(dir, `${syntax}-${lines}.xml`)
  writeFileSync(path, await invoice(syntax, lines))
  return path
}
const show = (n: number) => n.toFixed(n < 10 ? 2 : 0)

interface Check {
  /** What is wrong if it fails. */
  readonly text: () => string
  /** For each round, how many times the allowed time it took. */
  readonly factors: ReadonlyArray<number>
  /** Who beleglint is compared with. */
  readonly other?: Validator
  /** Only reported if it fails. */
  readonly accepted?: boolean
}
const failures: string[] = []
const accepted: string[] = []
/** Measure until it is clear for all checks whether they pass, or as often as makes sense. */
const check = async (measure: (round: number, settled: ReadonlySet<Validator>) => Promise<void>, checks: () => ReadonlyArray<Check>) => {
  let round = 0
  const end = performance.now() + 90_000
  const look = settling()
  /** Nobody needs to be measured again once it is clear how they compare. */
  const settled = new Set<Validator>()
  /** By check, as it was when it failed. */
  const failed = new Map<number, Check & { readonly wrong: string }>()
  for (const rounds of ROUNDS) {
    while (round < rounds && (round === 0 || performance.now() < end)) await measure(round++, settled)
    const all = checks()
    const verdicts = look(all.map((c) => c.factors))
    verdicts.forEach((v, i) => v === "fails" && !failed.has(i) && failed.set(i, { ...all[i]!, wrong: all[i]!.text() }))
    if (!verdicts.includes("unclear")) break
    all.forEach(({ other }, i) => other && verdicts[i] !== "unclear" && settled.add(other))
  }
  for (const f of failed.values()) (f.accepted ? accepted : failures).push(f.wrong)
}

const validators = (Object.keys(VALIDATORS) as Validator[]).filter((v) => (v === "before" ? before : v === "beleglint" || !alone))
const others = validators.filter((v) => v !== "beleglint" && v !== "before")
try {
  console.log(`| ms | ${validators.join(" | ")} |\n|---|${validators.map(() => "---:|").join("")}`)
  for (const { name, what, syntax, lines, limit, ratio } of MEASURES) {
    const path = await file(syntax, lines)
    const ms = Object.fromEntries(validators.map((v) => [v, [] as number[]])) as Record<Validator, number[]>
    await check(
      async (round, settled) => {
        // Nobody is always first.
        for (const v of round % 2 ? validators.toReversed() : validators) {
          // One look is enough at a package that takes many times as long, but not at the build before:
          // there, a single slow measurement would hide that beleglint has become slower.
          if (settled.has(v) || (v !== "before" && round > 0 && ms[v][0]! > 5 * ms.beleglint[0]!)) continue
          ms[v].push((await run(v, what, path))[0]!)
        }
      },
      () => {
        const own = show(median(ms.beleglint))
        return [
          { text: () => `${name}: ${own} ms, limit ${limit} ms`, factors: ms.beleglint.map((n) => n / limit) },
          ...(before ? [{ other: "before" as const, text: () => `${name}: ${own} ms, before ${show(median(ms.before))} ms`, factors: ms.before.map((n, i) => ms.beleglint[i]! / n / BEFORE), accepted: acceptSlower }] : []),
          ...others.map((v) => ({ other: v, text: () => `${name}: ${own} ms, ${v} ${show(median(ms[v]))} ms`, factors: ms[v].map((n, i) => ms.beleglint[i]! / n / (ratio?.[v] ?? OTHERS)) })),
        ]
      },
    )
    console.log(`| ${name} | ${validators.map((v) => show(median(ms[v]))).join(" | ")} |`)
  }

  console.log(`\n| ms per line | ${GROWTH.from} lines | ${GROWTH.to} lines |\n|---|---:|---:|`)
  for (const syntax of ["ubl", "cii"] as const) {
    const paths = [await file(syntax, GROWTH.from), await file(syntax, GROWTH.to)]
    const smaller: number[] = []
    const larger: number[] = []
    await check(
      async () => {
        const [a, b] = (await run("beleglint", "growth", ...paths)) as [number, number]
        smaller.push(a / GROWTH.from)
        larger.push(b / GROWTH.to)
      },
      () => {
        const growth = larger.map((n, i) => n / smaller[i]!)
        const text = () => `${syntax.toUpperCase()}: a line of an invoice with ${GROWTH.to} lines takes ${median(growth).toFixed(1)} times as long as with ${GROWTH.from}, limit ${GROWTH.limit}`
        return [{ text, factors: growth.map((n) => n / GROWTH.limit) }]
      },
    )
    console.log(`| ${syntax.toUpperCase()} | ${median(smaller).toFixed(4)} | ${median(larger).toFixed(4)} |`)
  }
} catch (e) {
  failures.push((e as Error).message)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

if (accepted.length > 0) console.log(`\nSlower than before, which is accepted:\n${accepted.map((f) => `- ${f}`).join("\n")}`)
if (failures.length > 0) {
  console.error(`\nFailed:\n${failures.map((f) => `- ${f}`).join("\n")}`)
  process.exitCode = 1
} else console.log("\nAll checks passed.")
