# Examples

| Example | What it shows |
| --- | --- |
| [`node`](node) | Create an invoice as a ZUGFeRD PDF, and check and read a folder of received invoices |
| [`browser`](browser) | A page that checks invoices in a Web Worker, so they never leave the device (Vite) |
| [`docker`](docker) | An app that uses the beleglint server over HTTP, with Docker Compose. The same works from PHP, Python, Java and others |
| [`cloudflare-worker`](cloudflare-worker) | Check posted invoices in a Cloudflare Worker |

CI runs all of them. They use beleglint from this repository, so build it once first:

```sh
pnpm install
pnpm --filter beleglint build
```

`docker` does not need this. To use an example outside of this repository, copy its directory and replace `workspace:*` in its
`package.json` with the current version of [`beleglint`](https://www.npmjs.com/package/beleglint) and
[`@beleglint/rules`](https://www.npmjs.com/package/@beleglint/rules).
The tests use sample invoices of this repository and run only in it.
