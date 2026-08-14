// DW-44 / DD-42 through the whole HTTP path: a genuinely-signed Stripe webhook
// arrives, the REAL verifier checks it, the REAL SubscriptionService handles it,
// and what matters is the status code Stripe is given back and what the profile
// row holds afterwards.
//
// The unit tests next to the service say what gets stored. These say what Stripe
// is TOLD, because that is what decides whether it redelivers — and a redelivery
// that is refused, or one that never comes, is the difference between a person
// keeping access they cancelled and losing access they paid for.
//
// Written from the batch journal's acceptance C1–C4 and item 3's public interface,
// without reading the fix. Same signing trick as webhooks-stripe.integration.test.ts:
// `generateTestHeaderString` signs locally exactly as Stripe's servers would, so
// there is no network and no Stripe CLI anywhere in this file.
import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import Stripe from 'stripe'
import { createStripeWebhookRoute } from './webhooks-stripe.js'
import { createStripeWebhookVerifier } from '../../providers/stripe-webhook-verifier.js'
import { createSubscriptionService } from '../../services/subscription-service.js'
import { errorHandler } from '../error-handler.js'
import type { ProfilesRepository } from '../../providers/profiles-repository.js'
// Type-only: these modules arrive with the fix, and a type-only import is erased
// before the suite runs, so these tests fail on behaviour rather than on imports.
import type { StripeSubscriptions } from '../../providers/stripe-subscriptions.js'
import type { StripeEventsRepository } from '../../providers/stripe-events-repository.js'

const WEBHOOK_SECRET = 'whsec_test_secret_for_ordering'
const stripe = new Stripe('sk_test_dummy')

const USER_UUID = '11111111-2222-4333-8444-555555555555'
const CUSTOMER = 'cus_ordering_int'
const SUBSCRIPTION = 'sub_ordering_int'

const silentLogger = { error: vi.fn(), warn: vi.fn() }

// ---------------------------------------------------------------------------
// A profile row that behaves like one: it holds a status and a synced-at stamp,
// and it applies the conditional-write rule the migration is specified to have.
// ---------------------------------------------------------------------------
function makeProfileStore(initial: { stripeCustomerId: string | null; subscriptionStatus: string }) {
  const row = {
    userId: USER_UUID,
    stripeCustomerId: initial.stripeCustomerId,
    subscriptionStatus: initial.subscriptionStatus,
    subscriptionSyncedAt: null as string | null,
  }
  const applied: string[] = []

  function asMillis(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const ms = new Date(value as string).getTime()
    return Number.isNaN(ms) ? null : ms
  }
  function guardAllows(incoming: unknown): boolean {
    const inc = asMillis(incoming)
    if (inc === null) return true // no stamp passed ⇒ today's unconditional write
    const stored = asMillis(row.subscriptionSyncedAt)
    return stored === null || stored < inc
  }

  const repository: ProfilesRepository = {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(),
    updateProfile: vi.fn(async () => {}),
    getStripeCustomerId: vi.fn(async () => row.stripeCustomerId),
    setSubscriptionByUserId: vi.fn(
      async (userId: string, status: string, customerId: string, syncedAt?: unknown) => {
        const matched = userId === row.userId
        const didApply = matched && guardAllows(syncedAt)
        const previousCustomerId = row.stripeCustomerId
        if (didApply) {
          row.subscriptionStatus = status
          row.stripeCustomerId = customerId
          row.subscriptionSyncedAt = (syncedAt as string | null) ?? row.subscriptionSyncedAt
          applied.push(status)
        }
        return { matched, applied: didApply, previousCustomerId }
      },
    ) as ProfilesRepository['setSubscriptionByUserId'],
    setSubscriptionByStripeCustomerId: vi.fn(
      async (customerId: string, status: string, syncedAt?: unknown) => {
        const matched = row.stripeCustomerId !== null && row.stripeCustomerId === customerId
        const didApply = matched && guardAllows(syncedAt)
        if (didApply) {
          row.subscriptionStatus = status
          row.subscriptionSyncedAt = (syncedAt as string | null) ?? row.subscriptionSyncedAt
          applied.push(status)
        }
        return { matched, applied: didApply }
      },
    ) as ProfilesRepository['setSubscriptionByStripeCustomerId'],
  }

  return { repository, row, applied }
}

