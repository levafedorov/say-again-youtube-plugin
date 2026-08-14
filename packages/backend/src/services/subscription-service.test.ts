// Updated for DD-42 (DW-44). Two things moved and every change below follows from
// them, not from a change of mind about what these tests are for:
//   * the status the service writes now comes from a LIVE read of the subscription,
//     never from the event payload — so a test that used to state "the event says
//     canceled" now states "Stripe currently says canceled";
//   * the two repository writers take a `syncedAt` stamp, so every call assertion
//     carries one more argument.
// The ordering / duplicate / tie behaviour itself (C1–C3) is covered by the suite
// written separately from the acceptance criteria; this file keeps its original
// subjects — the status mapping, the linkage handling and the failure classes.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type Stripe from 'stripe'
import {
  createSubscriptionService,
  mapSubscriptionStatus,
} from './subscription-service.js'
import { DomainError } from './errors.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import type { StripeSubscriptions } from '../providers/stripe-subscriptions.js'
import type { StripeEventsRepository } from '../providers/stripe-events-repository.js'

// Mock ProfilesRepository — the service is tested against the interface only, no
// Supabase (DD-11). Both subscription writers default to a matched profile.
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

// The live read (DD-42). `fields` is what Stripe currently says about the
// subscription — deliberately independent of whatever the event payload carried.
function liveSub(fields: Partial<Stripe.Subscription> = {}): StripeSubscriptions {
  return {
    retrieve: vi.fn(async (subscriptionId: string) =>
      ({
        id: subscriptionId,
        customer: 'cus_ABC',
        status: 'active',
        ...fields,
      }) as Stripe.Subscription),
  }
}

function stripeFailure(err: unknown): StripeSubscriptions {
  return { retrieve: vi.fn(async () => { throw err }) }
}

// The event.id journal. Default: nothing seen before, recording succeeds.
function makeEvents(overrides: Partial<StripeEventsRepository> = {}): StripeEventsRepository {
  return {
    wasProcessed: vi.fn(async () => false),
    markProcessed: vi.fn(async () => {}),
    ...overrides,
  }
}

const silentLogger = { error: vi.fn(), warn: vi.fn() }
beforeEach(() => {
  silentLogger.error.mockClear()
  silentLogger.warn.mockClear()
})

function makeService(
  repo: ProfilesRepository,
  extras: { subscriptions?: StripeSubscriptions; events?: StripeEventsRepository } = {},
) {
  return createSubscriptionService({
    repository: repo,
    subscriptions: extras.subscriptions ?? liveSub(),
    events: extras.events ?? makeEvents(),
    logger: silentLogger,
  })
}

// profiles.user_id is a Postgres uuid — the fixture must be shaped like one (the
// service shape-checks client_reference_id before it reaches the repository).
const USER_UUID = '11111111-2222-4333-8444-555555555555'

function checkoutEvent(
  overrides: Partial<Stripe.Checkout.Session> = {},
  type: 'checkout.session.completed' | 'checkout.session.async_payment_succeeded' =
    'checkout.session.completed',
): Stripe.Event {
  return {
    id: 'evt_test_checkout',
    type,
    data: {
      object: {
        id: 'cs_test_1',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: USER_UUID,
        customer: 'cus_ABC',
        // The address of the subscription to go and read (DD-42) — the one thing
        // this arm still takes from the payload.
        subscription: 'sub_test_1',
        ...overrides,
      } as Stripe.Checkout.Session,
    },
  } as Stripe.Event
}

function subscriptionEvent(
  type: 'customer.subscription.updated' | 'customer.subscription.deleted',
  status: Stripe.Subscription.Status,
  customer: string | { id: string } | undefined = 'cus_ABC',
): Stripe.Event {
  return {
    id: 'evt_test_subscription',
    type,
    data: { object: { id: 'sub_test_1', customer, status } as Stripe.Subscription },
  } as Stripe.Event
}

describe('mapSubscriptionStatus (AC3, pure)', () => {
  it('active / trialing → active', () => {
    expect(mapSubscriptionStatus('active')).toEqual({ status: 'active' })
    expect(mapSubscriptionStatus('trialing')).toEqual({ status: 'active' })
  })
  it('past_due / unpaid → active (dunning keeps access)', () => {
    expect(mapSubscriptionStatus('past_due')).toEqual({ status: 'active' })
    expect(mapSubscriptionStatus('unpaid')).toEqual({ status: 'active' })
  })
  it('canceled / incomplete_expired → canceled', () => {
    expect(mapSubscriptionStatus('canceled')).toEqual({ status: 'canceled' })
    expect(mapSubscriptionStatus('incomplete_expired')).toEqual({ status: 'canceled' })
  })
  it('paused → canceled (trial ended without a payment method — review 2026-07-07)', () => {
    expect(mapSubscriptionStatus('paused')).toEqual({ status: 'canceled' })
  })
  it('incomplete → no-op', () => {
    expect(mapSubscriptionStatus('incomplete')).toEqual({ noop: true })
  })
  it('an unrecognised status → no-op flagged unknown', () => {
    expect(
      mapSubscriptionStatus('some_future_status' as Stripe.Subscription.Status),
    ).toEqual({ noop: true, unknown: true })
  })
})

