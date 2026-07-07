import { describe, it, expect, vi } from 'vitest'
import type Stripe from 'stripe'
import { createStripeWebhookVerifier } from './stripe-webhook-verifier.js'
import { DomainError } from '../services/errors.js'

// The verifier is unit-tested against a MOCKED `stripe` object — no real SDK
// crypto, no STRIPE_WEBHOOK_SECRET, no network (AC9). We only assert the boundary
// contract: pass the raw body/sig through, and map any construct failure (or a
// null signature) to a validation_failed DomainError (→ 400, AC1).
function makeStripe(constructEvent: ReturnType<typeof vi.fn>) {
  return { webhooks: { constructEvent } } as unknown as Stripe
}

const SECRET = 'whsec_test_secret'

describe('createStripeWebhookVerifier', () => {
  it('returns the event on a valid signature, passing raw body + sig + secret through (AC7)', () => {
    const event = { id: 'evt_123', type: 'checkout.session.completed' } as Stripe.Event
    const constructEvent = vi.fn(() => event)
    const verifier = createStripeWebhookVerifier(makeStripe(constructEvent), SECRET)

    const result = verifier.constructEvent('{"raw":"body"}', 'sig-header')

    expect(result).toBe(event)
    expect(constructEvent).toHaveBeenCalledWith('{"raw":"body"}', 'sig-header', SECRET)
  })

  it('maps a thrown constructEvent to validation_failed (bad signature → 400, AC1)', () => {
    const constructEvent = vi.fn(() => {
      throw new Error('No signatures found matching the expected signature')
    })
    const verifier = createStripeWebhookVerifier(makeStripe(constructEvent), SECRET)

    try {
      verifier.constructEvent('{"raw":"body"}', 'bad-sig')
      expect.unreachable('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError)
      expect((err as DomainError).code).toBe('validation_failed')
    }
  })

  it('rejects a null signature as validation_failed WITHOUT calling the SDK (AC1)', () => {
    const constructEvent = vi.fn()
    const verifier = createStripeWebhookVerifier(makeStripe(constructEvent), SECRET)

    try {
      verifier.constructEvent('{"raw":"body"}', null)
      expect.unreachable('should have thrown')
    } catch (err) {
      expect((err as DomainError).code).toBe('validation_failed')
    }
    expect(constructEvent).not.toHaveBeenCalled()
  })

  it('rejects a blank signature as validation_failed WITHOUT calling the SDK (AC1)', () => {
    const constructEvent = vi.fn()
    const verifier = createStripeWebhookVerifier(makeStripe(constructEvent), SECRET)

    expect(() => verifier.constructEvent('{"raw":"body"}', '')).toThrow(DomainError)
    expect(constructEvent).not.toHaveBeenCalled()
  })
})
