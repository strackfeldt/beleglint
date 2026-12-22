---
"beleglint": minor
---

- **Much smaller install.** The main entry no longer installs `effect`; the few parts it uses are bundled. `effect` is now an optional peer dependency (4.2.1 or later). If you import `beleglint/effect`, install `effect` yourself.
- **Cloudflare Workers.** The package has a build for Workers, chosen automatically. Earlier versions failed to load there. See `examples/cloudflare-worker`.
- **Web Workers built with Next.js (Turbopack)** no longer fail with "window is not defined".
- `rulesFromUrl` takes a `fetch` option, for example for a static-assets binding.
- **Changed:** `rulesFromUrl` and `rulesFromMemory` from the main entry return a `RuleSource`, a plain object with two functions that return promises, instead of an Effect service. Passing the result to `createValidator` works as before. For the Effect API use `RuleFiles` from `beleglint/effect`, which gained `fromSource` and `fromPackage`.
