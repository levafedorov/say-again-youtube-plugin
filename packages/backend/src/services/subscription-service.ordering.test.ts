// DW-44 / DD-42 — Stripe delivers events out of order, so what the user ends up
// paying for (or losing access to) must not depend on which webhook arrived first.
//
// Written from the batch journal's acceptance C1–C6 and the "Public interface"
// block for item 3, WITHOUT reading the implementation. Everything here is stated
// as "what is stored about this person's subscription afterwards", never as "which
// internal branch ran".
//
// The two things that make these tests able to tell a fixed world from a broken one:
//
//   1. The profile store is a REAL little store, not a call-spy. It holds a status
//      and a `subscription_synced_at`, and it applies the same conditional-write
//      rule the migration is specified to have (update only when the stored stamp
//      is null or strictly older than the incoming one). So a test can assert what
//      the row HOLDS, and — more sharply — every value it was ever SET to.
//   2. "The final status is canceled" is not enough on its own. Delivering
//      active-then-cancelled ends up at `canceled` even in the broken world, purely
//      by luck of the arrival order. So the pair asserts something the broken world
//      cannot satisfy in EITHER order: after Stripe's own state has become
//      `canceled`, the word `active` is never written to the row at all — the user's
//      access is never handed back, not even for an instant.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Stripe from 'stripe'
import { createSubscriptionService } from './subscription-service.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
// Type-only imports: these modules do not exist until the fix lands, and a
// type-only import is erased before the test runs, so the suite still executes
// and fails on BEHAVIOUR rather than on a missing file.
import type { StripeSubscriptions } from '../providers/stripe-subscriptions.js'
import type { StripeEventsRepository } from '../providers/stripe-events-repository.js'

// profiles.user_id is a Postgres uuid — the service shape-checks
// client_reference_id, so the fixture must really look like one.
const USER_UUID = '11111111-2222-4333-8444-555555555555'
const CUSTOMER = 'cus_ordering'
const SUBSCRIPTION = 'sub_ordering'

