/** Bytes of a request. An isolate has 128 MB for everything, and an invoice needs several times its size. */
export const MAX_BODY = 5 * 1024 * 1024
/** For each client. The same as in wrangler.jsonc. */
export const PER_MINUTE = 30
/** https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/ */
export const RATE_LIMIT_POLICY = `per-client;q=${PER_MINUTE};w=60`
/** Only for a refused request: Cloudflare does not say how many are left before that. */
export const RATE_LIMIT_REACHED = "per-client;a=0;w=60"