describe('SubscriptionService.handleEvent — checkout.session.completed (AC2)', () => {
  it('resolves the user via client_reference_id and writes active + customer id', async () => {
    const repo = makeRepo()
    await makeService(repo).handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(
      USER_UUID, 'active', 'cus_ABC', expect.any(String),
    )
  })

  it('checkout.session.async_payment_succeeded activates too (delayed payment settled)', async () => {
    const repo = makeRepo()
    await makeService(repo).handleEvent(
      checkoutEvent({}, 'checkout.session.async_payment_succeeded'),
    )
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(
      USER_UUID, 'active', 'cus_ABC', expect.any(String),
    )
  })

  it('normalises an expanded customer object on the LIVE subscription to its id', async () => {
    const repo = makeRepo()
    const service = makeService(repo, {
      subscriptions: liveSub({ customer: { id: 'cus_OBJ' } as Stripe.Customer }),
    })
    await service.handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(
      USER_UUID, 'active', 'cus_OBJ', expect.any(String),
    )
  })

  it('a non-subscription-mode session → NO write, logged (never mint a subscription)', async () => {
    const repo = makeRepo()
    await makeService(repo).handleEvent(checkoutEvent({ mode: 'payment' }))
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('payment_status unpaid (async payment pending) → NO write yet, logged', async () => {
    const repo = makeRepo()
    await makeService(repo).handleEvent(checkoutEvent({ payment_status: 'unpaid' }))
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('payment_status no_payment_required (e.g. trial) → writes active', async () => {
    const repo = makeRepo()
    await makeService(repo).handleEvent(checkoutEvent({ payment_status: 'no_payment_required' }))
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(
      USER_UUID, 'active', 'cus_ABC', expect.any(String),
    )
  })

  it('AC12: missing client_reference_id → no write, logged, resolves (200)', async () => {
    const repo = makeRepo()
    await expect(
      makeService(repo).handleEvent(checkoutEvent({ client_reference_id: null })),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: the live subscription carries no customer → no write, resolves (200)', async () => {
    const repo = makeRepo()
    const service = makeService(repo, { subscriptions: liveSub({ customer: null as never }) })
    await expect(service.handleEvent(checkoutEvent())).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: a paid session with no subscription to read → no write, logged, resolves (200)', async () => {
    const repo = makeRepo()
    const subscriptions = liveSub()
    const service = makeService(repo, { subscriptions })
    await expect(
      service.handleEvent(checkoutEvent({ subscription: null })),
    ).resolves.toBeUndefined()
    expect(subscriptions.retrieve).not.toHaveBeenCalled()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: a malformed (non-UUID) client_reference_id → no write, logged, resolves (200)', async () => {
    const repo = makeRepo()
    await expect(
      makeService(repo).handleEvent(checkoutEvent({ client_reference_id: 'not-a-uuid' })),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: a valid UUID matching NO profile (matched:false) → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({ matched: false, applied: false, previousCustomerId: null })),
    })
    await expect(makeService(repo).handleEvent(checkoutEvent())).resolves.toBeUndefined()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('a repeat checkout replacing a stored different customer id → warns for reconciliation', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({
        matched: true,
        applied: true,
        previousCustomerId: 'cus_OLD',
      })),
    })
    await makeService(repo).handleEvent(checkoutEvent())
    expect(silentLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('repeat checkout'),
      expect.objectContaining({ previousCustomerId: 'cus_OLD', customerId: 'cus_ABC' }),
    )
  })

  it('re-processing the same event with the SAME customer id → no reconciliation warning (AC4)', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({
        matched: true,
        applied: true,
        previousCustomerId: 'cus_ABC',
      })),
    })
    await makeService(repo).handleEvent(checkoutEvent())
    expect(silentLogger.warn).not.toHaveBeenCalled()
  })

  it('AC5: a transient repository failure → serviceUnavailable', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => { throw new Error('db down') }),
    })
    await expect(makeService(repo).handleEvent(checkoutEvent())).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('AC12: a PERMANENT db error (23505 unique violation) → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => {
        throw Object.assign(new Error('duplicate key'), { code: '23505' })
      }),
    })
    await expect(makeService(repo).handleEvent(checkoutEvent())).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })

  it('AC4: two copies that both pass the journal check write the identical value', async () => {
    // DD-42's concurrency case: two deliveries of one event can both pass the
    // "already processed?" check. That is safe rather than merely tolerated —
    // both read the same live state and write the same thing.
    const repo = makeRepo()
    const service = makeService(repo)
    await service.handleEvent(checkoutEvent())
    await service.handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenNthCalledWith(
      1, USER_UUID, 'active', 'cus_ABC', expect.any(String),
    )
    expect(repo.setSubscriptionByUserId).toHaveBeenNthCalledWith(
      2, USER_UUID, 'active', 'cus_ABC', expect.any(String),
    )
  })
})

