// StripeSubscriptions boundary (DD-42, DW-44). This is the ONLY file that touches
// the Stripe SDK's `subscriptions.retrieve` — the exact analogue of
// stripe-webhook-verifier.ts wrapping `webhooks.constructEvent` and
// stripe-billing-portal.ts wrapping `billingPortal.sessions.create`. The
// SubscriptionService depends on this interface, so it stays SDK-free and fully
// mockable in tests (no real STRIPE_SECRET_KEY, no network).
//
// Why this exists at all: the webhook stops believing the payload it was handed.
// Stripe does not guarantee delivery order, so the status carried by an event is
// only ever "what was true when this event was generated" — which may be older
// than what we already know. Re-reading the subscription makes arrival order stop
// mattering, and it is the one thing that also closes the case where a
// cancellation outruns the first purchase (DD-42).
//
// Widening StripeWebhookVerifier to also retrieve subscriptions was considered and
// rejected in DD-42: "verify a signature" and "read a subscription" are different
// jobs, and merging them to dodge one wiring line would leave a boundary that lies
// about what it is.
import type Stripe from 'stripe'

export interface StripeSubscriptions {
  // Current state, read live. Throws the raw Stripe error — the SubscriptionService
  // is the one place that classifies it, and DD-42 sorts this new source of failure
  // into the three failure classes that already existed: `resource_missing` is a
  // permanent data problem (log + 200), everything else — network, timeout, 5xx,
  // rate limit, authentication — is transient (503, and Stripe redelivers).
  retrieve(subscriptionId: string): Promise<Stripe.Subscription>
}

// Reuse the single `stripe` instance built once in index.ts (do NOT construct a
// second client). No new secret and nothing new in config/env.ts: the client this
// wraps is the one the webhook verifier and the billing portal already share.
export function createStripeSubscriptions(stripe: Stripe): StripeSubscriptions {
  return {
    async retrieve(subscriptionId) {
      // No `expand`: the two fields this system reads — `status` and `customer` —
      // are on the bare object, and `customer` is normalised from either a string
      // id or an expanded object by the service.
      return await stripe.subscriptions.retrieve(subscriptionId)
    },
  }
}
