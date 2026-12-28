# The hosted API

A Cloudflare Worker for `api.beleglint.com`: `POST /v1/validate` with the same requests and answers as the
[server](../server), without an account. **It is not online yet.**

```sh
curl --data-binary @invoice.xml https://api.beleglint.com/v1/validate
```

- 5 MB for each file and 30 requests a minute for each client (`src/limits.ts`, `wrangler.jsonc`). An IPv6 client is everything with
  the same first 64 bits.
- Cloudflare ends a request after 2 seconds of computing. That answer is not JSON.
- Nothing about an invoice is stored or logged.
- No rules for Peppol BIS Billing 3, and only `/v1/validate`. The server has the rest.

The code for checking and the error codes come from `apps/server/src`, and `scripts/assets.ts` makes `openapi.json` from the description of the
server. A new error or option there also appears here.

`pnpm --filter @beleglint/api dev` runs it locally, `test` checks it in Cloudflare's runtime. Both need `pnpm --filter beleglint build` first.

## Before it goes online

1. The Cloudflare account needs the Workers Paid plan: 10 ms of computing, as in the free one, are not enough. Set a budget alert.
2. The privacy policy of the website must cover files sent to the API.
3. `wrangler login`, then `pnpm --filter @beleglint/api run deploy`. This also creates the address `api.beleglint.com`.
4. Send files of 5 MB, several at once. An isolate has 128 MB for everything, which cannot be tested locally: a file of 5 MB
   took about 80 MB more than a small one. If Cloudflare refuses them, lower `MAX_BODY`.
5. Only then add the API to the documentation.