describe('SubscriptionService.handleEvent — customer.subscription.* (AC3/AC12)', () => {
  it('Stripe currently says active → writes active resolved by customer id', async () => {
    const repo = makeRepo()
    const service = makeService(repo, { subscriptions: liveSub({ status: 'active' }) })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith(
      'cus_ABC', 'active', expect.any(String),
    )
  })

  it('Stripe currently says canceled → writes canceled', async () => {
    const repo = makeRepo()
    const service = makeService(repo, { subscriptions: liveSub({ status: 'canceled' }) })
    await service.handleEvent(subscriptionEvent('customer.subscription.deleted', 'canceled'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith(
      'cus_ABC', 'canceled', expect.any(String),
    )
  })

  it('past_due → active (dunning, access kept)', async () => {
    const repo = makeRepo()
    const service = makeService(repo, { subscriptions: liveSub({ status: 'past_due' }) })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'past_due'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith(
      'cus_ABC', 'active', expect.any(String),
    )
  })

  it('paused → writes canceled (trial ended unpaid — review 2026-07-07)', async () => {
    const repo = makeRepo()
    const service = makeService(repo, { subscriptions: liveSub({ status: 'paused' }) })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'paused'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith(
      'cus_ABC', 'canceled', expect.any(String),
    )
  })

  it('incomplete → NO write (no-op, AC3), no unknown-status warning', async () => {
    const repo = makeRepo()
    const service = makeService(repo, { subscriptions: liveSub({ status: 'incomplete' }) })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'incomplete'))
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.warn).not.toHaveBeenCalled()
  })

  it('an unknown subscription status → NO write, logged', async () => {
    const repo = makeRepo()
    const service = makeService(repo, {
      subscriptions: liveSub({ status: 'some_future_status' as Stripe.Subscription.Status }),
    })
    await service.handleEvent(
      subscriptionEvent(
        'customer.subscription.updated',
        'some_future_status' as Stripe.Subscription.Status,
      ),
    )
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('a LIVE subscription with no customer field at all → no crash, logged, resolves (200)', async () => {
    const repo = makeRepo()
    // Built by hand: the live object must genuinely LACK the customer key.
    const subscriptions: StripeSubscriptions = {
      retrieve: vi.fn(async (id: string) =>
        ({ id, status: 'active' }) as unknown as Stripe.Subscription),
    }
    const service = makeService(repo, { subscriptions })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: unmatched customer (matched:false) → no throw, logged', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: false, applied: false })),
    })
    await expect(
      makeService(repo).handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).resolves.toBeUndefined()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC5: a transient repository failure → serviceUnavailable', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => { throw new Error('db down') }),
    })
    await expect(
      makeService(repo).handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).rejects.toBeInstanceOf(DomainError)
  })

  it('AC12: a PERMANENT db error (22P02) → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => {
        throw Object.assign(new Error('invalid input syntax'), { code: '22P02' })
      }),
    })
    await expect(
      makeService(repo).handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })
})

// Implementer's coverage of a branch this change INTRODUCES, not a restatement of
// the acceptance suite: the live read is a fourth SOURCE of failure and DD-42 sorts
// it into the three buckets that already existed. It is here because the alternative
// was shipping a new error-classification path that nothing exercises.
describe('SubscriptionService.handleEvent — classifying a failed live Stripe read', () => {
  it('a transient Stripe failure (network / 5xx) → serviceUnavailable so Stripe redelivers', async () => {
    const repo = makeRepo()
    const service = makeService(repo, {
      subscriptions: stripeFailure(
        Object.assign(new Error('connection error'), { type: 'StripeConnectionError' }),
      ),
    })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
  })

  it('an authentication failure is transient too (a misconfiguration we can fix) → 503', async () => {
    const repo = makeRepo()
    const service = makeService(repo, {
      subscriptions: stripeFailure(
        Object.assign(new Error('Invalid API Key'), { statusCode: 401 }),
      ),
    })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
  })

  it('resource_missing is a PERMANENT data problem → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo()
    const service = makeService(repo, {
      subscriptions: stripeFailure(
        Object.assign(new Error('No such subscription'), {
          code: 'resource_missing',
          statusCode: 404,
        }),
      ),
    })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.error).toHaveBeenCalled()
  })
})

