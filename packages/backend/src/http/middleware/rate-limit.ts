// Per-IP fixed-window rate limiting for the PUBLIC routes (Epic 3 retro
// 2026-07-02 security audit). The auth + translate routes are unauthenticated, so
// without a throttle they are open to OTP/credential brute force, password-reset
// email spam, and paid-vendor cost amplification (/translate).
//
// Design (matches the project's DI + single-seam discipline):
//   - One in-memory store per limiter instance; `createRateLimiter()` in index.ts
//     owns it for the process lifetime. Injectable `now()` makes the window logic
//     unit-testable without real time.
//   - `middleware(bucket, policy)` derives a per-(bucket, client) counter, so one
//     limiter serves many routes with independent policies. Over the limit it
//     throws the shared `rate_limited` DomainError → the single onError seam maps
//     it to `429 { error: { code: 'rate_limited', message } }` (no bespoke
//     response, consistent with every other error).
//
// Scope + caveats (see the Epic 3 retro / deferred-work):
//   - In-memory + per-process: correct for the single Node service this project
//     deploys. A future multi-instance deploy needs a shared store (e.g. Redis).
//   - Client key trusts X-Forwarded-For when present (first hop). This is correct
//     ONLY behind a trusted proxy that sets it; a direct-to-Node deploy could see
//     a spoofed header. Documented as a hardening item — fine for the current
//     single-service-behind-host deployment.
import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { rateLimited } from '../../services/errors.js'

export interface RateLimitPolicy {
  limit: number
  windowMs: number
}

export interface RateLimiter {
  middleware(bucket: string, policy: RateLimitPolicy): MiddlewareHandler
}

interface WindowEntry {
  count: number
  resetAt: number
}

// Derive the client identity for keying. X-Forwarded-For (first hop) behind a
// trusted proxy; the socket peer otherwise; 'unknown' when neither is available
// (e.g. app.request in unit tests without a socket — all such calls share a key).
export function getClientKey(c: Context): string {
  const xff = c.req.header('x-forwarded-for')
  if (xff) {
    const first = xff.split(',')[0]?.trim()
    if (first) return first
  }
  try {
    const info = getConnInfo(c)
    if (info.remote.address) return info.remote.address
  } catch {
    // No connection info (unit test / non-node runtime) — fall through.
  }
  return 'unknown'
}

const MAX_TRACKED_KEYS = 10_000

export function createRateLimiter(deps: { now?: () => number } = {}): RateLimiter {
  const now = deps.now ?? (() => Date.now())
  const store = new Map<string, WindowEntry>()

  return {
    middleware(bucket: string, policy: RateLimitPolicy): MiddlewareHandler {
      return async (c, next) => {
        const key = `${bucket}:${getClientKey(c)}`
        const t = now()
        const entry = store.get(key)

        if (!entry || entry.resetAt <= t) {
          // Opportunistic prune so the store can't grow unbounded across many IPs.
          if (store.size > MAX_TRACKED_KEYS) {
            for (const [k, v] of store) {
              if (v.resetAt <= t) store.delete(k)
            }
          }
          store.set(key, { count: 1, resetAt: t + policy.windowMs })
        } else {
          entry.count += 1
          if (entry.count > policy.limit) {
            throw rateLimited()
          }
        }

        await next()
      }
    },
  }
}
