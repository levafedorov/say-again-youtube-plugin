import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import type Stripe from 'stripe'
import { createStripeWebhookRoute } from './webhooks-stripe.js'
import { createApp } from '../../app.js'
import { errorHandler } from '../error-handler.js'
import { validationFailed, serviceUnavailable } from '../../services/errors.js'
import type { StripeWebhookVerifier } from '../../providers/stripe-webhook-verifier.js'
import type { SubscriptionService } from '../../services/subscription-service.js'
import type { MiddlewareHandler } from 'hono'

// A representative parsed event the mock verifier hands back on success.
const FAKE_EVENT = { id: 'evt_1', type: 'checkout.session.completed' } as Stripe.Event

function makeVerifier(overrides: Partial<StripeWebhookVerifier> = {}): StripeWebhookVerifier {
  return { constructEvent: vi.fn(() => FAKE_EVENT), ...overrides }
}
function makeSubscriptionService(
  overrides: Partial<SubscriptionService> = {},
): SubscriptionService {
  return { handleEvent: vi.fn(async () => {}), ...overrides }
}

// Bare Hono carrying the same onError seam createApp uses — mount ONLY the
// webhook route, inject the mock verifier + mock service (mirror profile.test.ts).
function buildRoute(verifier: StripeWebhookVerifier, service: SubscriptionService) {
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/webhooks/stripe', createStripeWebhookRoute(verifier, service))
  return app
}

function post(app: Hono, body: string, headers: Record<string, string> = {}) {
  return app.request('/webhooks/stripe', { method: 'POST', body, headers })
}

describe('POST /webhooks/stripe', () => {
  it('AC2/AC3/AC6: valid signature → 200 { received: true }, service handed the event', async () => {
    const verifier = makeVerifier()
    const service = makeSubscriptionService()
    const res = await post(buildRoute(verifier, service), '{"raw":"body"}', {
      'stripe-signature': 'sig-header',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true })
    expect(service.handleEvent).toHaveBeenCalledWith(FAKE_EVENT)
  })

  it('AC7: reads the RAW body + signature header and passes them to the verifier unchanged', async () => {
    const verifier = makeVerifier()
    const service = makeSubscriptionService()
    const raw = '{"id":"evt_1","exact":"bytes"}'
    await post(buildRoute(verifier, service), raw, { 'stripe-signature': 'sig-xyz' })
    expect(verifier.constructEvent).toHaveBeenCalledWith(raw, 'sig-xyz')
  })

  it('AC1: verifier throws validation_failed (bad signature) → 400, service NOT called', async () => {
    const verifier = makeVerifier({
      constructEvent: vi.fn(() => { throw validationFailed('Invalid Stripe signature.') }),
    })
    const service = makeSubscriptionService()
    const res = await post(buildRoute(verifier, service), '{"raw":"body"}', {
      'stripe-signature': 'bad',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.handleEvent).not.toHaveBeenCalled()
  })

  it('AC1: a MISSING signature header → 400 (verifier maps null sig)', async () => {
    const verifier = makeVerifier({
      constructEvent: vi.fn(() => { throw validationFailed('Missing Stripe signature.') }),
    })
    const service = makeSubscriptionService()
    const res = await post(buildRoute(verifier, service), '{"raw":"body"}')
    expect(res.status).toBe(400)
    expect(verifier.constructEvent).toHaveBeenCalledWith('{"raw":"body"}', null)
    expect(service.handleEvent).not.toHaveBeenCalled()
  })

  it('AC5: service throws serviceUnavailable → 503 (Stripe redelivers)', async () => {
    const verifier = makeVerifier()
    const service = makeSubscriptionService({
      handleEvent: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await post(buildRoute(verifier, service), '{"raw":"body"}', {
      'stripe-signature': 'sig',
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })

  it('AC8: a >16 KB body reaches the handler (own 1 MB limit, not rejected by a body cap)', async () => {
    const verifier = makeVerifier()
    const service = makeSubscriptionService()
    const big = `{"padding":"${'x'.repeat(20 * 1024)}"}` // ~20 KB > the 16 KB global cap
    const res = await post(buildRoute(verifier, service), big, { 'stripe-signature': 'sig' })
    expect(res.status).toBe(200)
    expect(verifier.constructEvent).toHaveBeenCalledWith(big, 'sig')
  })

  it('AC8: a >1 MB body IS rejected by the route-local cap (400), verifier never runs', async () => {
    const verifier = makeVerifier()
    const service = makeSubscriptionService()
    const huge = 'x'.repeat(1_048_576 + 1) // one byte over the 1 MB bound
    const res = await post(buildRoute(verifier, service), huge, { 'stripe-signature': 'sig' })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(verifier.constructEvent).not.toHaveBeenCalled()
    expect(service.handleEvent).not.toHaveBeenCalled()
  })
})

// AC8 end-to-end: prove the webhook is EXEMPT from app.ts's global 16 KB cap. A
// >16 KB POST to /webhooks/stripe must reach the handler, while the same-size POST
// to another route is still rejected by the global cap.
describe('global 16 KB bodyLimit exemption (AC8)', () => {
  const stubTranslation = { translate: vi.fn(async () => 'x') }
  const stubIdentity = {
    signUp: vi.fn(), confirmEmail: vi.fn(), signIn: vi.fn(), refreshSession: vi.fn(),
    signOut: vi.fn(), getGoogleAuthorizeUrl: vi.fn(), requestPasswordReset: vi.fn(),
    updatePassword: vi.fn(),
  }
  const stubCards = { list: vi.fn(async () => []), create: vi.fn(async () => {}), bulkCreate: vi.fn(async () => {}), delete: vi.fn(async () => {}) }
  const stubProfiles = { mergeSettings: vi.fn(), getProfile: vi.fn(), updateProfile: vi.fn() }
  const passAuth: MiddlewareHandler = async (c, next) => { c.set('userId', 'u1'); await next() }

  function fullApp() {
    return createApp({
      // deliberate `as never` casts: these stubs stand in for real collaborators
      // not under test here — only the bodyLimit routing matters.
      translationService: stubTranslation as never,
      identityProvider: stubIdentity as never,
      cardsService: stubCards as never,
      profilesService: stubProfiles as never,
      billingService: { createPortalSession: vi.fn() } as never,
      stripeWebhookVerifier: makeVerifier(),
      subscriptionService: makeSubscriptionService(),
      requireAuth: passAuth,
    })
  }

  const big = `{"padding":"${'x'.repeat(20 * 1024)}"}` // ~20 KB

  it('accepts a >16 KB POST to /webhooks/stripe', async () => {
    const res = await fullApp().request('/webhooks/stripe', {
      method: 'POST', body: big, headers: { 'stripe-signature': 'sig' },
    })
    expect(res.status).toBe(200)
  })

  it('still rejects a >16 KB POST to a non-webhook route (global cap intact)', async () => {
    const res = await fullApp().request('/translate', {
      method: 'POST', body: big, headers: { 'content-type': 'application/json' },
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })
})