const silentLogger = { error: vi.fn(), warn: vi.fn() }
beforeEach(() => {
  silentLogger.error.mockClear()
  silentLogger.warn.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// The fake profile row — a store, not a spy.
// ---------------------------------------------------------------------------

interface WriteAttempt {
  status: string
  syncedAt: unknown
  matched: boolean
  applied: boolean
}

function makeProfileStore(initial: {
  stripeCustomerId: string | null
  subscriptionStatus: string
  subscriptionSyncedAt?: string | null
}) {
  const row = {
    userId: USER_UUID,
    stripeCustomerId: initial.stripeCustomerId,
    subscriptionStatus: initial.subscriptionStatus,
    subscriptionSyncedAt: initial.subscriptionSyncedAt ?? null as string | null,
  }
  const attempts: WriteAttempt[] = []

  function asMillis(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const ms = new Date(value as string).getTime()
    return Number.isNaN(ms) ? null : ms
  }

  // The rule `public.apply_subscription_status(...)` is specified to have:
  // "updates only when subscription_synced_at IS NULL OR subscription_synced_at
  // < p_synced_at (strict <)". A caller that passes NO stamp at all gets today's
  // unconditional overwrite — that is deliberate, so this fake models the broken
  // world faithfully instead of failing it for the wrong reason.
  function guardAllows(incoming: unknown): boolean {
    const incomingMs = asMillis(incoming)
    if (incomingMs === null) return true
    const storedMs = asMillis(row.subscriptionSyncedAt)
    return storedMs === null || storedMs < incomingMs
  }

  const repository: ProfilesRepository = {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(),
    updateProfile: vi.fn(async () => {}),
    getStripeCustomerId: vi.fn(async () => row.stripeCustomerId),

    setSubscriptionByUserId: vi.fn(
      async (userId: string, status: string, stripeCustomerId: string, syncedAt?: unknown) => {
        const matched = userId === row.userId
        const applied = matched && guardAllows(syncedAt)
        attempts.push({ status, syncedAt, matched, applied })
        const previousCustomerId = row.stripeCustomerId
        if (applied) {
          row.subscriptionStatus = status
          row.stripeCustomerId = stripeCustomerId
          row.subscriptionSyncedAt = (syncedAt as string | null) ?? row.subscriptionSyncedAt
        }
        return { matched, applied, previousCustomerId }
      },
    ) as ProfilesRepository['setSubscriptionByUserId'],

    setSubscriptionByStripeCustomerId: vi.fn(
      async (stripeCustomerId: string, status: string, syncedAt?: unknown) => {
        // Resolution by the stored Stripe customer id: a customer we have never
        // seen matches nothing. That is the whole reason C1's second window exists.
        const matched =
          row.stripeCustomerId !== null && row.stripeCustomerId === stripeCustomerId
        const applied = matched && guardAllows(syncedAt)
        attempts.push({ status, syncedAt, matched, applied })
        if (applied) {
          row.subscriptionStatus = status
          row.subscriptionSyncedAt = (syncedAt as string | null) ?? row.subscriptionSyncedAt
        }
        return { matched, applied }
      },
    ) as ProfilesRepository['setSubscriptionByStripeCustomerId'],
  }

  return {
    repository,
    row,
    attempts,
    /** Every status the row was actually SET to, in order. */
    appliedStatuses: () => attempts.filter((a) => a.applied).map((a) => a.status),
  }
}

// ---------------------------------------------------------------------------
// The fake Stripe read. An id we were never told about answers exactly as Stripe
// would — resource_missing — so a fix that looks up the wrong object fails loudly
// instead of quietly reading something plausible.
// ---------------------------------------------------------------------------

function makeStripeSubscriptions(
  known: Record<string, { customer: string; status: Stripe.Subscription.Status }>,
  failWith?: unknown,
): StripeSubscriptions & { retrieve: ReturnType<typeof vi.fn> } {
  const retrieve = vi.fn(async (subscriptionId: string) => {
    if (failWith) throw failWith
    const sub = known[subscriptionId]
    if (!sub) {
      throw new Stripe.errors.StripeInvalidRequestError({
        message: `No such subscription: ${subscriptionId}`,
        statusCode: 404,
        code: 'resource_missing',
      })
    }
    return {
      id: subscriptionId,
      object: 'subscription',
      customer: sub.customer,
      status: sub.status,
    } as unknown as Stripe.Subscription
  })
  return { retrieve } as unknown as StripeSubscriptions & { retrieve: ReturnType<typeof vi.fn> }
}

function makeEventsJournal(): StripeEventsRepository & {
  wasProcessed: ReturnType<typeof vi.fn>
  markProcessed: ReturnType<typeof vi.fn>
} {
  const seen = new Set<string>()
  const wasProcessed = vi.fn(async (eventId: string) => seen.has(eventId))
  const markProcessed = vi.fn(async (eventId: string, _eventType: string) => {
    seen.add(eventId)
  })
  return { wasProcessed, markProcessed } as never
}

function makeService(parts: {
  repository: ProfilesRepository
  subscriptions: StripeSubscriptions
  events: StripeEventsRepository
}) {
  // Built as a variable rather than inline so this file compiles on the branch
  // where the two new dependencies do not exist yet.
  const deps = {
    repository: parts.repository,
    subscriptions: parts.subscriptions,
    events: parts.events,
    logger: silentLogger,
  }
  return createSubscriptionService(deps)
}

// ---------------------------------------------------------------------------
// Event fixtures. `created` is deliberately an ANCIENT second on every one of
// them: nothing in the design is allowed to order on it, so a fix that quietly
// started to would have to explain these timestamps.
// ---------------------------------------------------------------------------

const ANCIENT_CREATED = 1_600_000_000 // 2020-09-13

function subscriptionEvent(
  type: 'customer.subscription.updated' | 'customer.subscription.deleted',
  payloadStatus: Stripe.Subscription.Status,
  opts: { id?: string; created?: number; customer?: string; subscriptionId?: string } = {},
): Stripe.Event {
  return {
    id: opts.id ?? `evt_${type}`,
    object: 'event',
    created: opts.created ?? ANCIENT_CREATED,
    type,
    data: {
      object: {
        id: opts.subscriptionId ?? SUBSCRIPTION,
        object: 'subscription',
        customer: opts.customer ?? CUSTOMER,
        status: payloadStatus,
      } as Stripe.Subscription,
    },
  } as Stripe.Event
}

function checkoutEvent(
  opts: { id?: string; created?: number; customer?: string; subscriptionId?: string } = {},
): Stripe.Event {
  return {
    id: opts.id ?? 'evt_checkout_completed',
    object: 'event',
    created: opts.created ?? ANCIENT_CREATED,
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_ordering',
        object: 'checkout.session',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: USER_UUID,
        customer: opts.customer ?? CUSTOMER,
        subscription: opts.subscriptionId ?? SUBSCRIPTION,
      } as unknown as Stripe.Checkout.Session,
    },
  } as Stripe.Event
}

