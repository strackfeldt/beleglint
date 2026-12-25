# Contributing

## Packages

| Path | npm | What |
| --- | --- | --- |
| `packages/core` | `beleglint` | engine, APIs (MIT) |
| `packages/rules` | `@beleglint/rules` | pinned upstream rule files + manifest (upstream licences) |
| `packages/conformance` | — | comparison with KoSIT, generators, fuzzing |
| `packages/perf` | — | performance tests, also against other validators |
| `apps/docs` | — | the website in English and German: invoice checker, documentation and rule reference |
| `apps/desktop` | — | the desktop app: check and create invoices, with a local MCP server |
| `apps/server` | — | the HTTP server and its container image; `action/` is the GitHub Action (`action.yml`) |
| `examples/cloudflare-worker` | — | beleglint in a Worker, tested in CI |

## Set up

```sh
pnpm install
pnpm --filter beleglint test
pnpm --filter beleglint build                            # needed by the apps and the example
pnpm --filter beleglint test:package                     # install the packed package like a user
pnpm --filter @beleglint/docs dev                        # documentation on localhost:3000
pnpm --filter @beleglint/desktop dev                     # desktop app
node packages/rules/scripts/sync.ts --corpus             # test corpus
pnpm --filter @beleglint/perf perf                       # needs a build
cd packages/conformance && node --conditions=source src/cli.ts   # needs Java 21 for KoSIT
```

## Conformance

`packages/conformance` runs beleglint and KoSIT validator 1.6.3 on the XRechnung test suite,
the EN 16931 examples, every sample retargeted to every KoSIT scenario, generated invoices,
coverage-guided mutants, invoices with unusual values (`src/gen/values.ts`: white space that XML does not
count as such, numbers with more digits than a JavaScript number holds, rare characters, impossible dates) and random
invoices written by `createInvoice` (which KoSIT must accept). It compares per document: chosen scenario,
whether it is well-formed, XSD validity, the Schematron steps that ran, which rules fired with which level and how
often, and accept/reject. It does not compare:

- the order of findings. beleglint sorts them by their place in the document, KoSIT lists them by group of rules.
- the texts and places of findings.
- why a step was aborted, only that both aborted it.

CI posts the numbers as a comment on every pull request. That both sides agree says little if neither got far, so the
numbers include how many documents of each group reached the schema and the rules in KoSIT. The gate `coverage` fails if a
group never reaches the rules, or if KoSIT does not accept the invoices that the files with odd XML are made from.

- `src/cli.ts --unusual 25` puts every unusual value in every place instead of some by turns (about three minutes).
- `src/characters.ts` compares for every Unicode character whether it is a digit, a letter and so on, and its upper and
  lower case, and where in a name XML allows it. It also writes the tables for that (`--write`). Run it with `--all`
  after changing how names are read (some minutes); CI leaves out most of the characters beyond U+FFFF.
- `src/expressions.ts` compares both XPath engines with Saxon, which KoSIT uses, on many small expressions. An engine
  may say that it cannot evaluate something, but must never give another result. Add an expression there when you
  change how something is calculated.

KoSIT has no rules for the ZUGFeRD profiles. The same command compares them with the publisher's own compiled
rules, run with Saxon ([`zugferd.ts`](packages/conformance/src/zugferd.ts)); do not call that confirmed by KoSIT.

The rule files stay unmodified. Where KoSIT's build of a rule differs from the published file, beleglint
follows KoSIT; the few corrections are listed in [`errata.ts`](packages/core/src/schematron/errata.ts).

## Releases

1. A pull request with a user-visible change includes a changeset. [AGENTS.md](AGENTS.md) says when and how; it applies to people too.
2. After the merge, `release.yml` opens or updates the pull request "Version packages" with the new versions and changelogs.
3. Merging that one releases everything in it. `release.yml` publishes the packages to npm, and `desktop-release.yml`
   builds the desktop app for Linux, Windows and macOS and publishes it on GitHub as `desktop-v<version>`.

Installed desktop apps find the new release themselves. If building the app fails, run `desktop-release` again
from the Actions tab.

## Languages

The website is in English and German. Every guide in `apps/docs/content/docs` has a German version beside
it (`create.mdx`, `create.de.mdx`), and every rule title in `apps/docs/src/lib/rule-titles.ts` has one in
`rule-titles.de.ts`. Change both; `pnpm --filter @beleglint/docs test` fails if one is missing.

The README of the npm package is `packages/core/README.md`: npm shows only that one.
