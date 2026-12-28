# beleglint in the browser

A page that checks XRechnung, ZUGFeRD and Factur-X files on the device of the visitor. It uses [Vite](https://vite.dev) and no framework.
[Build beleglint once](../README.md), then:

```sh
pnpm dev      # http://localhost:5173
pnpm build    # static files in dist/, for any web server
```

- [`scripts/copy-rules.mjs`](scripts/copy-rules.mjs) copies the official rule files to `public/rules`. The page loads only the ones that an invoice needs.
- [`src/validator.worker.ts`](src/validator.worker.ts) checks in a Web Worker, so the page stays usable meanwhile.
- [`src/main.ts`](src/main.ts) takes the file and shows the result.

`pnpm test` opens the built page in Chromium. Install it once with `pnpm exec playwright-core install chromium-headless-shell`.

More in the [guide for browsers](https://beleglint.com/docs/browser), also about a content security policy.