function makeStripeSubscriptions(
  known: Record<string, { customer: string; status: Stripe.Subscription.Status }>,
  failWith?: unknown,
) {
  const retrieve = vi.fn(async (id: string) => {
    if (failWith) throw failWith
    const sub = known[id]
    if (!sub) {
      throw new Stripe.errors.StripeInvalidRequestError({
        message: `No such subscription: ${id}`,
        statusCode: 404,
        code: 'resource_missing',
      })
    }
    return { id, object: 'subscription', customer: sub.customer, status: sub.status } as unknown as Stripe.Subscription
  })
  return { retrieve } as unknown as StripeSubscriptions & { retrieve: ReturnType<typeof vi.fn> }
}

function makeEventsJournal() {
  const seen = new Set<string>()
  return {
    wasProcessed: vi.fn(async (id: string) => seen.has(id)),
    markProcessed: vi.fn(async (id: string) => {
      seen.add(id)
    }),
  } as unknown as StripeEventsRepository & {
    wasProcessed: ReturnType<typeof vi.fn>
    markProcessed: ReturnType<typeof vi.fn>
  }
}

function buildApp(parts: {
  repository: ProfilesRepository
  subscriptions: StripeSubscriptions
  events: StripeEventsRepository
}) {
  const verifier = createStripeWebhookVerifier(stripe, WEBHOOK_SECRET)
  const deps = {
    repository: parts.repository,
    subscriptions: parts.subscriptions,
    events: parts.events,
    logger: silentLogger,
  }
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/webhooks/stripe', createStripeWebhookRoute(verifier, createSubscriptionService(deps)))
  return app
}

function post(app: Hono, event: object) {
  const payload = JSON.stringify(event)
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET })
  return app.request('/webhooks/stripe', {
    method: 'POST',
    body: payload,
    headers: { 'stripe-signature': signature },
  })
}

const ANCIENT_CREATED = 1_600_000_000

function subscriptionEvent(
  type: 'customer.subscription.updated' | 'customer.subscription.deleted',
  payloadStatus: string,
  opts: { id: string; created?: number },
) {
  return {
    id: opts.id,
    object: 'event',
    created: opts.created ?? ANCIENT_CREATED,
    type,
    data: {
      object: {
        id: SUBSCRIPTION,
        object: 'subscription',
        customer: CUSTOMER,
        status: payloadStatus,
      },
    },
  }
}

function checkoutCompleted(opts: { id: string }) {
  return {
    id: opts.id,
    object: 'event',
    created: ANCIENT_CREATED,
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_ordering_int',
        object: 'checkout.session',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: USER_UUID,
        customer: CUSTOMER,
        subscription: SUBSCRIPTION,
      },
    },
  }
}

// ===========================================================================

