// POST /webhooks/stripe (DD §5.3). PUBLIC route — there is NO session token; it
// authenticates by STRIPE SIGNATURE, not requireAuth. Mirrors translate.ts's
// public + rate-limited shape, but reads the RAW body (never c.req.json()) so the
// signature HMAC matches the exact bytes Stripe sent (AC7). Thin HTTP layer:
// verify → hand the typed event to the service → 200. All error mapping flows
// through the single onError seam (AC1 400 bad signature, AC5 503 transient).
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { validationFailed } from '../../services/errors.js'
import type { StripeWebhookVerifier } from '../../providers/stripe-webhook-verifier.js'
import type { SubscriptionService } from '../../services/subscription-service.js'
import type { RateLimiter, RateLimitPolicy } from '../middleware/rate-limit.js'
import type { MiddlewareHandler } from 'hono'

// Stripe retries with exponential backoff, so a real sender never needs a high
// rate; this bound only blunts abuse of the public path (the signature check is
// the real gate). Generous headroom for bursts of legitimate redeliveries.
export const STRIPE_WEBHOOK_RATE_LIMIT: RateLimitPolicy = { limit: 100, windowMs: 60_000 }

// This route is EXEMPT from app.ts's global 16 KB bodyLimit (real Stripe events —
// expanded subscription/checkout objects — routinely exceed it) and gets its own,
// still-bounded 1 MB cap (AC8). Without the exemption the global cap would reject
// large events pre-handler → non-2xx → Stripe redelivers forever, subscription
// never activates.
const MAX_WEBHOOK_BODY_BYTES = 1_048_576 // 1 MB

export function createStripeWebhookRoute(
  verifier: StripeWebhookVerifier,
  subscriptionService: SubscriptionService,
  rateLimit?: RateLimiter,
): Hono {
  const route = new Hono()

  const passthrough: MiddlewareHandler = async (_c, next) => { await next() }
  const rl: MiddlewareHandler = rateLimit
    ? rateLimit.middleware('webhooks-stripe', STRIPE_WEBHOOK_RATE_LIMIT)
    : passthrough

  const limit = bodyLimit({
    maxSize: MAX_WEBHOOK_BODY_BYTES,
    // Route through the same onError seam as everything else (a >1 MB body is a
    // bad request, not a signature we can verify).
    onError: () => {
      throw validationFailed('Request body is too large.')
    },
  })

  route.post('/', rl, limit, async (c) => {
    // Raw body + signature header ONLY — never c.req.json(): a JSON round-trip
    // re-serialises the bytes and breaks the HMAC (AC7).
    const raw = await c.req.text()
    const sig = c.req.header('stripe-signature') ?? null

    // Throws validationFailed → 400 on a bad/missing signature (AC1).
    const event = verifier.constructEvent(raw, sig)

    // Throws serviceUnavailable → 503 on a transient store failure (AC5, Stripe
    // redelivers). Handled/unhandled/no-user cases all resolve normally → 200.
    await subscriptionService.handleEvent(event)

    return c.json({ received: true })
  })

  return route
}
