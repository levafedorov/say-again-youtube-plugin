// SubscriptionService (DD §5.1, §5.3) — the ONE place that turns a verified
// Stripe event into a subscription_status write. Vendor-agnostic elsewhere, but
// the DD explicitly permits THIS service to know the Stripe.Event/Session/
// Subscription types (Stripe is the boundary; re-abstracting its event shape
// would be pointless). The SDK's `webhooks`/`constructEvent` is NOT imported here
// — only the types — so verification stays in providers/stripe-webhook-verifier.ts.
//
// Three failure classes are kept strictly distinct (AC5/AC12):
//   - transient store failure  → throw serviceUnavailable → 503 → Stripe redelivers
//   - permanent DATA problem   → log + return normally     → 200 (redelivery can't
//     fix bad/missing data: no-user, malformed reference, constraint violation)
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
// result so the caller physically cannot write on a no-op event (AC3). `unknown`
// marks a status outside the known table so the caller can log the gap (a pure
// function cannot). Kept exported for direct unit testing.
export type StatusMapping = { status: MappedStatus } | { noop: true; unknown?: boolean }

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
    // `paused`: the trial ended without a payment method (review decision
    // 2026-07-07) — nothing was ever paid, so access closes like a cancellation.
    case 'paused':
      return { status: 'canceled' }
    // `incomplete`: the very first payment hasn't succeeded yet — nothing to
    // grant, nothing to revoke. No-op so we never overwrite a real status (AC3).
    case 'incomplete':
      return { noop: true }
    default:
      // A Stripe status outside the known table: never guess an access
      // grant/revoke, but surface it (`unknown`) so the caller warns instead of
      // silently doing nothing.
      return { noop: true, unknown: true }
  }
}

// profiles.user_id is a Postgres uuid: a malformed client_reference_id (the
// Payment Link query param is user-editable) would make PostgREST raise 22P02.
// That is a DATA problem, not a transient failure (AC12) — shape-check the
// extracted field before it ever reaches the database.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// PostgREST surfaces the Postgres SQLSTATE on `.code`. Class 22 (data exception,
// e.g. 22P02 invalid uuid) and class 23 (integrity constraint violation, e.g.
// 23505 on the unique stripe_customer_id index) are PERMANENT data problems —
// redelivery replays the identical failure, so per AC12 they log + 200 instead of
// 503-looping Stripe for days. Everything else stays transient → 503.
function isPermanentDbError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && (code.startsWith('22') || code.startsWith('23'))
}

