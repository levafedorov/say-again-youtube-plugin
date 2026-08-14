// SubscriptionService (DD §5.1, §5.3, DD-42) — the ONE place that turns a verified
// Stripe event into a subscription_status write. Vendor-agnostic elsewhere, but
// the DD explicitly permits THIS service to know the Stripe.Event/Session/
// Subscription types (Stripe is the boundary; re-abstracting its event shape
// would be pointless). The SDK's `webhooks`/`constructEvent` is NOT imported here
// — only the types — so verification stays in providers/stripe-webhook-verifier.ts
// and the live read stays in providers/stripe-subscriptions.ts.
//
// SINCE DD-42 (DW-44) THE EVENT PAYLOAD IS NOT TRUSTED AS A STATEMENT OF FACT.
// Stripe does not guarantee delivery order and retries a failed delivery for up to
// three days, so the status an event carries is only "what was true when this event
// was generated" — which may be older than what we already know. On every event that
// would change subscription_status the subscription is RE-READ from Stripe and the
// status written is the one mapped from THAT read, so arrival order stops mattering.
// Two supports go with it:
//   * the write is conditional on `subscription_synced_at`, stamped at the moment WE
//     read from Stripe and compared with a strict `<` inside the SQL function — this
//     closes the concurrent-handler window that re-reading alone leaves open;
//   * the `event.id` journal is CHECKED before processing and WRITTEN after a status
//     write has actually LANDED — never before, and never for a delivery that wrote
//     nothing (see recordProcessed below: the order and the narrowness are both
//     decisions, not details).
// Nothing here reads `event.created`: it is second-resolution, and a cancel flow
// genuinely emits customer.subscription.updated and .deleted inside the same second,
// where a strict `<` drops the second event and a `<=` restores last-writer-wins.
// There is no correct answer to that tie, so the field is not used to order anything.
//
// The failure classes are kept strictly distinct (AC5/AC12/C4). The Stripe read adds
// a fourth SOURCE of failure and DD-42 sorts it into the same three BUCKETS:
//   - transient store failure          → throw serviceUnavailable → 503 → redelivery
//   - transient Stripe failure         → same bucket: network, timeout, 5xx, rate
//     limit, authentication/permission (a misconfiguration we can fix, and we want
//     the redelivery once we have)
//   - permanent DATA problem           → log + return normally → 200 (redelivery
//     can't fix bad/missing data: no-user, malformed reference, constraint
//     violation, and now a `resource_missing` subscription)
//   - unhandled event type             → return without action → 200 (AC6)
import type Stripe from 'stripe'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import type { StripeSubscriptions } from '../providers/stripe-subscriptions.js'
import type { StripeEventsRepository } from '../providers/stripe-events-repository.js'
import { serviceUnavailable } from './errors.js'

export interface SubscriptionService {
  handleEvent(event: Stripe.Event): Promise<void>
}

