/** Bytes of a request. An isolate has 128 MB for everything, and an invoice needs several times its size. */
export const MAX_BODY = 5 * 1024 * 1024
/** For each client. The same as in wrangler.jsonc. */
export const PER_MINUTE = 30