export function createSubscriptionService(
  deps: SubscriptionServiceDeps,
): SubscriptionService {
  const logger = deps.logger ?? console

  // A customer id can arrive as a string, an expanded object, or be entirely
  // absent (older/newer event shapes) — normalise all of it. `== null` also
  // catches `undefined`, which a strict `=== null` would dereference.
  function customerIdOf(customer: string | { id: string } | null | undefined): string | null {
    if (customer == null) return null
    return typeof customer === 'string' ? customer : customer.id
  }

  // Shared by checkout.session.completed and checkout.session.async_payment_succeeded:
  // the latter is how a delayed payment method (which completes the session with
  // payment_status 'unpaid') eventually activates (review decision 2026-07-07).
  async function handleCheckoutSession(
    eventId: string,
    session: Stripe.Checkout.Session,
  ): Promise<void> {
    // The event fires when the SESSION completes, not when money settles. Only a
    // subscription-mode session may activate — a payment/setup-mode session on
    // the same Stripe account must never mint a subscription.
    if (session.mode !== 'subscription') {
      logger.warn('[subscription] checkout session is not subscription-mode; acknowledging', {
        eventId,
        sessionId: session.id,
        mode: session.mode,
      })
      return
    }
    // 'paid' = settled now; 'no_payment_required' = a legitimate completion with
    // nothing due today (e.g. a trial). 'unpaid' = async payment still pending —
    // do NOT activate; checkout.session.async_payment_succeeded lands here later.
    if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') {
      logger.warn('[subscription] checkout session not paid yet; awaiting async payment event', {
        eventId,
        sessionId: session.id,
        paymentStatus: session.payment_status,
      })
      return
    }
    const userId = session.client_reference_id
    const customerId = customerIdOf(session.customer)
    // Missing linkage is a DATA problem redelivery can't fix (AC12): a checkout
    // with no user reference or no customer can never be resolved. Log (with the
    // ids support needs to reconcile against the Stripe dashboard) and 200.
    if (!userId || !customerId) {
      logger.warn('[subscription] checkout session missing linkage; acknowledging', {
        eventId,
        sessionId: session.id,
        hasUserId: Boolean(userId),
        hasCustomerId: Boolean(customerId),
      })
      return
    }
    if (!UUID_RE.test(userId)) {
      logger.warn('[subscription] client_reference_id is not a UUID; acknowledging', {
        eventId,
        sessionId: session.id,
        clientReferenceId: userId,
      })
      return
    }
    let result: { matched: boolean; previousCustomerId: string | null }
    try {
      result = await deps.repository.setSubscriptionByUserId(userId, 'active', customerId)
    } catch (err) {
      if (isPermanentDbError(err)) {
        logger.error('[subscription] permanent store error on checkout write; acknowledging', {
          eventId,
          userId,
          customerId,
          err,
        })
        return
      }
      logger.error('[subscription] setSubscriptionByUserId failed', { eventId, userId }, err)
      throw serviceUnavailable('Subscription store is temporarily unavailable.', err)
    }
    // A well-formed UUID that matches no profiles row is the same class of data
    // drift as missing linkage (AC12): the customer PAID — leave a forensic trail.
    if (!result.matched) {
      logger.warn('[subscription] no profile for client_reference_id; acknowledging', {
        eventId,
        userId,
        customerId,
      })
      return
    }
    // Repeat checkout (review decision 2026-07-07): Payment Links create a NEW
    // Stripe customer per purchase, so a second buy replaces the stored id and
    // orphans the first (still-billing!) subscription. The newest paid checkout
    // wins the row, but the replacement is warned for manual reconciliation.
    if (result.previousCustomerId && result.previousCustomerId !== customerId) {
      logger.warn(
        '[subscription] repeat checkout replaced a stored stripe customer — reconcile in the Stripe dashboard',
        { eventId, userId, previousCustomerId: result.previousCustomerId, customerId },
      )
    }
  }

  return {
    async handleEvent(event) {
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
          return handleCheckoutSession(event.id, event.data.object)

        case 'customer.subscription.updated':
        case 'customer.subscription.deleted': {
          const sub = event.data.object
          const customerId = customerIdOf(sub.customer)
          if (!customerId) {
            logger.warn('[subscription] subscription event missing customer; acknowledging', {
              type: event.type,
              eventId: event.id,
              subscriptionId: sub.id,
            })
            return
          }
          const mapping = mapSubscriptionStatus(sub.status)
          if ('noop' in mapping) {
            // e.g. incomplete — never write (AC3). An unknown status is still a
            // no-op but is logged: silence here could strand a user's access.
            if (mapping.unknown) {
              logger.warn('[subscription] unknown stripe subscription status; no-op', {
                type: event.type,
                eventId: event.id,
                customerId,
                status: sub.status,
              })
            }
            return
          }

          let matched: boolean
          try {
            ;({ matched } = await deps.repository.setSubscriptionByStripeCustomerId(
              customerId,
              mapping.status,
            ))
          } catch (err) {
            if (isPermanentDbError(err)) {
              logger.error('[subscription] permanent store error on subscription write; acknowledging', {
                type: event.type,
                eventId: event.id,
                customerId,
                err,
              })
              return
            }
            logger.error(
              '[subscription] setSubscriptionByStripeCustomerId failed',
              { type: event.type, eventId: event.id, customerId },
              err,
            )
            throw serviceUnavailable('Subscription store is temporarily unavailable.', err)
          }
          // Unknown customer = data drift (AC12): no profile carries this id.
          // Redelivery won't help, so log and acknowledge (the route returns 200).
          if (!matched) {
            logger.warn('[subscription] no profile for stripe customer; acknowledging', {
              type: event.type,
              eventId: event.id,
              customerId,
            })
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
