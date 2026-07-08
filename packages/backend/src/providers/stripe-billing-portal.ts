// BillingPortalProvider boundary (Story 4.3, AC9). This is the ONLY file that
// touches the Stripe SDK's `billingPortal.sessions.create` — the exact analogue
// of stripe-webhook-verifier.ts wrapping `webhooks.constructEvent`. The route and
// BillingService depend on this interface, so they stay SDK-free and fully
// mockable in tests (no real STRIPE_SECRET_KEY, no network).
//
// Prerequisite (Lev's deploy gate): the Customer Portal must be activated +
// configured in the Stripe Dashboard (test-mode sandbox) or `sessions.create`
// errors upstream. That failure surfaces as the BillingService's 503, not here.
import type Stripe from 'stripe'

export interface BillingPortalProvider {
  // Mint a short-lived Customer Portal session for an existing Stripe customer and
  // return its one-time `url` (https://billing.stripe.com/...). Throws whatever the
  // Stripe SDK throws (network / portal-not-configured / unknown customer) — the
  // BillingService maps that to a transient serviceUnavailable (503).
  createSession(customerId: string): Promise<{ url: string }>
}

// Reuse the single `stripe` instance built once in index.ts (do NOT construct a
// second client). `returnUrl` is STRIPE_PORTAL_RETURN_URL — the public https URL
// Stripe returns the user to after they close the portal.
export function createStripeBillingPortal(
  stripe: Stripe,
  returnUrl: string,
): BillingPortalProvider {
  return {
    async createSession(customerId) {
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
      })
      return { url: session.url }
    },
  }
}
