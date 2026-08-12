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
//   - The client key is minted by OUR OWN EDGE, or it is one named bucket (DD-40).
//     THE CLAIM THAT USED TO STAND HERE — that trusting X-Forwarded-For's first hop
//     is "correct ONLY behind a trusted proxy that sets it" and therefore "fine for
//     the current deployment" — WAS FALSE, and believing it is why this hole sat open
//     for six weeks. Being behind a trusted proxy buys nothing here, because
//     Cloudflare APPENDS to X-Forwarded-For rather than replacing it and our edge
//     Worker copies inbound headers verbatim: the first entry, the one this file read,
//     was whatever the caller typed. One rotating string per request made every
//     request a brand-new client, so no policy in the service bound at all.
//   - So, with TRUSTED_CLIENT_IP_HEADER set: the key is that header's value and
//     NOTHING else — X-Forwarded-For is not consulted, not even as a fallback — and
//     the caller cannot supply it, because the Worker deletes any inbound copy before
//     setting its own (the Worker source and the three-step deploy order live in
//     docs/DELIVERY.md §2.1.1). A request arriving WITHOUT that header bypassed our
//     edge and shares the single DIRECT_CLIENT_KEY bucket, deliberately (DD-40).
//   - With the variable UNSET the keying is byte-for-byte what it always was. That is
//     the state local dev, the unit suite and the e2e harness are in — and it still
//     carries the spoofing hole described above. It is not safe; it is merely
//     unchanged, and it is tolerable only because nothing publicly reachable runs
//     that way.
//   - What this still does NOT do (DW-7's open remainder): it does not close the
//     Cloud Run `run.app` bypass — bypass traffic is throttled as one caller instead
//     of unthrottled as any caller it likes — and it does not help against a client
//     holding an IPv6 /64, who has 2^64 addresses without forging anything.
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

/**
 * The one bucket every request that bypassed our edge shares (DD-40).
 *
 * It is a constant, not a derived value, and that is the decision: the alternatives —
 * falling back to `x-forwarded-for` (the hole itself, one layer down) or to the socket
 * peer (which on Cloud Run is Google's front end, not the caller) — were both rejected
 * in DD-40. It cannot collide with a real key, because a real key is an IP address.
 */
export const DIRECT_CLIENT_KEY = 'direct'

/**
 * Derive the client identity to key counters by (DD-40). Exactly three branches:
 *
 * | `trustedHeader`      | that header on the request | key                                    |
 * |----------------------|----------------------------|----------------------------------------|
 * | absent/blank (unset) | —                          | today's: x-forwarded-for first hop → socket peer → 'unknown' |
 * | set                  | present, non-blank         | that value, trimmed. x-forwarded-for is NOT consulted |
 * | set                  | absent or blank            | {@link DIRECT_CLIENT_KEY}               |
 *
 * The name is trimmed and lower-cased here as well as in `config/env.ts`: header names
 * are case-insensitive, this function is exported and callable with a raw name, and the
 * cost of being correct on its own is one expression.
 */
export function getClientKey(c: Context, trustedHeader?: string): string {
  const trusted = trustedHeader?.trim().toLowerCase()
  if (trusted) {
    // Configured. Read that header and nothing else — a blank value counts as absent,
    // because Cloud Run and proxies both make an empty header easy to produce and an
    // empty-string key would silently be its own shared bucket.
    const minted = c.req.header(trusted)?.trim()
    return minted ? minted : DIRECT_CLIENT_KEY
  }

  // Unconfigured: exactly the pre-DD-40 behaviour, deliberately unchanged (DD-40 rule 1).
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

export function createRateLimiter(
  deps: { now?: () => number; trustedClientIpHeader?: string } = {},
): RateLimiter {
  const now = deps.now ?? (() => Date.now())
  // Read once, at construction: the switch is configuration, not a runtime guess
  // (DD-40). Omitted ⇒ the unconfigured branch, i.e. today's keying.
  const trustedClientIpHeader = deps.trustedClientIpHeader
  const store = new Map<string, WindowEntry>()

  return {
    middleware(bucket: string, policy: RateLimitPolicy): MiddlewareHandler {
      return async (c, next) => {
        const key = `${bucket}:${getClientKey(c, trustedClientIpHeader)}`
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
