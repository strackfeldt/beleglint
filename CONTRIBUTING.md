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
| `apps/api` | — | the hosted API, a Cloudflare Worker with the server's `/v1/validate` |
| `examples` | — | beleglint in Node, the browser, Docker Compose and a Cloudflare Worker, tested in CI |

## Set up

```sh
pnpm install
pnpm --filter beleglint test
pnpm --filter beleglint build                            # needed by the apps and the examples
pnpm --filter beleglint test:package                     # install the packed package like a user
pnpm --filter @beleglint/docs dev                        # documentation on localhost:3000
pnpm --filter @beleglint/desktop dev                     # desktop app
node packages/rules/scripts/sync.ts --corpus             # test corpus
pnpm --filter @beleglint/perf perf                       # needs a build
cd packages/conformance && node --conditions=source src/cli.ts   # needs Java 21 for KoSIT
cd packages/conformance && node --conditions=source src/peppol.ts   # the same for Peppol, downloads its rules
```

## Checks in CI

The workflows `core`, `conformance`, `peppol` and `performance` only run if something other than the apps, the examples and the
texts changes, and `server` not for the rest of the website, the desktop app or the hosted API. Which files count is at the
top of each workflow in `.github/workflows`. `package` always runs. If a test in `packages` starts to read a file from
somewhere else, add that file to the workflow's `paths`, or a change to it will not be tested.

## Performance

CI measures a pull request against its base, and `main` against the last release, in turns on the same machine. The
check fails if validation has clearly become more than 10 % slower. To see it here, build the older version elsewhere and
run `pnpm --filter @beleglint/perf perf --alone --before <its packages/core/dist/index.js>`.

If a change is worth being slower, say why in the pull request, add the label `accept-slower` and run the job again. It
then only reports the difference. On `main`, that holds until the next release. The limits stay as they are.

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

CI posts the numbers as a comment on the pull request. That both sides agree says little if neither got far, so the
numbers include how many documents of each group reached the schema and the rules in KoSIT. The gate `coverage` fails if a
group of [`gates.ts`](packages/conformance/src/gates.ts) is missing or never reaches the rules, or if the official samples are
not accepted. The gate `selection` looks at which rule set beleglint chooses when it has all of them, as users do.

- `src/cli.ts --unusual all` puts every unusual value in every place; without it, each place gets some by turns, and the
  ZUGFeRD profiles fewer still. These are about 85,000 documents, so run it in parts side by side, each with ports and
  results of its own: `KOSIT_BASE_PORT=8200 … --unusual all --filter unusual/ --part 1/4 --results results/1 --report-only`.
  Do that after changing how values are read, compared or calculated. CI does not.
- `src/characters.ts` compares for every Unicode character whether it is a digit, a letter and so on, and its upper and
  lower case, and where in a name XML allows it. It also writes the tables for that (`--write`). Run it with `--all`
  after changing how names are read (some minutes); CI leaves out most of the characters beyond U+FFFF.
- `src/expressions.ts` compares both XPath engines with Saxon, which KoSIT uses, on many small expressions. An engine
  may say that it cannot evaluate something, but must never give another result. Add an expression there when you
  change how something is calculated.

