// StripeWebhookVerifier boundary (DD §5.1/§5.2, AC1/AC7/AC9). This is the ONLY
// file that touches the Stripe SDK's `webhooks.constructEvent`. It maps the SDK's
// signature-verification failure to the shared `validationFailed` domain error, so
// the route and service stay SDK-free and fully mockable (no real secret, no
// network) — same inject-a-collaborator discipline as IdentityProvider.
import type Stripe from 'stripe'
import { validationFailed } from '../services/errors.js'

export interface StripeWebhookVerifier {
  // Verify the raw request body against the Stripe signature header and return
  // the typed event. Throws `validationFailed` (→ 400) on a missing/invalid
  // signature (AC1). rawBody MUST be the exact bytes Stripe sent — never a
  // JSON-parsed-and-reserialised body — or the HMAC won't match (AC7).
  constructEvent(rawBody: string, signature: string | null): Stripe.Event
}

export function createStripeWebhookVerifier(
  stripe: Stripe,
  webhookSecret: string,
): StripeWebhookVerifier {
  return {
    constructEvent(rawBody, signature) {
      // A missing/blank signature is treated exactly like an invalid one (AC1) —
      // fail before even calling the SDK.
      if (signature === null || signature === '') {
        throw validationFailed('Missing Stripe signature.')
      }
      try {
        // Sync verification is correct on Node's crypto (constructEventAsync is
        // only for async-crypto runtimes like Cloudflare Workers). Pure local
        // HMAC — no network, apiVersion-independent.
        return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret)
      } catch (err) {
        // StripeSignatureVerificationError (or any construct failure) → 400. The
        // real cause is kept for server-side logging only, never serialized.
        throw validationFailed('Invalid Stripe signature.', err)
      }
    },
  }
}