// ===========================================================================
// C1 — the headline. The same two events, delivered both ways round.
// ===========================================================================

describe('C1: a paying customer cancels, and the two webhooks race each other', () => {
  // The story behind the fixtures: the person was subscribed. Stripe emitted a
  // `customer.subscription.updated` still saying `active`, then, later, a
  // `customer.subscription.deleted`. Stripe's own current state for that
  // subscription is now `canceled`, and that is the only thing that decides what
  // we store — not which of the two HTTP requests reached us first.
  function scene() {
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  const olderActive = () =>
    subscriptionEvent('customer.subscription.updated', 'active', { id: 'evt_older_active' })
  const cancellation = () =>
    subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_cancellation' })

  it('in the natural order (the stale "active" first, then the cancellation) the person ends up cancelled and is never re-granted access', async () => {
    const { store, service } = scene()

    await service.handleEvent(olderActive())
    await service.handleEvent(cancellation())

    expect(store.row.subscriptionStatus).toBe('canceled')
    // The sharp half. Stripe already says `canceled`, so `active` must never be
    // written at all — reaching `canceled` only because the cancellation happened
    // to arrive last is not the same thing as being right, and this order reaches
    // it that way on the broken code.
    //
    // What is deliberately NOT asserted is HOW MANY times `canceled` was written.
    // Two different events each go and look, each find `canceled`, and each write
    // it; the second write is a no-op in substance and the acceptance is about the
    // VALUE the person ends up with, not the number of statements behind it.
    // Pinning the count also made the verdict depend on whether the two writes fell
    // inside the same millisecond — with equal stamps the strict `<` drops the
    // second — so the same test passed in a full run and failed in isolation.
    expect(store.appliedStatuses()).not.toContain('active')
  })

  it('in the reversed order (the cancellation first, then the stale "active") the person still ends up cancelled — the late event does not resurrect a paid plan', async () => {
    const { store, service } = scene()

    await service.handleEvent(cancellation())
    await service.handleEvent(olderActive())

    expect(store.row.subscriptionStatus).toBe('canceled')
    expect(store.appliedStatuses()).not.toContain('active')
  })

  it('reads the subscription named by the event, live, rather than believing the status in the payload', async () => {
    const { store, subscriptions, service } = scene()

    await service.handleEvent(olderActive())

    expect(subscriptions.retrieve).toHaveBeenCalledWith(SUBSCRIPTION)
    expect(store.row.subscriptionStatus).toBe('canceled')
  })
})

// ===========================================================================
// C1's second window — the one that loses money, and that no timestamp can close.
// ===========================================================================

describe('C1 (second window): a first purchase where the cancellation overtakes the checkout', () => {
  // The person buys, then immediately cancels. Stripe sends
  // `customer.subscription.deleted` and `checkout.session.completed`, and the
  // cancellation arrives first. At that moment we have never stored this Stripe
  // customer id, so the cancellation matches no profile row and is dropped —
  // there is nothing for any timestamp comparison to compare against. When the
  // checkout is finally handled it must go and LOOK, find `canceled`, and store
  // that. Storing `active` here hands out a paid plan nobody is paying for.
  function scene() {
    const store = makeProfileStore({
      stripeCustomerId: null, // never subscribed before — this is the first purchase
      subscriptionStatus: 'free',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  it('the dropped cancellation changes nothing on its own, and is acknowledged rather than retried forever', async () => {
    const { store, service } = scene()

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_early_cancel' }),
      ),
    ).resolves.toBeUndefined()

    expect(store.row.subscriptionStatus).toBe('free')
    expect(store.appliedStatuses()).toEqual([])
  })

  it('the checkout that arrives afterwards stores canceled, not active — the plan is not granted to someone who already cancelled', async () => {
    const { store, service } = scene()

    await service.handleEvent(
      subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_early_cancel' }),
    )
    await service.handleEvent(checkoutEvent({ id: 'evt_late_checkout' }))

    expect(store.row.subscriptionStatus).toBe('canceled')
    expect(store.appliedStatuses()).not.toContain('active')
  })

  it('the checkout still links the Stripe customer to the profile, so later events can find this person', async () => {
    const { store, service } = scene()

    await service.handleEvent(checkoutEvent({ id: 'evt_late_checkout' }))

    expect(store.row.stripeCustomerId).toBe(CUSTOMER)
  })

  it('the checkout arm reads the subscription the session points at', async () => {
    const { subscriptions, service } = scene()

    await service.handleEvent(checkoutEvent({ id: 'evt_late_checkout' }))

    expect(subscriptions.retrieve).toHaveBeenCalledWith(SUBSCRIPTION)
  })
})

// ===========================================================================
// C2 — the same event twice.
// ===========================================================================

describe('C2: Stripe redelivers an event it already sent', () => {
  function scene() {
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  it('the second delivery changes nothing: the row is written once and holds the same thing afterwards', async () => {
    const { store, service } = scene()
    const event = subscriptionEvent('customer.subscription.deleted', 'canceled', {
      id: 'evt_redelivered',
    })

    await service.handleEvent(event)
    const afterFirst = { ...store.row }
    await service.handleEvent(event)

    expect(store.appliedStatuses()).toEqual(['canceled'])
    expect(store.row).toEqual(afterFirst)
  })

  it('the second delivery is not even looked up at Stripe — an already-handled event costs nothing', async () => {
    const { subscriptions, service } = scene()
    const event = subscriptionEvent('customer.subscription.deleted', 'canceled', {
      id: 'evt_redelivered',
    })

    await service.handleEvent(event)
    await service.handleEvent(event)

    expect(subscriptions.retrieve).toHaveBeenCalledTimes(1)
  })

  it('the second delivery resolves normally, so the route can answer 200 and Stripe stops retrying', async () => {
    const { events, service } = scene()
    const event = subscriptionEvent('customer.subscription.deleted', 'canceled', {
      id: 'evt_redelivered',
    })

    await service.handleEvent(event)
    await expect(service.handleEvent(event)).resolves.toBeUndefined()

    // "It resolves" is true of the broken world too — nothing throws there either,
    // it simply writes the status a second time. So this pins WHY it resolved: the
    // second delivery was recognised as one, by the journal, before anything else
    // happened. Without these two lines the test cannot tell the two worlds apart.
    expect(events.wasProcessed).toHaveBeenCalledWith('evt_redelivered')
    expect(await events.wasProcessed.mock.results[1].value).toBe(true)
  })

  it('the event is recorded as handled only AFTER the status write succeeded', async () => {
    const { store, events, service } = scene()

    await service.handleEvent(
      subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_recorded' }),
    )

    expect(events.markProcessed).toHaveBeenCalledWith('evt_recorded', 'customer.subscription.deleted')
    expect(store.appliedStatuses()).toEqual(['canceled'])
  })

  it('a store failure leaves the event UNrecorded, so the redelivery still has a chance to land it', async () => {
    // The trap DD-42 names: journal first, then a failed write, and the status is
    // lost for good because the redelivery skips itself.
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    store.repository.setSubscriptionByStripeCustomerId = vi.fn(async () => {
      throw new Error('connection terminated unexpectedly')
    }) as ProfilesRepository['setSubscriptionByStripeCustomerId']
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    const service = makeService({ repository: store.repository, subscriptions, events })

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_store_down' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })

    // The second line is what makes the first one mean anything: "the journal was
    // not written" is trivially true of a world with no journal at all. Asserting
    // it was CONSULTED proves the journal is wired into this path, so "not written"
    // is a decision rather than an absence.
    expect(events.wasProcessed).toHaveBeenCalledWith('evt_store_down')
    expect(events.markProcessed).not.toHaveBeenCalled()
  })
})

// ===========================================================================
// C3 — two different events stamped with the same second.
// ===========================================================================

describe('C3: a cancel flow emits two different events inside the same second', () => {
  // A real cancellation emits `customer.subscription.updated` and
  // `customer.subscription.deleted` within one second of each other, and
  // `event.created` has only second resolution — so the two are indistinguishable
  // by that field. DD-42's answer is that nothing reads it. These tests are here
  // because a future reader will assume it does.
  const SAME_SECOND = 1_760_000_000

  function scene() {
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  const updated = () =>
    subscriptionEvent('customer.subscription.updated', 'active', {
      id: 'evt_tie_updated',
      created: SAME_SECOND,
    })
  const deleted = () =>
    subscriptionEvent('customer.subscription.deleted', 'canceled', {
      id: 'evt_tie_deleted',
      created: SAME_SECOND,
    })

  it('updated-then-deleted, identical timestamps: the person ends up cancelled and never re-granted access', async () => {
    const { store, service } = scene()

    await service.handleEvent(updated())
    await service.handleEvent(deleted())

    expect(store.row.subscriptionStatus).toBe('canceled')
    // Same reasoning as C1's pair: the value is the acceptance, the number of
    // writes behind it is not — and pinning the number made the verdict turn on
    // whether both writes landed in one millisecond.
    expect(store.appliedStatuses()).not.toContain('active')
  })

  it('deleted-then-updated, identical timestamps: neither event is dropped for tying, and the person is still cancelled', async () => {
    const { store, service } = scene()

    await service.handleEvent(deleted())
    await service.handleEvent(updated())

    expect(store.row.subscriptionStatus).toBe('canceled')
    expect(store.appliedStatuses()).not.toContain('active')
  })

  it('the stamp stored alongside the status is our own clock, not the second Stripe put on the event', async () => {
    vi.useFakeTimers()
    const ourClock = new Date('2026-08-14T09:15:30.250Z')
    vi.setSystemTime(ourClock)

    const { store, service } = scene()
    await service.handleEvent(deleted())

    const write = store.attempts.find((a) => a.applied)
    expect(write, 'nothing was written to the profile row').toBeDefined()
    expect(typeof write!.syncedAt, 'syncedAt must be a timestamp string').toBe('string')
    // Our clock at the moment of the read — emphatically not 1760000000, which is
    // what an `event.created` comparison would have carried in here.
    expect(new Date(write!.syncedAt as string).getTime()).toBe(ourClock.getTime())
    expect(new Date(write!.syncedAt as string).getTime()).not.toBe(SAME_SECOND * 1000)
  })
})

// ===========================================================================
// The concurrency window re-reading alone does not close.
// ===========================================================================

describe('two handlers running at once: the one that looked earlier must not overwrite the one that looked later', () => {
  // Stripe delivers concurrently. Handler B reads Stripe at 10:00:02 and sees
  // `canceled`; handler A read at 10:00:01 and saw `active`, but its write lands
  // second. Without a guard the person gets their paid plan back for no reason.
  it('a write carrying the older read is dropped, and the row keeps the newer answer', async () => {
    vi.useFakeTimers()

    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const events = makeEventsJournal()

    // Handler B: reads (and writes) at 10:00:02, Stripe says canceled.
    vi.setSystemTime(new Date('2026-08-14T10:00:02.000Z'))
    const laterSubscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    await makeService({
      repository: store.repository,
      subscriptions: laterSubscriptions,
      events,
    }).handleEvent(
      subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_handler_b' }),
    )

    expect(store.row.subscriptionStatus).toBe('canceled')

    // Handler A: its read happened at 10:00:01 and saw `active`; its write only
    // lands now.
    vi.setSystemTime(new Date('2026-08-14T10:00:01.000Z'))
    const earlierSubscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'active' },
    })
    await makeService({
      repository: store.repository,
      subscriptions: earlierSubscriptions,
      events,
    }).handleEvent(
      subscriptionEvent('customer.subscription.updated', 'active', { id: 'evt_handler_a' }),
    )

    expect(store.row.subscriptionStatus).toBe('canceled')
    expect(store.appliedStatuses()).toEqual(['canceled'])
  })

  it('an equal stamp is dropped too, and dropping it changes nothing (both reads saw the same state)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-14T10:00:02.000Z'))

    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const events = makeEventsJournal()
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })

    await makeService({ repository: store.repository, subscriptions, events }).handleEvent(
      subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_first' }),
    )
    await makeService({ repository: store.repository, subscriptions, events }).handleEvent(
      subscriptionEvent('customer.subscription.updated', 'canceled', { id: 'evt_second' }),
    )

    expect(store.row.subscriptionStatus).toBe('canceled')
    // Asserting only the status above would be worth nothing here: both writes say
    // `canceled`, so the row reads the same whether the second one was dropped or
    // applied. What has to be observed is that the second write was ATTEMPTED and
    // did NOT land — that is the strict `<`. A `<=` would apply it, and a `<=` is
    // last-writer-wins, which is the defect this item exists to remove.
    expect(store.attempts.length, 'both events must reach the store').toBe(2)
    expect(store.attempts[0].applied).toBe(true)
    expect(store.attempts[1].applied, 'an equal stamp must be dropped, not applied').toBe(false)
  })
})

