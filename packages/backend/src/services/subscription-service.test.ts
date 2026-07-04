import { describe, it, expect, vi } from 'vitest'
import type Stripe from 'stripe'
import {
  createSubscriptionService,
  mapSubscriptionStatus,
} from './subscription-service.js'
import { DomainError } from './errors.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'

// Mock ProfilesRepository — the service is tested against the interface only, no
// Supabase (DD-11). setSubscriptionByStripeCustomerId defaults to matched:true.
function makeRepo(overrides: Partial<ProfilesRepository> = {}): ProfilesRepository {
  return {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(),
    updateProfile: vi.fn(async () => {}),
    setSubscriptionByUserId: vi.fn(async () => {}),
    setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: true })),
    ...overrides,
  }
}

const silentLogger = { error: vi.fn(), warn: vi.fn() }

function checkoutEvent(
  overrides: Partial<Stripe.Checkout.Session> = {},
): Stripe.Event {
  return {
    type: 'checkout.session.completed',
    data: {
      object: {
        client_reference_id: 'user-uuid-123',
        customer: 'cus_ABC',
        ...overrides,
      } as Stripe.Checkout.Session,
    },
  } as Stripe.Event
}

function subscriptionEvent(
  type: 'customer.subscription.updated' | 'customer.subscription.deleted',
  status: Stripe.Subscription.Status,
  customer: string | { id: string } = 'cus_ABC',
): Stripe.Event {
  return {
    type,
    data: { object: { customer, status } as Stripe.Subscription },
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
  it('incomplete → no-op', () => {
    expect(mapSubscriptionStatus('incomplete')).toEqual({ noop: true })
  })
})

describe('SubscriptionService.handleEvent — checkout.session.completed (AC2)', () => {
  it('resolves the user via client_reference_id and writes active + customer id', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith('user-uuid-123', 'active', 'cus_ABC')
  })

  it('normalises an expanded customer object to its id', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ customer: { id: 'cus_OBJ' } as Stripe.Customer }))
    expect(repo.setSubscriptionByUserId).toHaveBeenCalledWith('user-uuid-123', 'active', 'cus_OBJ')
  })

  it('AC12: missing client_reference_id → no write, logged, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(checkoutEvent({ client_reference_id: null })),
    ).resolves.toBeUndefined()
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
  })

  it('AC12: missing customer → no write, resolves (200)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent({ customer: null }))
    expect(repo.setSubscriptionByUserId).not.toHaveBeenCalled()
  })

  it('AC5: a repository failure → serviceUnavailable', async () => {
    const repo = makeRepo({
      setSubscriptionByUserId: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(service.handleEvent(checkoutEvent())).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('AC4: re-processing the same event yields an identical repo call', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(checkoutEvent())
    await service.handleEvent(checkoutEvent())
    expect(repo.setSubscriptionByUserId).toHaveBeenNthCalledWith(1, 'user-uuid-123', 'active', 'cus_ABC')
    expect(repo.setSubscriptionByUserId).toHaveBeenNthCalledWith(2, 'user-uuid-123', 'active', 'cus_ABC')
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

  it('incomplete → NO write (no-op, AC3)', async () => {
    const repo = makeRepo()
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await service.handleEvent(subscriptionEvent('customer.subscription.updated', 'incomplete'))
    expect(repo.setSubscriptionByStripeCustomerId).not.toHaveBeenCalled()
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

  it('AC5: a repository failure → serviceUnavailable', async () => {
    const repo = makeRepo({
      setSubscriptionByStripeCustomerId: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createSubscriptionService({ repository: repo, logger: silentLogger })
    await expect(
      service.handleEvent(subscriptionEvent('customer.subscription.updated', 'active')),
    ).rejects.toBeInstanceOf(DomainError)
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