export interface SubscriptionServiceDeps {
  repository: ProfilesRepository
  // DD-42: the live read that makes arrival order irrelevant.
  subscriptions: StripeSubscriptions
  // DD-42: the event.id journal that makes a redelivery cost nothing.
  events: StripeEventsRepository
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
//
// Since DD-42 the status handed to this function is the one read LIVE from Stripe,
// never the one carried by the event.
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

// The Stripe SDK puts its machine-readable reason on `.code` and the HTTP status on
// `.statusCode`. Per DD-42 exactly ONE Stripe failure is permanent: the subscription
// is not there. A cancelled subscription stays retrievable from Stripe with
// `status: 'canceled'`, so a 404 here means genuine drift and a redelivery would
// replay it identically. EVERYTHING ELSE — network, timeout, 5xx, rate limit,
// authentication, permission — is transient: the answer will be there later, and a
// misconfiguration is one we can fix while Stripe keeps redelivering.
function isMissingStripeResource(err: unknown): boolean {
  const e = err as { code?: unknown; statusCode?: unknown } | null
  return e?.code === 'resource_missing' || e?.statusCode === 404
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

  // `session.subscription` has the same three shapes as `customer`.
  function subscriptionIdOf(
    subscription: string | { id: string } | null | undefined,
  ): string | null {
    if (subscription == null) return null
    const id = typeof subscription === 'string' ? subscription : subscription.id
    return typeof id === 'string' && id !== '' ? id : null
  }

  // THE LIVE READ (DD-42). Returns null when the subscription is a permanent data
  // problem (already logged — the caller returns and the route answers 200); throws
  // serviceUnavailable on anything transient, so Stripe redelivers.
  //
  // The stamp is taken AFTER the read returns, on our own clock. That is the closest
  // honest reading of "the moment we observed this state": Stripe evaluates the
  // request at its own end, so the observation sits near the end of the round trip,
  // not at its beginning. Stamping before the call would let a slow read that saw
  // NEWER state carry an older stamp and lose to a fast read that saw older state —
  // which on a cancellation is the money-losing direction.
  async function readSubscriptionLive(
    context: { eventId: string; type: string },
    subscriptionId: string,
  ): Promise<{ subscription: Stripe.Subscription; syncedAt: string } | null> {
    try {
      const subscription = await deps.subscriptions.retrieve(subscriptionId)
      return { subscription, syncedAt: new Date().toISOString() }
    } catch (err) {
      if (isMissingStripeResource(err)) {
        logger.error('[subscription] stripe has no such subscription; acknowledging', {
          ...context,
          subscriptionId,
          err,
        })
        return null
      }
      logger.error(
        '[subscription] reading the subscription from stripe failed',
        { ...context, subscriptionId },
        err,
      )
      throw serviceUnavailable('Stripe is temporarily unavailable.', err)
    }
  }

  // Shared by checkout.session.completed and checkout.session.async_payment_succeeded:
  // the latter is how a delayed payment method (which completes the session with
  // payment_status 'unpaid') eventually activates (review decision 2026-07-07).
  //
  // THIS ARM RE-READS TOO, AND THAT IS THE HALF THAT LOSES MONEY IF IT DOESN'T.
  // DW-44's second window is a first purchase where customer.subscription.deleted
  // outruns checkout.session.completed: the `.deleted` resolves the user by
  // stripe_customer_id, which has not been stored yet, so it matches no row and is
  // dropped — there is nothing for any timestamp to compare against. The window
  // closes only because the checkout event, when it is finally handled, reads the
  // subscription live, finds it already `canceled`, and writes `canceled`. A version
  // of this fix that re-read only on the customer.subscription.* arm would leave the
  // window wide open while looking finished.
  // Returns whether a status write LANDED — the only thing the journal records (see
  // recordProcessed). Every early return below is a "no", including the ones we
  // classify as permanent.
  async function handleCheckoutSession(
    eventId: string,
    type: string,
    session: Stripe.Checkout.Session,
  ): Promise<boolean> {
    // The event fires when the SESSION completes, not when money settles. Only a
    // subscription-mode session may activate — a payment/setup-mode session on
    // the same Stripe account must never mint a subscription.
    if (session.mode !== 'subscription') {
      logger.warn('[subscription] checkout session is not subscription-mode; acknowledging', {
        eventId,
        sessionId: session.id,
        mode: session.mode,
      })
      return false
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
      return false
    }
    const userId = session.client_reference_id
    // Missing user linkage is a DATA problem redelivery can't fix (AC12): a checkout
    // with no user reference can never be resolved. Log (with the ids support needs
    // to reconcile against the Stripe dashboard) and 200.
    if (!userId) {
      logger.warn('[subscription] checkout session missing client_reference_id; acknowledging', {
        eventId,
        sessionId: session.id,
      })
      return false
    }
    if (!UUID_RE.test(userId)) {
      logger.warn('[subscription] client_reference_id is not a UUID; acknowledging', {
        eventId,
        sessionId: session.id,
        clientReferenceId: userId,
      })
      return false
    }
    // The one thing this arm still takes from the payload: WHICH subscription to go
    // and look at. That is an address, not a fact about its state. A completed, paid
    // subscription-mode session always carries one; its absence is data drift.
    const subscriptionId = subscriptionIdOf(session.subscription)
    if (!subscriptionId) {
      logger.warn('[subscription] paid checkout session carries no subscription; acknowledging', {
        eventId,
        sessionId: session.id,
        userId,
      })
      return false
    }
    const read = await readSubscriptionLive({ eventId, type }, subscriptionId)
    if (read === null) return false
    const { subscription, syncedAt } = read
    // The customer id comes from the LIVE subscription, not from the session: it is
    // the id every later customer.subscription.* event will carry, so it is the one
    // that has to be stored for those events to resolve this user at all.
    const customerId = customerIdOf(subscription.customer)
    if (!customerId) {
      logger.warn('[subscription] live subscription has no customer; acknowledging', {
        eventId,
        sessionId: session.id,
        userId,
        subscriptionId,
      })
      return false
    }
    const mapping = mapSubscriptionStatus(subscription.status)
    if ('noop' in mapping) {
      // Practically unreachable on this arm — we only get here with payment_status
      // 'paid' or 'no_payment_required', which means Stripe has already moved the
      // subscription to active/trialing. If it ever IS reached (an `incomplete` or a
      // status outside our table) the rule from AC3 still holds: never guess an
      // access grant. The consequence is stated rather than hidden — the customer id
      // is not stored either, so later subscription events for this account cannot
      // resolve it, which is exactly why this is logged loudly instead of returning
      // in silence.
      logger.error('[subscription] live subscription is not in a writable state; no linkage stored', {
        eventId,
        sessionId: session.id,
        userId,
        subscriptionId,
        status: subscription.status,
        unknownStatus: Boolean(mapping.unknown),
      })
      return false
    }
    let result: { matched: boolean; applied: boolean; previousCustomerId: string | null }
    try {
      result = await deps.repository.setSubscriptionByUserId(
        userId,
        mapping.status,
        customerId,
        syncedAt,
      )
    } catch (err) {
      if (isPermanentDbError(err)) {
        logger.error('[subscription] permanent store error on checkout write; acknowledging', {
          eventId,
          userId,
          customerId,
          err,
        })
        return false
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
      return false
    }
    // A matched row whose UPDATE the guard refused. NOT an error — some other
    // delivery for this profile wrote with a fresher stamp — but on THIS arm it also
    // means the new stripe_customer_id was not stored, because the linkage sits
    // inside the same conditional UPDATE. Returning false keeps the event out of the
    // journal, so Stripe's redelivery (a fresh Stripe read, therefore a fresher
    // stamp on our own clock, therefore a comparison it WINS) lands both the status
    // and the linkage. Logged because it is rare enough that a sudden run of these
    // would be worth seeing, and silence here once cost the linkage outright.
    if (!result.applied) {
      logger.warn(
        '[subscription] checkout write lost the sync comparison; NOT journalled so the redelivery can land it',
        { eventId, userId, customerId, syncedAt },
      )
      return false
    }
    // Repeat checkout (review decision 2026-07-07): Payment Links create a NEW
    // Stripe customer per purchase, so a second buy replaces the stored id and
    // orphans the first (still-billing!) subscription. The newest paid checkout
    // wins the row, but the replacement is warned for manual reconciliation.
    //
    // Gated on `applied` for the same reason the journal is: `previousCustomerId` is
    // read BEFORE the UPDATE and comes back whether or not the UPDATE fired, so
    // warning without this check sends somebody into the Stripe dashboard hunting an
    // orphaned still-billing subscription that was never created — while the real
    // problem in that case, the linkage not being written, goes unreported.
    if (result.previousCustomerId && result.previousCustomerId !== customerId) {
      logger.warn(
        '[subscription] repeat checkout replaced a stored stripe customer — reconcile in the Stripe dashboard',
        { eventId, userId, previousCustomerId: result.previousCustomerId, customerId },
      )
    }
    // The status write landed — the one outcome the journal records.
    return true
  }

  // customer.subscription.updated / .deleted. The event tells us WHICH subscription
  // changed; everything we act on — its status and its customer — comes from the
  // live read, so two events delivered in either order land on the same state.
  // Returns whether a status write LANDED — see handleCheckoutSession and
  // recordProcessed. Every early return below is a "no".
  async function handleSubscriptionEvent(
    eventId: string,
    type: string,
    sub: Stripe.Subscription,
  ): Promise<boolean> {
    const subscriptionId = subscriptionIdOf(sub?.id)
    if (!subscriptionId) {
      logger.warn('[subscription] subscription event has no subscription id; acknowledging', {
        type,
        eventId,
      })
      return false
    }
    const read = await readSubscriptionLive({ eventId, type }, subscriptionId)
    if (read === null) return false
    const { subscription, syncedAt } = read
    const customerId = customerIdOf(subscription.customer)
    if (!customerId) {
      logger.warn('[subscription] live subscription has no customer; acknowledging', {
        type,
        eventId,
        subscriptionId,
      })
      return false
    }
    const mapping = mapSubscriptionStatus(subscription.status)
    if ('noop' in mapping) {
      // e.g. incomplete — never write (AC3). An unknown status is still a
      // no-op but is logged: silence here could strand a user's access.
      if (mapping.unknown) {
        logger.warn('[subscription] unknown stripe subscription status; no-op', {
          type,
          eventId,
          customerId,
          status: subscription.status,
        })
      }
      return false
    }

    let matched: boolean
    let applied: boolean
    try {
      ;({ matched, applied } = await deps.repository.setSubscriptionByStripeCustomerId(
        customerId,
        mapping.status,
        syncedAt,
      ))
    } catch (err) {
      if (isPermanentDbError(err)) {
        logger.error('[subscription] permanent store error on subscription write; acknowledging', {
          type,
          eventId,
          customerId,
          err,
        })
        return false
      }
      logger.error(
        '[subscription] setSubscriptionByStripeCustomerId failed',
        { type, eventId, customerId },
        err,
      )
      throw serviceUnavailable('Subscription store is temporarily unavailable.', err)
    }
    // Unknown customer = data drift (AC12): no profile carries this id. NOTE this is
    // NOT the same as "the write was skipped": an event whose read lost the
    // monotonic comparison returns matched:true and writes nothing, which is the
    // correct outcome and nothing for a human to reconcile.
    // Redelivery won't help here, so log and acknowledge (the route returns 200).
    if (!matched) {
      logger.warn('[subscription] no profile for stripe customer; acknowledging', {
        type,
        eventId,
        customerId,
      })
      // Nothing was written, so nothing is journalled: if the profile turns up
      // within Stripe's three days of redeliveries, the next one can still land.
      return false
    }
    // A matched row whose UPDATE the guard refused — another delivery wrote with a
    // fresher stamp. Correct, and nothing to log at anyone, but still not a landed
    // write: it stays out of the journal so a redelivery is free to try again.
    return applied
  }

  // THE JOURNAL CHECK, before any processing (C2). A failure to READ the journal is
  // a transient store failure like any other → 503 → Stripe redelivers. Proceeding
  // blind would also be defensible (processing is idempotent), but it would hide a
  // broken journal behind work that merely looks fine, and if the store is genuinely
  // down the status write is about to fail anyway.
  async function alreadyProcessed(event: Stripe.Event): Promise<boolean> {
    let seen: boolean
    try {
      seen = await deps.events.wasProcessed(event.id)
    } catch (err) {
      logger.error(
        '[subscription] reading the processed-event journal failed',
        { type: event.type, eventId: event.id },
        err,
      )
      throw serviceUnavailable('Subscription store is temporarily unavailable.', err)
    }
    if (seen) {
      logger.warn('[subscription] event already processed; acknowledging without reprocessing', {
        type: event.type,
        eventId: event.id,
      })
    }
    return seen
  }

  // THE JOURNAL WRITE, after processing has succeeded — never before. A row written
  // first would be atomic and would be wrong: a transient store failure after it
  // exists returns 503, Stripe redelivers, the redelivery sees "already processed"
  // and skips, and the write is lost for good — the very failure DW-44 exists to
  // prevent.
  //
  // AND IT IS WRITTEN ONLY WHEN A STATUS WRITE ACTUALLY LANDED. Every branch that
  // returns without writing — a missing linkage, a non-UUID reference, an unknown
  // customer, a no-op status, a `resource_missing` subscription — leaves NO journal
  // row, so a redelivery is processed again from scratch. Do not "tidy" this into
  // journalling everything we handled; the asymmetry is the whole point:
  //
  //   * Journalling a delivery that wrote nothing buys nothing. There is no
  //     duplicated effect to suppress — that is what "wrote nothing" means. It saves
  //     at most one repeated Stripe read on a redelivery.
  //   * It costs the last door. Every one of those branches is a CLASSIFICATION —
  //     our judgement that the problem is permanent and a redelivery cannot fix it.
  //     If any of those judgements is ever wrong in the direction of "actually it
  //     was temporary", the journal turns a recoverable miss into a permanent one,
  //     and on this path the thing lost is a purchase somebody has already paid for.
  //     `resource_missing` is the live example: the reasoning for calling it
  //     permanent (a cancelled subscription stays retrievable with status
  //     'canceled', so a 404 means genuine drift) is sound for a subscription that
  //     ever existed, and says nothing about read-after-write consistency on one
  //     created moments ago. We have not measured that window and Stripe does not
  //     promise it away.
  //
  // So: one wasted API call against a lost purchase. The journal keeps exactly the
  // job DD-42 gives it — making a redelivery of an event WE ALREADY ACTED ON cost
  // nothing — and gives up the part that was only ever saving us a round trip.
  //
  // "Landed" means the UPDATE actually fired — `applied`, not `matched`. An earlier
  // version of this file counted a matched-but-refused write as landed, on the
  // reasoning that "a redelivery would lose the same comparison anyway". THAT WAS
  // FALSE, and the stamp is why: it is our own clock at the moment of the Stripe read
  // (readSubscriptionLive), so a redelivery an hour later carries a stamp an hour
  // fresher and WINS the comparison. Journalling the refused delivery threw that away
  // — and on the checkout arm the thing thrown away included the new
  // stripe_customer_id, leaving the person invisible as a payer: every later
  // customer.subscription.* event carries an id no row holds, so a cancellation or a
  // failed card is never heard about. There is no exception to the one-sentence rule
  // above, and this paragraph exists so nobody re-derives the exception.
  //
  // A journal write that fails after a successful status write LOGS AND RESOLVES
  // (200). Turning a completed write into a 503 would ask Stripe to redo work that
  // is already done — harmless, because it is idempotent, but it would misreport
  // success as failure and spend three days of redeliveries saying so.
  async function recordProcessed(event: Stripe.Event): Promise<void> {
    try {
      await deps.events.markProcessed(event.id, event.type)
    } catch (err) {
      logger.error(
        '[subscription] the status write succeeded but journalling the event failed; a redelivery will simply redo it',
        { type: event.type, eventId: event.id },
        err,
      )
    }
  }

  return {
    async handleEvent(event) {
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded': {
          // The type is dispatched BEFORE the journal is touched, deliberately: an
          // event type we do not handle must stay a plain 200 (AC6/C4) and must not
          // acquire a dependency on the store being reachable.
          if (await alreadyProcessed(event)) return
          // Journalled only if a status write landed. A transient failure throws
          // straight past this line, so a 503 never journals either.
          if (await handleCheckoutSession(event.id, event.type, event.data.object)) {
            await recordProcessed(event)
          }
          return
        }

        case 'customer.subscription.updated':
        case 'customer.subscription.deleted': {
          if (await alreadyProcessed(event)) return
          if (await handleSubscriptionEvent(event.id, event.type, event.data.object)) {
            await recordProcessed(event)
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