`src/unit-tests.ts` runs the unit tests that EN 16931 publishes for its rules; CI does that on every pull request.
`src/eu.ts` compares beleglint with the European Commission's
[conformance testing service](https://www.itb.ec.europa.eu/invoice/upload), weekly in CI, because it needs their server.
It sends only public samples and made-up invoices. Never send real ones, and do not call the result a certification.

KoSIT has no rules for the ZUGFeRD profiles. The same command compares them with the publisher's own compiled
rules, run with Saxon ([`zugferd.ts`](packages/conformance/src/zugferd.ts)); do not call that confirmed by KoSIT. Every rule of
these profiles must fail in some invoice, unless [`impossible.ts`](packages/conformance/src/impossible.ts) derives from the
XML Schema that it cannot. For a new rule that never fails, add an invoice to
[`zugferd-cases.ts`](packages/conformance/src/gen/zugferd-cases.ts).

OpenPeppol's terms apply to its rules. They and their texts must not get into the repository,
the packages, the documentation or test fixtures; tests in `packages/core` use made-up rules.
[`peppol.ts`](packages/conformance/src/peppol.ts) downloads the real ones into a cache that Git ignores and compares
them with OpenPeppol's unit tests and with SchXslt and Saxon. It also creates Peppol invoices, and breaks fields of the
input to see that the errors name them ([`peppol-fields.ts`](packages/conformance/src/peppol-fields.ts)). For a new version, add it to `PEPPOL_VERSIONS` in
[`peppol-rules.ts`](packages/core/src/peppol-rules.ts) and run the comparison, which says what else to change.

The rule files stay unmodified. Where KoSIT's build of a rule differs from the published file, beleglint
follows KoSIT; the few corrections are listed in [`errata.ts`](packages/core/src/schematron/errata.ts).

## Releases

Pull requests are squashed, and their titles are conventional commits; [AGENTS.md](AGENTS.md) has the types and scopes.

1. A pull request with a user-visible change includes a changeset. [AGENTS.md](AGENTS.md) says when and how; it applies to people too.
2. After the merge, `release.yml` opens or updates the pull request "chore: version packages" with the new versions and changelogs.
3. Merging that one releases everything in it. `release.yml` publishes the packages to npm, and `desktop-release.yml`
   builds the desktop app for Linux, Windows and macOS and publishes it on GitHub as `desktop-v<version>`. Both first run
   [all tests](.github/workflows/tests.yml) for that commit, which takes about 15 minutes, and publish nothing if one fails.

If a test failed only by chance, choose "Re-run failed jobs" in the Actions tab. Otherwise merge a fix with a changeset, and
the new "chore: version packages" after it.

If npm has a new version but its tag or GitHub release is missing, running the job again does not add them. Create the
release by hand, for the commit that was published: `gh release create "beleglint@<version>" --target <commit>`, or
`"@beleglint/rules@<version>"` for the rules, with the entry of that package's changelog as its text.

GitHub does not start workflows by itself for pull requests that a workflow opened, such as "chore: version packages" and
"fix(rules): sync upstream releases". Choose "Approve workflows to run" in them before merging.

`upstream-watch.yml` looks for new official rules every night and opens a pull request with them and their changeset. They
reach users like any other change: when a maintainer merges it and then the release.

The website explains each rule in its own words, so a changed rule can make a page wrong. The tests of the website therefore
fail until someone has read the texts of all new and changed rules. In `apps/docs`:

1. `pnpm run generate && node --conditions=source scripts/review-rules.ts` shows these rules, next to our texts.
2. Correct the texts in `src/lib` where necessary.
3. `node --conditions=source scripts/review-rules.ts --done <ID> …` notes that the texts fit again.

`scripts/rule-history.ts` writes what each release changed; the pages show it. For a rule that no longer exists, say in
`src/lib/rule-changes.ts` what applies instead. Its page stays, because older validators go on reporting it.

The pages about the Peppol rules have only our own words in [`peppol-help.ts`](apps/docs/src/lib/peppol-help.ts), and facts such as
the severity. For a new version in `PEPPOL_VERSIONS`, run `scripts/peppol-facts.ts` and `scripts/rule-history.ts` first.
`scripts/check-peppol.ts` downloads the rules and lets them confirm every example.

Installed desktop apps find the new release themselves. If building the app fails, re-run the failed
jobs of `desktop-release` in the Actions tab. A new run publishes nothing while changesets are waiting.

The macOS app is signed and notarized with the secrets listed in [`desktop-release.yml`](.github/workflows/desktop-release.yml).
macOS accepts an update only from the Apple team that signed the installed version, so another team's certificate would
make everyone install by hand once.

## Languages

The website is in English and German. Every guide in `apps/docs/content/docs` has a German version beside
it (`create.mdx`, `create.de.mdx`), and so do the texts of the rule pages, all in `apps/docs/src/lib`:

| File | Content |
| --- | --- |
| `rule-titles.ts`, `rule-titles.de.ts` | what is wrong when a business rule fires |
| `rule-help.ts` | what each business rule wants and how to fix the invoice, in both languages |
| `syntax-help.ts` | the same and the titles for the syntax rules, mostly built from the official test |
| `invoice-fields.ts` | the names of the fields and where they are in UBL and CII |
| `api-reference.de.ts` | the German for the descriptions in `openapi.json`, which come from `apps/server/src/openapi.ts` and `apps/api/scripts/openapi.ts` |

Write for someone who has to repair an invoice and does not know the standard. Change both languages;
`pnpm --filter @beleglint/docs test` fails if one is missing, for example for a new rule. The wrong and right XML on a rule
page comes from `apps/docs/scripts/rule-examples.ts`, and the same test has the validator confirm each example. Most are in UBL;
`examples-in-cii.ts` translates them into CII, and `examplesForCii` has those that need another mistake there.

The README of the npm package is `packages/core/README.md`: npm shows only that one.