// The journal records ONE thing: that a status write landed. These pin the rule
// against being widened back to "everything we handled" — see recordProcessed for
// why one wasted Stripe read is the right price for not closing the last door on a
// purchase somebody has already paid for.
describe('SubscriptionService.handleEvent — what reaches the event journal', () => {
  it('a landed status write IS journalled', async () => {
    const repo = makeRepo()
    const events = makeEvents()
    await makeService(repo, { events }).handleEvent(checkoutEvent())
    expect(events.markProcessed).toHaveBeenCalledWith(
      'evt_test_checkout', 'checkout.session.completed',
    )
  })

  // The two findings that returned this track, pinned. A checkout write the guard
  // refused stored NEITHER the status NOR the new customer id — the linkage sits
  // inside the same conditional UPDATE — so journalling it would leave the person
  // invisible as a payer for good, when the redelivery (a fresher stamp on our own
  // clock) would have won the comparison and landed both.
  it('a checkout write the guard refused is NOT journalled, so the redelivery can land the linkage', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({
        matched: true,
        applied: false,
        previousCustomerId: 'cus_OLD',
      })),
    })
    const events = makeEvents()
    await makeService(repo, { events }).handleEvent(checkoutEvent())
    expect(events.markProcessed).not.toHaveBeenCalled()
  })

  it('and it does not send anyone hunting a repeat checkout that never happened', async () => {
    // previousCustomerId is read BEFORE the UPDATE and comes back either way, so an
    // ungated warning would report an orphaned still-billing subscription that was
    // never created — while the real problem, the unwritten linkage, went unreported.
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({
        matched: true,
        applied: false,
        previousCustomerId: 'cus_OLD',
      })),
    })
    await makeService(repo).handleEvent(checkoutEvent())
    expect(silentLogger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('repeat checkout'),
      expect.anything(),
    )
  })

  it('a resource_missing subscription is NOT journalled, so a redelivery can still land', async () => {
    const repo = makeRepo()
    const events = makeEvents()
    const service = makeService(repo, {
      events,
      subscriptions: stripeFailure(
        Object.assign(new Error('No such subscription'), { code: 'resource_missing' }),
      ),
    })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active'))
    expect(events.markProcessed).not.toHaveBeenCalled()
  })

  it('an unmatched customer is NOT journalled (the profile may yet turn up)', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: false, applied: false })),
    })
    const events = makeEvents()
    await makeService(repo, { events }).handleEvent(
      subscriptionEvent('customer.subscription.updated', 'active'),
    )
    expect(events.markProcessed).not.toHaveBeenCalled()
  })

  it('a transient failure (503) is NOT journalled', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => { throw new Error('db down') }),
    })
    const events = makeEvents()
    await expect(
      makeService(repo, { events }).handleEvent(
        subscriptionEvent('customer.subscription.updated', 'active'),
      ),
    ).rejects.toBeInstanceOf(DomainError)
    expect(events.markProcessed).not.toHaveBeenCalled()
  })

  it('a journal write that fails after a successful status write still resolves (200)', async () => {
    const repo = makeRepo()
    const events = makeEvents({
      markProcessed: vi.fn(async () => { throw new Error('journal down') }),
    })
    await expect(
      makeService(repo, { events }).handleEvent(checkoutEvent()),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).toHaveBeenCalled()
    expect(silentLogger.error).toHaveBeenCalled()
  })
})

describe('SubscriptionService.handleEvent — other event types (AC6)', () => {
  it('an unhandled event type → no write, resolves (200)', async () => {
    const repo = makeRepo()
    const events = makeEvents()
    const service = makeService(repo, { events })
    const event = { type: 'invoice.paid', data: { object: {} } } as unknown as Stripe.Event
    await expect(service.handleEvent(event)).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    // The type is dispatched before the journal is touched, so an event we do not
    // handle never acquires a dependency on the store being reachable (C4).
    expect(events.wasProcessed).not.toHaveBeenCalled()
    expect(events.markProcessed).not.toHaveBeenCalled()
  })
})
