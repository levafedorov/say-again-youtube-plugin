// BillingService (Story 4.3, AC2/AC3/AC8–AC11): vendor-agnostic orchestration for
// POST /billing/portal. Mirrors profiles-service.ts / subscription-service.ts —
// depends only on interfaces (the BillingPortalProvider + the ProfilesRepository),
// so it is unit-testable with no real Stripe SDK and no STRIPE_SECRET_KEY (AC9).
//
// It WRITES NOTHING: the portal cancel flows back through 4.1's webhook, not here.
// stripe_customer_id is read internal-only (AC10) and never surfaced to the client.
import type { BillingPortalProvider } from '../providers/stripe-billing-portal.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import { notFound, serviceUnavailable } from './errors.js'

export interface BillingService {
  // Resolve the caller's Stripe customer id (from the JWT-resolved userId, never a
  // body) and mint a Customer Portal session URL. Throws:
  //   - notFound (404) when the user never subscribed (no stripe_customer_id) — AC3
  //   - serviceUnavailable (503) on a transient store-read OR Stripe-side failure
  createPortalSession(userId: string): Promise<{ url: string }>
}

export interface BillingServiceDeps {
  portal: BillingPortalProvider
  repository: ProfilesRepository
  logger?: Pick<Console, 'error'>
}

export function createBillingService(deps: BillingServiceDeps): BillingService {
  const logger = deps.logger ?? console

  return {
    async createPortalSession(userId) {
      // (1) Read the stored customer id. A transient store failure is a DISTINCT
      // error class from "never subscribed": map it to 503 (retryable) and NEVER
      // let it collapse into the 404 below (same deliberate-error-class discipline
      // as 4.1's AC12 / the limit_reached backstop). The notFound throw lives
      // OUTSIDE this try/catch so it can never be swallowed into a 503.
      let customerId: string | null
      try {
        customerId = await deps.repository.getStripeCustomerId(userId)
      } catch (err) {
        logger.error('[billing] getStripeCustomerId failed', err)
        throw serviceUnavailable('Billing storage is temporarily unavailable.', err)
      }

      // (2) No customer id → the user never subscribed (AC3/AC11). Thrown BEFORE any
      // Stripe call, as a not_found (404) — never a crash, never a broken portal.
      if (!customerId) {
        throw notFound('No billing account found.')
      }

      // (3) Mint the portal session. A Stripe-side failure (network, or the portal
      // not yet activated/configured in the Dashboard) is transient/upstream → 503,
      // which the client can retry. It is NOT a 404 (only the store read is).
      try {
        return await deps.portal.createSession(customerId)
      } catch (err) {
        logger.error('[billing] createSession failed', err)
        throw serviceUnavailable('Billing portal is temporarily unavailable.', err)
      }
    },
  }
}
