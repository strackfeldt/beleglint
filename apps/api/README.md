# The hosted API

A Cloudflare Worker for `api.beleglint.com`: `POST /v1/validate` with the same requests and answers as the
[server](../server), without an account. [Guide](https://beleglint.com/docs/api)

```sh
curl --data-binary @invoice.xml https://api.beleglint.com/v1/validate
```

- 5 MB for each file and 30 requests a minute for each client (`src/limits.ts`, `wrangler.jsonc`). An IPv6 client is everything with
  the same first 64 bits.
- Cloudflare ends a request after 2 seconds of computing. That answer is not JSON.
- Nothing about an invoice is stored or logged.
- No rules for Peppol BIS Billing 3, and only `/v1/validate`. The server has the rest.

The code for checking and the error codes come from `apps/server/src`, and `scripts/openapi.ts` makes `openapi.json` from the description of the
server. A new error or option there also appears here.

`pnpm --filter @beleglint/api dev` runs it locally, `test` checks it in Cloudflare's runtime. Both need `pnpm --filter beleglint build` first.

## Going online

Cloudflare builds and publishes every change on `main` to the paths below (Workers Builds). It does not wait for the checks
on GitHub, so its build command runs the tests of the API. These settings are only in the Cloudflare dashboard:

- root directory `apps/api`, build command `pnpm --filter beleglint build && pnpm --filter @beleglint/api test`, deploy command `npx wrangler deploy`
- build variable `NODE_VERSION=26`, no builds for other branches
- build watch paths: `apps/api/*`, `apps/server/src/*`, `packages/core/*`, `packages/rules/*`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`
- a configuration rule of the domain that turns off the Browser Integrity Check for `api.beleglint.com`: it answers Python's
  `urllib`, among others, with 403 and `error code: 1010`
- the Workers Paid plan: the free one does not allow `limits.cpu_ms` and has only 10 ms

After a change to the limits, try files of 5 MB on the real API, several at once: an isolate has 128 MB for everything, which
cannot be tested locally. The limits are also in the guide, and what happens to the data is in the privacy policy (`apps/docs/src/site/legal.tsx`).
