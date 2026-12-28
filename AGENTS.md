# Working on beleglint

[CONTRIBUTING.md](CONTRIBUTING.md) has the packages, the commands and how conformance is tested. Read it first.

## Commits and pull requests

Pull requests are squashed: the title becomes the commit on `main`, the description its body. So **the title of a pull
request must be a [conventional commit](https://www.conventionalcommits.org)**, `type(scope): what changes`. Write the
commits on a branch the same way.

- Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `ci`, `build`, `chore`, `revert`. `feat`, `fix` and `perf` are for what
  users of a package, the app, the server or the website notice; `docs` is for guides and READMEs.
- Scopes, optional: `core`, `rules`, `desktop`, `server`, `website`, `conformance`. Leave the scope out if several fit.
- Start with a verb in the imperative, in lower case, without a full stop: `fix(core): read dates with a time zone`.
- Something that worked before stops working: `feat(core)!: …`, and say in the description what to do instead.

The type does not release anything. Versions and release notes come only from changesets:

## Releases

Everything is released through changesets: **a change without a changeset does not reach users.** At the end of
each task, decide whether it needs one, and commit it together with the change.

Add a changeset if someone who uses a released package, the desktop app or the server would notice the change:

| Change | Package | Bump |
| --- | --- | --- |
| Bug fix, different validation result, updated official rules, noticeably faster | the one that changed | `patch` |
| New feature, option, command, MCP tool or screen | the one that changed | `minor` |
| Something that worked before stops working or must be used differently | the one that changed | `minor` while the version is 0.x, then `major` |
| Website, tests, CI, examples, refactoring, wording in the repository | none | no changeset |

The packages are `beleglint` (`packages/core`), `@beleglint/rules` (`packages/rules`), `@beleglint/desktop`
(`apps/desktop`) and `@beleglint/server` (`apps/server`). A new version of a package also releases the packages
that depend on it, so a fix in `packages/core` reaches the desktop app and the server without a changeset for them.

Write `.changeset/<short-name>.md` by hand; `pnpm changeset` asks questions and needs a terminal:

```md
---
"beleglint": minor
---

**Short name of the feature.** What users can do now, or what no longer goes wrong, in their words.
```

- The text becomes the release notes. Describe the effect, not the code.
- One changeset for each change users would notice. Extend an unreleased one instead of adding a second for the same thing.
- Never edit a `version` or a `CHANGELOG.md`, create a tag or a GitHub release, or run `npm publish`. The workflows do that.
- Merging the "chore: version packages" pull request publishes to npm and updates installed apps, which cannot be undone.
  Merge it only if a maintainer asked for a release. When a large feature or an important fix is waiting in it, say so.
