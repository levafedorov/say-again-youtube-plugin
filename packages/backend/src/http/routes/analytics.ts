// The analytics ingest routes (DD §5.3, DD-32): `POST /a/e` and `POST /a/uninstall`.
//
// ############################################################################
// #  NEVER LOG THE REQUEST BODY ON THESE ROUTES — not while debugging, not    #
// #  temporarily, not behind a flag.                                          #
// #                                                                           #
// #  The entire design turns on user content never reaching a store it was    #
// #  not scrubbed for. A body-logging middleware added later for convenience  #
// #  would defeat it silently and completely: whatever a client sent would    #
// #  land in Cloud Run's logs BEFORE the allowlist ran, under a different     #
// #  retention policy, with nothing between. If a payload has to be inspected #
// #  to diagnose something, log the SHAPE — counts, event names, status codes #
// #  — never the values.                                                      #
// ############################################################################
//
// HTTP layer only: validate the envelope with the shared Zod schema, delegate, answer.
// The allowlist and the environment stamp live in the service (DD §5.1).
//
// Unauthenticated by design. The route carries no account data, and requiring a token
// would attach an identity to the one thing built not to have one. Its guards are the
// ones that do not need identity: the shared 16 KB body cap, `ANALYTICS_MAX_BATCH` on
// the events array, the closed event-name union and the allowlist (an unknown name or
// property is dropped rather than stored), the `INSTALL_ID_RE` check, and the existing
// per-IP limiter.
import { Hono } from 'hono'
import {
  AnalyticsIngestRequestSchema,
  UninstallRequestSchema,
} from '@say-again/shared'
import type { AnalyticsService } from '../../services/analytics-service.js'
import type { RateLimiter, RateLimitPolicy } from '../middleware/rate-limit.js'
import type { MiddlewareHandler } from 'hono'

// One drain per worker wake plus a one-minute retry alarm is the busy case for a real
// user, so this is generous by an order of magnitude and still bounds a flood. Over the
// limit the shared limiter throws `rate_limited` → 429, which the client treats as
// TRANSIENT and retries later — unlike a 4xx, which it treats as a verdict and drops.
export const ANALYTICS_RATE_LIMIT: RateLimitPolicy = { limit: 60, windowMs: 60_000 }

// An uninstall happens once per install, ever. Anything beyond a handful a minute from
// one address is not a person removing an extension.
export const UNINSTALL_RATE_LIMIT: RateLimitPolicy = { limit: 10, windowMs: 60_000 }

export function createAnalyticsRoute(
  service: AnalyticsService,
  rateLimit?: RateLimiter,
): Hono {
  const route = new Hono()

  const passthrough: MiddlewareHandler = async (_c, next) => { await next() }
  const ingestLimit: MiddlewareHandler = rateLimit
    ? rateLimit.middleware('analytics', ANALYTICS_RATE_LIMIT)
    : passthrough
  const uninstallLimit: MiddlewareHandler = rateLimit
    ? rateLimit.middleware('analytics-uninstall', UNINSTALL_RATE_LIMIT)
    : passthrough

  /**
   * `204` in EVERY case the handler can produce: on success, when the key is absent,
   * when PostHog rejects or times out, when the body is malformed, and when an event
   * name is one this server has never heard of.
   *
   * Two different clients depend on that. A client built before analytics was
   * configured must not learn that it is now configured; and an older client must not
   * start erroring because the server moved on. So a 204 is a statement about THIS request
   * having been taken, not a promise that it was forwarded, and the only non-204 a caller
   * can provoke is a 429 from the limiter or the 400 from the shared body cap — both of
   * which are abuse controls, not outcomes of the analytics decision. (Delivery itself is
   * lossy and AT-LEAST-once, de-duplicated at the vendor on each event's uuid — SRS §4.19,
   * DD-32. An earlier note here called it "at-most-once", which named the 204 contract and
   * not the wire; corrected 2026-08-03.)
   */
  route.post('/e', ingestLimit, async (c) => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.body(null, 204)
    }

    const parsed = AnalyticsIngestRequestSchema.safeParse(raw)
    if (!parsed.success) return c.body(null, 204)

    // Awaited before answering: CPU is not guaranteed after a Cloud Run response
    // returns, so a fire-and-forget forward would be dropped exactly as often as it
    // was convenient (DD-32).
    await service.ingest(parsed.data.install_id, parsed.data.events)

    return c.body(null, 204)
  })

  /**
   * The uninstall answer. `reason` is a closed enum in `shared/` and `install_id` must
   * match `INSTALL_ID_RE` — and that is the entire body. There is no free-text field
   * anywhere on this route, which is what makes it structurally unable to receive a
   * leak rather than merely unlikely to.
   *
   * Also 204 always: the person who sent it has already uninstalled the extension and
   * is looking at a thank-you page. There is no client left to act on an error.
   */
  route.post('/uninstall', uninstallLimit, async (c) => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.body(null, 204)
    }

    const parsed = UninstallRequestSchema.safeParse(raw)
    if (!parsed.success) return c.body(null, 204)

    await service.recordUninstall(parsed.data.install_id, parsed.data.reason)

    return c.body(null, 204)
  })

  return route
}
