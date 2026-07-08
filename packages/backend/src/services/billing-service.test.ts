// BillingService unit tests (Story 4.3, AC2/AC3/AC9/AC11). Bare unit: a mocked
// ProfilesRepository + a fake BillingPortalProvider — no real Stripe SDK, no
// STRIPE_SECRET_KEY, no network (AC9). Asserts the deliberate error classes:
// null customer id → notFound (404, before any Stripe call); a store read failure
// → serviceUnavailable (503), never conflated with not_found; a Stripe-side
// failure → serviceUnavailable (503).
import { describe, it, expect, vi } from 'vitest'
import { createBillingService } from './billing-service.js'
import { DomainError } from './errors.js'
import type { BillingPortalProvider } from '../providers/stripe-billing-portal.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'

const silentLogger = { error: vi.fn() }

function makePortal(overrides: Partial<BillingPortalProvider> = {}): BillingPortalProvider {
  return {
    createSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/session_123' })),
    ...overrides,
  }
}

// Only getStripeCustomerId matters here; the other methods are never called.
function makeRepo(getStripeCustomerId: ProfilesRepository['getStripeCustomerId']): ProfilesRepository {
  return {
    mergeSettings: vi.fn(),
    getProfile: vi.fn(),
    updateProfile: vi.fn(),
    getStripeCustomerId,
    setSubscriptionByUserId: vi.fn(),
    setSubscriptionByStripeCustomerId: vi.fn(),
  } as unknown as ProfilesRepository
}

describe('BillingService.createPortalSession', () => {
  it('AC2: customer id present → returns { url } and calls createSession with it', async () => {
    const portal = makePortal()
    const repo = makeRepo(vi.fn(async () => 'cus_abc'))
    const service = createBillingService({ portal, repository: repo, logger: silentLogger })

    const result = await service.createPortalSession('user-1')

    expect(result).toEqual({ url: 'https://billing.stripe.com/session_123' })
    expect(portal.createSession).toHaveBeenCalledWith('cus_abc')
  })

  it('AC3/AC11: null customer id → notFound thrown, createSession NOT called', async () => {
    const portal = makePortal()
    const repo = makeRepo(vi.fn(async () => null))
    const service = createBillingService({ portal, repository: repo, logger: silentLogger })

    await expect(service.createPortalSession('user-1')).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(portal.createSession).not.toHaveBeenCalled()
  })

  it('AC11: a store read failure → serviceUnavailable (503), NOT not_found', async () => {
    const portal = makePortal()
    const repo = makeRepo(vi.fn(async () => { throw new Error('db down') }))
    const service = createBillingService({ portal, repository: repo, logger: silentLogger })

    await expect(service.createPortalSession('user-1')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
    expect(portal.createSession).not.toHaveBeenCalled()
  })

  it('a Stripe-side createSession failure → serviceUnavailable (503)', async () => {
    const portal = makePortal({
      createSession: vi.fn(async () => { throw new Error('portal not configured') }),
    })
    const repo = makeRepo(vi.fn(async () => 'cus_abc'))
    const service = createBillingService({ portal, repository: repo, logger: silentLogger })

    const err = await service.createPortalSession('user-1').catch((e) => e)
    expect(err).toBeInstanceOf(DomainError)
    expect(err.code).toBe('service_unavailable')
  })
})