// ===========================================================================
// C4 — the failure classes, including the new one the live read introduces.
// ===========================================================================

describe('C4: when the Stripe read itself fails', () => {
  function sceneFailing(failWith: unknown) {
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({}, failWith)
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  it('a subscription Stripe cannot find (resource_missing / 404) is data drift: logged, acknowledged, nothing written', async () => {
    const { store, events, service } = sceneFailing(
      new Stripe.errors.StripeInvalidRequestError({
        message: 'No such subscription: sub_ordering',
        statusCode: 404,
        code: 'resource_missing',
      }),
    )

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_missing_sub' }),
      ),
    ).resolves.toBeUndefined()

    expect(store.appliedStatuses()).toEqual([])
    expect(events.markProcessed).not.toHaveBeenCalled()
  })

  it('Stripe being unreachable is transient: the webhook fails so Stripe redelivers it later', async () => {
    const { store, service } = sceneFailing(
      new Stripe.errors.StripeConnectionError({ message: 'An error occurred with our connection to Stripe.' }),
    )

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_no_network' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })

    expect(store.appliedStatuses()).toEqual([])
  })

  it('a 5xx from Stripe is transient: redelivery, not a silent acknowledgement', async () => {
    const { service } = sceneFailing(
      new Stripe.errors.StripeAPIError({ message: 'Stripe is temporarily unavailable.', statusCode: 500 }),
    )

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_stripe_5xx' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
  })

  it('being rate-limited by Stripe is transient: redelivery, not a silent acknowledgement', async () => {
    const { service } = sceneFailing(
      new Stripe.errors.StripeRateLimitError({ message: 'Too many requests.', statusCode: 429, code: 'rate_limit' }),
    )

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_rate_limited' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
  })

  it('a bad API key is transient too: we want the three days of redelivery once the key is fixed', async () => {
    const { service } = sceneFailing(
      new Stripe.errors.StripeAuthenticationError({
        message: 'Invalid API Key provided',
        statusCode: 401,
        code: 'api_key_invalid',
      }),
    )

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_bad_key' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
  })

  it('an unrecognised failure from the read is treated as transient, never as "nothing to do"', async () => {
    const { service } = sceneFailing(new Error('socket hang up'))

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_unknown_fail' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
  })

  it('the checkout arm classifies a failed read the same way — a Stripe outage does not silently drop a purchase', async () => {
    const store = makeProfileStore({
      stripeCustomerId: null,
      subscriptionStatus: 'free',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions(
      {},
      new Stripe.errors.StripeConnectionError({ message: 'An error occurred with our connection to Stripe.' }),
    )
    const events = makeEventsJournal()
    const service = makeService({ repository: store.repository, subscriptions, events })

    await expect(
      service.handleEvent(checkoutEvent({ id: 'evt_checkout_stripe_down' })),
    ).rejects.toMatchObject({ code: 'service_unavailable' })

    expect(store.appliedStatuses()).toEqual([])
  })
})

describe('C4: the three existing failure classes are unchanged', () => {
  function scene(repoOverride?: Partial<ProfilesRepository>) {
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    Object.assign(store.repository, repoOverride ?? {})
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  it('the store being down is transient: the webhook fails so Stripe redelivers', async () => {
    const { service } = scene({
      setSubscriptionByStripeCustomerId: vi.fn(async () => {
        throw new Error('db down')
      }) as ProfilesRepository['setSubscriptionByStripeCustomerId'],
    })

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_db_down' }),
      ),
    ).rejects.toMatchObject({ code: 'service_unavailable' })
  })

  it('a permanent data problem in the store (SQLSTATE 22P02) is logged and acknowledged, never retried for days', async () => {
    const { service } = scene({
      setSubscriptionByStripeCustomerId: vi.fn(async () => {
        throw Object.assign(new Error('invalid input syntax'), { code: '22P02' })
      }) as ProfilesRepository['setSubscriptionByStripeCustomerId'],
    })

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_22p02' }),
      ),
    ).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })

  it('a constraint violation in the store (SQLSTATE 23505) is logged and acknowledged', async () => {
    const { service } = scene({
      setSubscriptionByStripeCustomerId: vi.fn(async () => {
        throw Object.assign(new Error('duplicate key'), { code: '23505' })
      }) as ProfilesRepository['setSubscriptionByStripeCustomerId'],
    })

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_23505' }),
      ),
    ).resolves.toBeUndefined()
    expect(silentLogger.error).toHaveBeenCalled()
  })

  it('a checkout with no user reference is a permanent data problem: logged, acknowledged, nothing written', async () => {
    const store = makeProfileStore({
      stripeCustomerId: null,
      subscriptionStatus: 'free',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'active' },
    })
    const events = makeEventsJournal()
    const service = makeService({ repository: store.repository, subscriptions, events })

    const event = checkoutEvent({ id: 'evt_no_linkage' })
    ;(event.data.object as Stripe.Checkout.Session).client_reference_id = null

    await expect(service.handleEvent(event)).resolves.toBeUndefined()
    expect(store.appliedStatuses()).toEqual([])
    expect(silentLogger.warn).toHaveBeenCalled()
  })

  it('a subscription event for a Stripe customer no profile carries is logged and acknowledged', async () => {
    const store = makeProfileStore({
      stripeCustomerId: 'cus_someone_else',
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    const service = makeService({ repository: store.repository, subscriptions, events })

    await expect(
      service.handleEvent(
        subscriptionEvent('customer.subscription.deleted', 'canceled', { id: 'evt_unknown_cus' }),
      ),
    ).resolves.toBeUndefined()
    expect(store.appliedStatuses()).toEqual([])
    expect(silentLogger.warn).toHaveBeenCalled()
  })
})

