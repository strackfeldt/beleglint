// Settings come from environment variables; the guide (apps/docs/content/docs/server.mdx) lists them.
import { availableParallelism } from "node:os"

export interface Config {
  readonly host: string
  readonly port: number
  /** Largest request body in bytes. */
  readonly maxBody: number
  /** Largest answer in bytes. Reading an invoice of many tiny elements can give far more than was sent. */
  readonly maxAnswer: number
  /** How long one request may wait for a worker, and how long the worker may then take. */
  readonly timeoutMs: number
  /** How long a client may take to send a request, and to read the answer. */
  readonly transferMs: number
  /** How long the address and headers may take of that time. */
  readonly headersMs: number
  readonly workers: number
  /** JavaScript heap, and memory outside of it, of one worker. */
  readonly workerMemoryMb: number
  /** Directory with the rules of OpenPeppol. Without it, Peppol invoices cannot be checked. */
  readonly peppolRules: string | undefined
}

export class ConfigError extends Error {}

export const readConfig = (env: Readonly<Record<string, string | undefined>>): Config => {
  const number = (name: string, fallback: number, min: number, max: number) => {
    const text = env[name]
    if (text === undefined || text === "") return fallback
    const value = Number(text)
    if (!/^\d+$/.test(text) || value < min || value > max) throw new ConfigError(`${name} must be a whole number from ${min} to ${max}, not "${text}"`)
    return value
  }
  const transferMs = number("BELEGLINT_TRANSFER_SECONDS", 60, 1, 600) * 1000
  const maxBody = number("BELEGLINT_MAX_BODY_MB", 10, 1, 100) * 1024 * 1024
  return {
    host: env.BELEGLINT_HOST || "127.0.0.1",
    port: number("BELEGLINT_PORT", 8080, 0, 65535),
    maxBody,
    maxAnswer: maxBody * 5, // the longest report is three times as large as the invoice
    timeoutMs: number("BELEGLINT_TIMEOUT_SECONDS", 30, 1, 600) * 1000,
    transferMs,
    headersMs: Math.min(10_000, transferMs),
    workers: number("BELEGLINT_WORKERS", Math.min(4, availableParallelism()), 1, 256),
    workerMemoryMb: number("BELEGLINT_WORKER_MEMORY_MB", 512, 128, 8192),
    peppolRules: env.BELEGLINT_PEPPOL_RULES || undefined,
  }
}
