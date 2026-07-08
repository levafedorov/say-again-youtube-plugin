// /billing routes (Story 4.3). POST /portal mints a Stripe Customer Portal session
// for the authed caller and returns its one-time URL. Mirrors profile.ts / cards.ts:
// requireAuth-gated, userId from c.get('userId') — NEVER the body (AC8). The POST
// carries no meaningful body (an empty {}), so it is not parsed or trusted.
//
// This route WRITES NOTHING: cancellation flows back through 4.1's webhook. Thrown
// DomainErrors (notFound → 404, serviceUnavailable → 503) propagate to the single
// onError seam (http/error-handler.ts) — the handler builds no error responses.
import { Hono } from 'hono'
import type { BillingService } from '../../services/billing-service.js'
import type { MiddlewareHandler } from 'hono'

type Variables = { userId: string }

export function createBillingRoute(
  service: BillingService,
  requireAuth: MiddlewareHandler,
) {
  const route = new Hono<{ Variables: Variables }>()

  // Apply requireAuth to all routes in this group (AC8) — an unauthenticated call
  // throws unauthenticated (401) before reaching the handler.
  route.use('/*', requireAuth)

  // POST /billing/portal — mint a Customer Portal session (AC2). No body parse
  // (AC8): the customer id is resolved strictly from the JWT-resolved userId.
  route.post('/portal', async (c) => {
    const userId = c.get('userId') as string
    const { url } = await service.createPortalSession(userId)
    return c.json({ url })
  })

  return route
}