describe('C4: an event type we do not handle', () => {
  function scene() {
    const store = makeProfileStore({
      stripeCustomerId: CUSTOMER,
      subscriptionStatus: 'active',
      subscriptionSyncedAt: null,
    })
    const subscriptions = makeStripeSubscriptions({
      [SUBSCRIPTION]: { customer: CUSTOMER, status: 'canceled' },
    })
    const events = makeEventsJournal()
    return { store, subscriptions, events, service: makeService({ repository: store.repository, subscriptions, events }) }
  }

  const unrelated = {
    id: 'evt_invoice_paid',
    object: 'event',
    created: ANCIENT_CREATED,
    type: 'invoice.paid',
    data: { object: { id: 'in_1', object: 'invoice' } },
  } as unknown as Stripe.Event

  it('is acknowledged without writing anything and without costing a Stripe API call', async () => {
    const { store, subscriptions, service } = scene()

    await expect(service.handleEvent(unrelated)).resolves.toBeUndefined()

    expect(store.attempts).toEqual([])
    expect(subscriptions.retrieve).not.toHaveBeenCalled()
  })

  it('does not reach the store at all — not even to ask the duplicate journal about it', async () => {
    // Reading "without touching the store at all" literally: the journal is a
    // table too, and an event type we will never act on has no business creating
    // rows in it or querying it. Recorded as this test author's reading of C4
    // (batch journal, item 3) rather than as something the criteria spell out.
    const { events, service } = scene()

    await service.handleEvent(unrelated)

    expect(events.wasProcessed).not.toHaveBeenCalled()
    expect(events.markProcessed).not.toHaveBeenCalled()
  })
})
