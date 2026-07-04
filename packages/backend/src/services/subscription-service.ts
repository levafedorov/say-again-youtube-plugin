// SubscriptionService (DD §5.1, §5.3) — the ONE place that turns a verified
// Stripe event into a subscription_status write. Vendor-agnostic elsewhere, but
// the DD explicitly permits THIS service to know the Stripe.Event/Session/
// Subscription types (Stripe is the boundary; re-abstracting its event shape
// would be pointless). The SDK's `webhooks`/`constructEvent` is NOT imported here
// — only the types — so verification stays in providers/stripe-webhook-verifier.ts.
//
// Three failure classes are kept strictly distinct (AC5/AC12):
//   - transient store failure  → throw serviceUnavailable → 503 → Stripe redelivers
//   - resolved-to-no-user      → log + return normally     → 200 (redelivery can't fix data drift)
//   - unhandled event type     → return without action     → 200 (AC6)
import type Stripe from 'stripe'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import { serviceUnavailable } from './errors.js'

export interface SubscriptionService {
  handleEvent(event: Stripe.Event): Promise<void>
}

export interface SubscriptionServiceDeps {
  repository: ProfilesRepository
  logger?: Pick<Console, 'error' | 'warn'>
}

// Our internal subscription_status vocabulary (DD §5.3 / §6): free | active |
// canceled. `free` is the DB default and is never written by this webhook — the
// webhook only ever promotes to active or demotes to canceled.
type MappedStatus = 'active' | 'canceled'

// Pure mapping of a Stripe subscription status → our status, as a discriminated
// result so the caller physically cannot write on an `incomplete` (no-op) event
// (AC3). Kept exported for direct unit testing.
export type StatusMapping = { status: MappedStatus } | { noop: true }

export function mapSubscriptionStatus(
  stripeStatus: Stripe.Subscription.Status,
): StatusMapping {
  switch (stripeStatus) {
    case 'active':
    case 'trialing':
      return { status: 'active' }
    // Dunning: Stripe is still retrying payment — do NOT cut access while it
    // does, keep the user active until it gives up (→ canceled below) (AC3).
    case 'past_due':
    case 'unpaid':
      return { status: 'active' }
    case 'canceled':
    case 'incomplete_expired':
      return { status: 'canceled' }
    // `incomplete`: the very first payment hasn't succeeded yet — nothing to
    // grant, nothing to revoke. No-op so we never overwrite a real status (AC3).
    case 'incomplete':
      return { noop: true }
    default:
      // Any future Stripe status we don't recognise: treat as no-op rather than
      // guessing an access grant/revoke.
      return { noop: true }
  }
}

export function createSubscriptionService(
  deps: SubscriptionServiceDeps,
): SubscriptionService {
  const logger = deps.logger ?? console

  // A customer id can arrive as a string or an expanded object — normalise.
  function customerIdOf(customer: string | { id: string } | null): string | null {
    if (customer === null) return null
    return typeof customer === 'string' ? customer : customer.id
  }

  return {
    async handleEvent(event) {
      switch (event.type) {
        case 'checkout.session.completed': {
          const session = event.data.object
          const userId = session.client_reference_id
          const customerId = customerIdOf(session.customer)
          // Missing linkage is a DATA problem redelivery can't fix (AC12): a
          // checkout with no user reference or no customer can never be resolved.
          // Log and acknowledge (200) instead of retrying forever.
          if (!userId || !customerId) {
            logger.warn(
              '[subscription] checkout.session.completed missing linkage; acknowledging',
              { hasUserId: Boolean(userId), hasCustomerId: Boolean(customerId) },
            )
            return
          }
          try {
            await deps.repository.setSubscriptionByUserId(userId, 'active', customerId)
          } catch (err) {
            logger.error('[subscription] setSubscriptionByUserId failed', err)
            throw serviceUnavailable('Subscription store is temporarily unavailable.', err)
          }
          return
        }

        case 'customer.subscription.updated':
        case 'customer.subscription.deleted': {
          const sub = event.data.object
          const customerId = customerIdOf(sub.customer)
          if (!customerId) {
            logger.warn(
              '[subscription] subscription event missing customer; acknowledging',
              { type: event.type },
            )
            return
          }
          const mapping = mapSubscriptionStatus(sub.status)
          if ('noop' in mapping) return // e.g. incomplete — never write (AC3)

          let matched: boolean
          try {
            ;({ matched } = await deps.repository.setSubscriptionByStripeCustomerId(
              customerId,
              mapping.status,
            ))
          } catch (err) {
            logger.error('[subscription] setSubscriptionByStripeCustomerId failed', err)
            throw serviceUnavailable('Subscription store is temporarily unavailable.', err)
          }
          // Unknown customer = data drift (AC12): no profile carries this id.
          // Redelivery won't help, so log and acknowledge (the route returns 200).
          if (!matched) {
            logger.warn(
              '[subscription] no profile for stripe customer; acknowledging',
              { type: event.type },
            )
          }
          return
        }

        // Any other event type (AC6): acknowledge with no action; the route 200s.
        default:
          return
      }
    },
  }
}
