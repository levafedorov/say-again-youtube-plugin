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
//   - So, CONFIGURED (both variables, or neither — config/env.ts refuses half): the
//     key is the trusted header's value and NOTHING else — X-Forwarded-For is not
//     consulted, not even as a fallback — and it is read ONLY AFTER the shared secret
//     in EDGE_KEY_HEADER matches. Anything else — no secret, wrong secret, or a valid
//     secret with no identity header — is the single DIRECT_CLIENT_KEY bucket,
//     deliberately (DD-40). The Worker source and the three-step deploy order live in
//     docs/DELIVERY.md §2.1.1.
//   - WHY THE SECRET, stated plainly because this comment previously claimed the
//     outcome without the mechanism that produces it (review finding, 2026-08-12).
//     Deleting the inbound copy at the edge is not, on its own, enough: the Cloud Run
//     `run.app` URL is publicly reachable and NO WORKER SITS ON IT, so before the
//     secret existed a caller who pointed at that hostname and minted a fresh
//     x-sa-client-ip per request still got a fresh counter per request. The fix had
//     moved the hole one hostname to the left, not closed it. The secret is what makes
//     the claim below true rather than aspirational: a caller off the edge cannot
//     produce it, so their identity header is never read.
//   - With the variables UNSET the keying is byte-for-byte what it always was. That is
//     the state local dev, the unit suite and the e2e harness are in — and it still
//     carries the spoofing hole described above. It is not safe; it is merely unchanged.
//     AND IT IS THE STATE PRODUCTION IS IN RIGHT NOW. The clause that used to close this
//     bullet — "tolerable only because nothing publicly reachable runs that way" — was
//     false in the same shape as the sentence that let this hole sit for six weeks
//     (review finding, 2026-08-14). Step 1 of the deploy order in docs/DELIVERY.md
//     §2.1.1 ships this backend with BOTH variables unset, and that step's own "what is
//     broken" column says so: "Nothing new. Today's vulnerability, unchanged." Steps 2
//     and 3 — pasting the Worker into Cloudflare and setting the pair on Cloud Run — are
//     MANUAL and may follow days later. For that whole window the publicly reachable
//     production service runs unset, with the spoofing hole open. So: MERGING THIS
//     BRANCH DOES NOT CLOSE THE HOLE. Setting both variables on Cloud Run does.
//   - What this DOES stop: using the `run.app` URL to defeat the throttle. Every
//     request that did not come through our edge shares ONE counter, whatever headers
//     it carries.
//   - What this does NOT stop (DW-7's open remainder): the `run.app` URL is still
//     REACHABLE — closing that is an ingress question, not a limiter one — so a
//     bypassing caller can still spend the `direct` bucket, and anyone else who
//     bypasses shares in that. Nor does it help against everyone behind one NAT, or
//     against a client holding an IPv6 /64, who has 2^64 addresses without forging
//     anything.
import { createHash, timingSafeEqual } from 'node:crypto'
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
 * The header our edge proves itself with. Fixed NAME, secret VALUE — it is not
 * configurable because the name protects nothing: the switch is whether a matching value
 * arrives (DD-40). It is spelled identically here and in the Worker (`DELIVERY.md` §2.1.1).
 */
export const EDGE_KEY_HEADER = 'x-sa-edge-key'

/**
 * The configured edge contract: where the client identity is, and the secret that has to
 * match before it is believed.
 *
 * **One object, not two optional strings, deliberately** — it makes "a header without a
 * secret" unrepresentable in the type, which is the same guarantee `config/env.ts`
 * enforces at boot. There is no way to reach the trusting branch with authentication
 * accidentally left out.
 */
export interface TrustedEdge {
  header: string
  secret: string
}

/**
 * Compare a presented secret with ours without letting the comparison's DURATION say
 * how much of it was right.
 *
 * `===` on strings short-circuits at the first differing byte and at a length mismatch,
 * which in principle leaks the secret prefix by prefix to a caller who can time enough
 * requests. That attack is not realistic here — this is one comparison behind a network,
 * inside a limiter, against a 32-byte random value — but it costs one hash to remove and
 * the argument for skipping it would be longer than the code.
 *
 * Hashing first is what makes it work for UNEQUAL LENGTHS: `timingSafeEqual` throws when
 * its two buffers differ in size, so comparing the digests (always 32 bytes) instead of
 * the raw values keeps the length out of the answer too.
 */
function secretMatches(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}

/**
 * Derive the client identity to key counters by (DD-40). Exactly three branches, and the
 * two configured-and-rejected rows are ONE branch: the identity header is read only after
 * the secret has matched.
 *
 * | `trusted` | `x-sa-edge-key` on the request | the identity header on the request | key |
 * |-----------|--------------------------------|------------------------------------|-----|
 * | undefined | —                              | —                                  | today's: x-forwarded-for first hop → socket peer → 'unknown' |
 * | set       | matches `secret`               | present, non-blank                 | that value, trimmed. x-forwarded-for is NOT consulted at all |
 * | set       | matches `secret`               | absent or blank                    | {@link DIRECT_CLIENT_KEY} |
 * | set       | absent or wrong                | anything, incl. a self-minted one   | {@link DIRECT_CLIENT_KEY} |
 *
 * The name is trimmed and lower-cased here as well as in `config/env.ts`: header names
 * are case-insensitive, this function is exported and callable with a raw name, and the
 * cost of being correct on its own is one expression. Its LEGALITY, on the other hand, is
 * the loader's job and only the loader's — `c.req.header` throws on a name that is not an
 * HTTP token, so a name that got this far has already been refused at boot if it was bad.
 */
export function getClientKey(c: Context, trusted?: TrustedEdge): string {
  if (trusted) {
    // Configured. AUTHENTICATE FIRST: a request that cannot produce our edge's secret did
    // not come through our edge, and nothing it says about its own identity is read at
    // all. This is the branch that makes the publicly reachable `run.app` URL useless for
    // defeating the throttle rather than a way around it.
    const presented = c.req.header(EDGE_KEY_HEADER)
    if (!presented || !secretMatches(presented, trusted.secret)) return DIRECT_CLIENT_KEY

    // Our edge, so its identity header is the key and nothing else — a blank value counts
    // as absent, because Cloud Run and proxies both make an empty header easy to produce
    // and an empty-string key would silently be its own shared bucket.
    const minted = c.req.header(trusted.header.trim().toLowerCase())?.trim()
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
  deps: { now?: () => number; trusted?: TrustedEdge } = {},
): RateLimiter {
  const now = deps.now ?? (() => Date.now())
  // Read once, at construction: the switch is configuration, not a runtime guess
  // (DD-40). Omitted ⇒ the unconfigured branch, i.e. today's keying.
  const trusted = deps.trusted
  const store = new Map<string, WindowEntry>()

  return {
    middleware(bucket: string, policy: RateLimitPolicy): MiddlewareHandler {
      return async (c, next) => {
        const key = `${bucket}:${getClientKey(c, trusted)}`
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
