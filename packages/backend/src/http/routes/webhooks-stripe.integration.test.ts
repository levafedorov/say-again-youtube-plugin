// REAL Stripe signature verification, end-to-end, with NO network and NO Stripe
// CLI. `stripe.webhooks.generateTestHeaderString` signs a payload locally exactly
// as Stripe's servers would; the REAL verifier (real `constructEvent`) then checks
// it. This closes the gap the unit tests leave open — they MOCK the verifier, so
// the genuine SDK signature contract is never exercised there. Here the route +
// REAL verifier + REAL SubscriptionService run against a mock ProfilesRepository,
// proving the whole raw-body → verify → map → write chain on a real signature.
// It replaces the hand-run Stripe-CLI portion of the manual E2E for everything
// except the actual Stripe→CLI→server network hop (that is Stripe's own plumbing).
import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import Stripe from 'stripe'
import { createStripeWebhookRoute } from './webhooks-stripe.js'
import { createStripeWebhookVerifier } from '../../providers/stripe-webhook-verifier.js'
import { createSubscriptionService } from '../../services/subscription-service.js'
import { errorHandler } from '../error-handler.js'
import type { ProfilesRepository } from '../../providers/profiles-repository.js'
import type { StripeSubscriptions } from '../../providers/stripe-subscriptions.js'
import type { StripeEventsRepository } from '../../providers/stripe-events-repository.js'

const WEBHOOK_SECRET = 'whsec_test_secret_for_integration'

// The secret KEY is irrelevant to verification (a pure local HMAC over the webhook
// secret) — any string constructs the client, no network on construction.
const stripe = new Stripe('sk_test_dummy')

function makeRepo(overrides: Partial<ProfilesRepository> = {}): ProfilesRepository {
  return {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(),
    updateProfile: vi.fn(async () => {}),
    getStripeCustomerId: vi.fn(async () => null),
    setSubscriptionByUserId: vi.fn(async () => ({ matched: true, applied: true, previousCustomerId: null })),
    setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: true, applied: true })),
    ...overrides,
  }
}

const silentLogger = { error: vi.fn(), warn: vi.fn() }

// Since DD-42 the status written comes from a LIVE read of the subscription, not
// from the signed payload — so these tests state what Stripe currently says as well
// as what was signed. Everything else about them is unchanged: the point of this
// file is the genuine signature contract, not the ordering logic.
function liveSub(fields: Partial<Stripe.Subscription> = {}): StripeSubscriptions {
  return {
    retrieve: vi.fn(async (subscriptionId: string) =>
      ({
        id: subscriptionId,
        customer: 'cus_int_1',
        status: 'active',
        ...fields,
      }) as Stripe.Subscription),
  }
}

function makeEvents(): StripeEventsRepository {
  return { wasProcessed: vi.fn(async () => false), markProcessed: vi.fn(async () => {}) }
}

// profiles.user_id is a Postgres uuid — the service shape-checks
// client_reference_id, so the fixture must be a real UUID.
const USER_UUID = '11111111-2222-4333-8444-555555555555'

// App with the REAL verifier + REAL subscription service over a mock repository.
function buildApp(repo: ProfilesRepository, subscriptions: StripeSubscriptions = liveSub()) {
  const verifier = createStripeWebhookVerifier(stripe, WEBHOOK_SECRET)
  const subscriptionService = createSubscriptionService({
    repository: repo,
    subscriptions,
    events: makeEvents(),
    logger: silentLogger,
  })
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/webhooks/stripe', createStripeWebhookRoute(verifier, subscriptionService))
  return app
}

// Serialize an event and sign it exactly as Stripe would (local HMAC over the
// EXACT bytes we POST — the same bytes the route reads via c.req.text()).
function post(app: Hono, event: object, opts: { secret?: string; mutateBody?: (b: string) => string } = {}) {
  const payload = JSON.stringify(event)
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: opts.secret ?? WEBHOOK_SECRET,
  })
  return app.request('/webhooks/stripe', {
    method: 'POST',
    body: opts.mutateBody ? opts.mutateBody(payload) : payload,
    headers: { 'stripe-signature': signature },
  })
}

describe('POST /webhooks/stripe — REAL signature verification (integration)', () => {
  it('AC2: a genuinely-signed checkout.session.completed → 200 and writes active + customer', async () => {
    const repo = makeRepo()
    const res = await post(buildApp(repo), {
      id: 'evt_int_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_1',
          object: 'checkout.session',
          mode: 'subscription',
          payment_status: 'paid',
          client_reference_id: USER_UUID,
          customer: 'cus_int_1',
          subscription: 'sub_int_1',
        },
      },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true })
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(
      USER_UUID, 'active', 'cus_int_1', expect.any(String),
    )
  })

  it('AC3: a genuinely-signed customer.subscription.deleted → 200 and writes canceled by customer', async () => {
    const repo = makeRepo()
    const app = buildApp(repo, liveSub({ status: 'canceled' }))
    const res = await post(app, {
      id: 'evt_int_2',
      object: 'event',
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_1', object: 'subscription', customer: 'cus_int_1', status: 'canceled' } },
    })
    expect(res.status).toBe(200)
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith(
      'cus_int_1', 'canceled', expect.any(String),
    )
  })

  it('AC3: subscription.updated with past_due → writes active (dunning keeps access)', async () => {
    const repo = makeRepo()
    const app = buildApp(repo, liveSub({ status: 'past_due' }))
    const res = await post(app, {
      id: 'evt_int_3',
      object: 'event',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_2', object: 'subscription', customer: 'cus_int_1', status: 'past_due' } },
    })
    expect(res.status).toBe(200)
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith(
      'cus_int_1', 'active', expect.any(String),
    )
  })

  it('AC1: a TAMPERED body (HMAC no longer matches the payload) → 400, no write', async () => {
    const repo = makeRepo()
    const res = await post(
      buildApp(repo),
      {
        id: 'evt_int_4',
        object: 'event',
        type: 'checkout.session.completed',
        data: { object: { client_reference_id: 'u', customer: 'c' } },
      },
      { mutateBody: (b) => b + ' ' }, // one byte changed after signing
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
  })

  it('AC1: a signature made with the WRONG secret → 400, no write', async () => {
    const repo = makeRepo()
    const res = await post(
      buildApp(repo),
      {
        id: 'evt_int_5',
        object: 'event',
        type: 'checkout.session.completed',
        data: { object: { client_reference_id: 'u', customer: 'c' } },
      },
      { secret: 'whsec_the_wrong_secret' },
    )
    expect(res.status).toBe(400)
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
  })

  it('AC12: a genuinely-signed checkout with no linkage → 200, no write', async () => {
    const repo = makeRepo()
    const res = await post(buildApp(repo), {
      id: 'evt_int_6',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_2', object: 'checkout.session', mode: 'subscription', payment_status: 'paid', client_reference_id: null, customer: null } },
    })
    expect(res.status).toBe(200)
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
  })

  it('AC6: a genuinely-signed unhandled event type → 200, no write', async () => {
    const repo = makeRepo()
    const res = await post(buildApp(repo), {
      id: 'evt_int_7',
      object: 'event',
      type: 'invoice.paid',
      data: { object: { id: 'in_1', object: 'invoice' } },
    })
    expect(res.status).toBe(200)
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
  })
})
