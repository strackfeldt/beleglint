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
cd packages/conformance && node --conditions=source src/peppol.ts   # the same for Peppol, downloads its rules
```

## Conformance

`packages/conformance` runs beleglint and KoSIT validator 1.6.3 on the XRechnung test suite,
the EN 16931 examples, every sample retargeted to every KoSIT scenario, generated invoices,
coverage-guided mutants and random invoices written by `createInvoice` (which KoSIT must accept).
It compares per document: chosen scenario, XSD validity, per-step set of fired rules with their
level, and accept/reject. CI posts the numbers as a comment on every pull request.

KoSIT has no rules for the ZUGFeRD profiles. The same command compares them with the publisher's own compiled
rules, run with Saxon ([`zugferd.ts`](packages/conformance/src/zugferd.ts)); do not call that confirmed by KoSIT.

OpenPeppol does not allow its rules to be redistributed. They and their texts must not get into the repository,
the packages, the documentation or test fixtures; tests in `packages/core` use made-up rules.
[`peppol.ts`](packages/conformance/src/peppol.ts) downloads the real ones into a cache that Git ignores and compares
them with OpenPeppol's unit tests and with SchXslt and Saxon. For a new version, add it to `PEPPOL_VERSIONS` in
[`peppol-rules.ts`](packages/core/src/peppol-rules.ts) and run the comparison, which says what else to change.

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