describe('C1 end to end: the cancellation and the stale "active", both orders, real signatures', () => {
  function scene() {
    const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, app: buildApp({ repository: store.repository, subscriptions, events }) }
  }

  it('stale active first, then the cancellation → both answered 200 and the person is cancelled, never re-granted', async () => {
    const { store, app } = scene()

    const first = await post(app, subscriptionEvent('customer.subscription.updated', 'active', { id: 'evt_int_ord_1a' }))
    const second = await post(app, subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_ord_1b' }))

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(store.row.subscriptionStatus).toBe('canceled')
    // The value, not the number of writes: both events go and look, both find
    // `canceled`, both write it, and the person never sees `active` at any point.
    // See the note on the unit-level twin for why pinning the count was also
    // timing-dependent.
    expect(store.applied).not.toContain('active')
  })

  it('the cancellation first, then the stale active → the person is still cancelled', async () => {
    const { store, app } = scene()

    const first = await post(app, subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_ord_2a' }))
    const second = await post(app, subscriptionEvent('customer.subscription.updated', 'active', { id: 'evt_int_ord_2b' }))

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(store.row.subscriptionStatus).toBe('canceled')
    expect(store.applied).not.toContain('active')
  })
})

describe('C1 second window end to end: the cancellation beats the very first checkout', () => {
  it('the checkout is answered 200 and stores canceled — nobody is given a plan they already cancelled', async () => {
    const store = makeProfileStore({ stripeCustomerId: null, subscriptionStatus: 'free' })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    const app = buildApp({ repository: store.repository, subscriptions, events })

    const early = await post(app, subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_early_cancel' }))
    const late = await post(app, checkoutCompleted({ id: 'evt_int_late_checkout' }))

    expect(early.status).toBe(200)
    expect(late.status).toBe(200)
    expect(store.row.subscriptionStatus).toBe('canceled')
    expect(store.applied).not.toContain('active')
  })
})

describe('C2 end to end: Stripe redelivers the identical event', () => {
  it('the second delivery answers 200 and changes nothing', async () => {
    const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    const app = buildApp({ repository: store.repository, subscriptions, events })
    const event = subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_dupe' })

    const first = await post(app, event)
    const rowAfterFirst = { ...store.row }
    const second = await post(app, event)

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({ received: true })
    expect(store.row).toEqual(rowAfterFirst)
    expect(store.applied).toEqual(['canceled'])
  })
})

describe('C3 end to end: two different events sharing one `created` second', () => {
  const SAME_SECOND = 1_760_000_000

  it('either arrival order ends at Stripe’s current state, and neither event is dropped for tying', async () => {
    for (const order of [
      ['updated', 'deleted'],
      ['deleted', 'updated'],
    ] as const) {
      const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
      const subscriptions = makeStripeSubscriptions({
        [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
      })
      const events = makeEventsJournal()
      const app = buildApp({ repository: store.repository, subscriptions, events })

      for (const which of order) {
        const res = await post(
          app,
          which === 'updated'
            ? subscriptionEvent('customer.subscription.updated', 'active', { id: `evt_int_tie_u_${order.join('')}`, created: SAME_SECOND })
            : subscriptionEvent('customer.subscription.deleted', 'canceled', { id: `evt_int_tie_d_${order.join('')}`, created: SAME_SECOND }),
        )
        expect(res.status, `order ${order.join(' then ')}`).toBe(200)
      }

      expect(store.row.subscriptionStatus, `order ${order.join(' then ')}`).toBe('canceled')
      expect(store.applied, `order ${order.join(' then ')}`).not.toContain('active')
    }
  })
})

describe('C4 end to end: what Stripe is told when the live read fails', () => {
  it('Stripe unreachable → 503, so Stripe redelivers the event later', async () => {
    const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
    const subscriptions = makeStripeSubscriptions(
      {},
      new Stripe.errors.StripeConnectionError({ message: 'An error occurred with our connection to Stripe.' }),
    )
    const events = makeEventsJournal()
    const app = buildApp({ repository: store.repository, subscriptions, events })

    const res = await post(app, subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_stripe_down' }))

    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
    expect(store.applied).toEqual([])
  })

  it('a subscription Stripe cannot find → 200, logged, nothing written (redelivery would replay it identically)', async () => {
    const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
    const subscriptions = makeStripeSubscriptions(
      {},
      new Stripe.errors.StripeInvalidRequestError({
        message: 'No such subscription: sub_ordering_int',
        statusCode: 404,
        code: 'resource_missing',
      }),
    )
    const events = makeEventsJournal()
    const app = buildApp({ repository: store.repository, subscriptions, events })

    const res = await post(app, subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_missing_sub' }))

    expect(res.status).toBe(200)
    expect(store.applied).toEqual([])
  })

  it('the store being down → 503 and the event is NOT recorded as handled, so the redelivery can still land it', async () => {
    const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
    store.repository.setSubscriptionByStripeCustomerId = vi.fn(async () => {
      throw new Error('connection terminated unexpectedly')
    }) as ProfilesRepository['setSubscriptionByStripeCustomerId']
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    const app = buildApp({ repository: store.repository, subscriptions, events })

    const res = await post(app, subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_int_db_down' }))

    expect(res.status).toBe(503)
    // "The journal was not written" is trivially true of a world with no journal.
    // Asserting it was consulted first proves it is wired into this path.
    expect(events.wasProcessed).toHaveBeenCalledWith('evt_int_db_down')
    expect(events.markProcessed).not.toHaveBeenCalled()
  })

  it('an event type we do not handle → 200, no Stripe call, no store write', async () => {
    const store = makeProfileStore({ stripeCustomerId: CUSTOMER, subscriptionStatus: 'active' })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    const app = buildApp({ repository: store.repository, subscriptions, events })

    const res = await post(app, {
      id: 'evt_int_invoice_paid',
      object: 'event',
      created: ANCIENT_CREATED,
      type: 'invoice.paid',
      data: { object: { id: 'in_1', object: 'invoice' } },
    })

    expect(res.status).toBe(200)
    expect(subscriptions.retrieve).not.toHaveBeenCalled()
    expect(store.applied).toEqual([])
  })
})
