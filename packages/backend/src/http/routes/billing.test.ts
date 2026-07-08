// POST /billing/portal route tests (Story 4.3, AC2/AC3/AC8). Bare-Hono harness
// like webhooks-stripe.test.ts: the same onError seam, ONLY the billing route
// mounted, a mock BillingService injected. Asserts 200 { url } + the userId passed
// through from the auth middleware (never the body), 404 on notFound, 401 unauth.
import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { createBillingRoute } from './billing.js'
import { errorHandler } from '../error-handler.js'
import { notFound, unauthenticated, serviceUnavailable } from '../../services/errors.js'
import type { BillingService } from '../../services/billing-service.js'
import type { MiddlewareHandler } from 'hono'

// Auth middleware that sets a fixed userId (mirrors cards.test.ts) — proves the
// route reads c.get('userId'), never the request body (AC8).
const authorizedMiddleware: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}
const unauthorizedMiddleware: MiddlewareHandler = async () => {
  throw unauthenticated('Missing or malformed Authorization header.')
}

function makeService(overrides: Partial<BillingService> = {}): BillingService {
  return {
    createPortalSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/session_123' })),
    ...overrides,
  }
}

function buildApp(service: BillingService, requireAuth: MiddlewareHandler = authorizedMiddleware) {
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/billing', createBillingRoute(service, requireAuth))
  return app
}

function postPortal(app: Hono, headers: Record<string, string> = {}) {
  return app.request('/billing/portal', { method: 'POST', body: '{}', headers })
}

describe('POST /billing/portal', () => {
  it('AC2/AC8: 200 { url }, service called with the authed userId', async () => {
    const service = makeService()
    const res = await postPortal(buildApp(service))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: 'https://billing.stripe.com/session_123' })
    expect(service.createPortalSession).toHaveBeenCalledWith('user-uuid-123')
  })

  it('AC3: service throws notFound → 404 { error: { code: not_found } }', async () => {
    const service = makeService({
      createPortalSession: vi.fn(async () => { throw notFound('No billing account found.') }),
    })
    const res = await postPortal(buildApp(service))

    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ error: { code: 'not_found' } })
  })

  it('AC11: service throws serviceUnavailable → 503 { error: { code: service_unavailable } }', async () => {
    // A transient store-read / Stripe failure must reach the client as a distinct,
    // retryable 503 at the HTTP layer — not conflated with the 404 not_found path.
    const service = makeService({
      createPortalSession: vi.fn(async () => {
        throw serviceUnavailable('Billing portal is temporarily unavailable.')
      }),
    })
    const res = await postPortal(buildApp(service))

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ error: { code: 'service_unavailable' } })
  })

  it('AC8: unauthenticated caller → 401, service NOT called', async () => {
    const service = makeService()
    const res = await postPortal(buildApp(service, unauthorizedMiddleware))

    expect(res.status).toBe(401)
    expect(service.createPortalSession).not.toHaveBeenCalled()
  })
})
