import { describe, it, expect, vi, beforeEach } from 'vitest'
import type Stripe from 'stripe'
import {
  createSubscriptionService,
  mapSubscriptionStatus,
} from './subscription-service.js'
import { DomainError } from './errors.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'

// Mock ProfilesRepository — the service is tested against the interface only, no
// Supabase (DD-11). Both subscription writers default to a matched profile.
function makeRepo(overrides: Partial<ProfilesRepository> = {}): ProfilesRepository {
  return {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(),
    updateProfile: vi.fn(async () => {}),
    getStripeCustomerId: vi.fn(async () => null),
    setSubscriptionByUserId: vi.fn(async () => ({ matched: true, previousCustomerId: null })),
    setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: true })),
    ...overrides,
  }
}

const silentLogger = { error: vi.fn(), warn: vi.fn() }
beforeEach(() => {
  silentLogger.error.mockClear()
  silentLogger.warn.mockClear()
})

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
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(USER_UUID, 'active', 'cus_ABC')
  })

  it('checkout.session.async_payment_succeeded activates too (delayed payment settled)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({}, 'checkout.session.async_payment_succeeded'))
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(USER_UUID, 'active', 'cus_ABC')
  })

  it('normalises an expanded customer object to its id', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ customer: { id: 'cus_OBJ' } as Stripe.Customer }))
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(USER_UUID, 'active', 'cus_OBJ')
  })

  it('a non-subscription-mode session → NO write, logged (never mint a subscription)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ mode: 'payment' }))
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('payment_status unpaid (async payment pending) → NO write yet, logged', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ payment_status: 'unpaid' }))
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('payment_status no_payment_required (e.g. trial) → writes active', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ payment_status: 'no_payment_required' }))
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith(USER_UUID, 'active', 'cus_ABC')
  })

  it('AC12: missing client_reference_id → no write, logged, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(checkoutEvent({ client_reference_id: null })),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: missing customer → no write, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ customer: null }))
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
  })

  it('AC12: a malformed (non-UUID) client_reference_id → no write, logged, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(checkoutEvent({ client_reference_id: 'not-a-uuid' })),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: a valid UUID matching NO profile (matched:false) → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({ matched: false, previousCustomerId: null })),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(service.handleEvent(checkoutEvent())).resolves.toBeUndefined()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('a repeat checkout replacing a stored different customer id → warns for reconciliation', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({
        matched: true,
        previousCustomerId: 'cus_OLD',
      })),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent())
    expect(silentLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('repeat checkout'),
      expect.objectContaining({ previousCustomerId: 'cus_OLD', customerId: 'cus_ABC' }),
    )
  })

  it('re-processing the same event with the SAME customer id → no reconciliation warning (AC4)', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => ({
        matched: true,
        previousCustomerId: 'cus_ABC',
      })),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent())
    expect(silentLogger.warn).not.toHaveBeenCalled()
  })

  it('AC5: a transient repository failure → serviceUnavailable', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(service.handleEvent(checkoutEvent())).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('AC12: a PERMANENT db error (23505 unique violation) → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => {
        throw Object.assign(new Error('duplicate key'), { code: '23505' })
      }),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(service.handleEvent(checkoutEvent())).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })

  it('AC4: re-processing the same event yields an identical repo call', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent())
    await service.handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenNthCalledWith(1, USER_UUID, 'active', 'cus_ABC')
    expect(repo.setSubscriptionByUserId).toHaveBeenNthCalledWith(2, USER_UUID, 'active', 'cus_ABC')
  })
})

describe('SubscriptionService.handleEvent — customer.subscription.* (AC3/AC12)', () => {
  it('updated/active → writes active resolved by customer id', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith('cus_ABC', 'active')
  })

  it('deleted/canceled → writes canceled', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(subscriptionEvent('customer.subscription.deleted', 'canceled'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith('cus_ABC', 'canceled')
  })

  it('past_due → active (dunning, access kept)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'past_due'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith('cus_ABC', 'active')
  })

  it('paused → writes canceled (trial ended unpaid — review 2026-07-07)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'paused'))
    expect(repo.setSubscriptionByStripeCustomerId).toHaveBeenCalledWith('cus_ABC', 'canceled')
  })

  it('incomplete → NO write (no-op, AC3), no unknown-status warning', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'incomplete'))
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.warn).not.toHaveBeenCalled()
  })

  it('an unknown subscription status → NO write, logged', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(
      subscriptionEvent(
        'customer.subscription.updated',
        'some_future_status' as Stripe.Subscription.Status,
      ),
    )
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('a subscription event with NO customer field at all → no crash, logged, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    // Built by hand: the object must genuinely LACK the customer key (passing
    // `undefined` to the fixture would trigger its default value instead).
    const event = {
      id: 'evt_no_customer',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_no_cust', status: 'active' } },
    } as unknown as Stripe.Event
    await expect(service.handleEvent(event)).resolves.toBeUndefined()
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC12: unmatched customer (matched:false) → no throw, logged', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: false })),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).resolves.toBeUndefined()
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('AC5: a transient repository failure → serviceUnavailable', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).rejects.toBeInstanceOf(DomainError)
  })

  it('AC12: a PERMANENT db error (22P02) → no throw, logged, resolves (200)', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => {
        throw Object.assign(new Error('invalid input syntax'), { code: '22P02' })
      }),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })
})

describe('SubscriptionService.handleEvent — other event types (AC6)', () => {
  it('an unhandled event type → no write, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    const event = { type: 'invoice.paid', data: { object: {} } } as unknown as Stripe.Event
    await expect(service.handleEvent(event)).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
  })
})
