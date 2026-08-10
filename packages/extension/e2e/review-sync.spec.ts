import { test, expect } from './fixtures'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import {
  backendState,
  configureBackend,
  makeCard,
  makeDueCards,
  readCards,
  releaseHeldCards,
  seedCards,
  seedSignedIn,
  type SeedCard,
} from './helpers'

// Story 12.3 — rating sync and last-write-wins (SRS §4.17; AC-93, AC-94; FR40; DD-26).
//
// Observable in an e2e window because the outbox watch runs a sync pass as soon as an op
// is enqueued (the steady-state ALARM path stays unit-tested — see COVERAGE.md).
//
// IMPORTANT for anyone extending this file: for a SIGNED-IN user the cloud is
// authoritative for which cards exist, so a hydrate replaces the local list. Every test
// here therefore seeds the SAME cards into the fake backend as into local storage —
// otherwise the seeded cards are (correctly) wiped before a session can even start.
// Note also that the first-sign-in merge bulk-uploads whatever is in local storage, so
// "a card the cloud does not have" is not a state these specs can construct; the
// cloud-deletion path is covered by the existing sync/limit specs.
//
// AND THE RULE THAT COST THIS FILE ITS ONLY PROOF OF AC-94: a test whose claim rests on a
// hydration must seed a card the CLOUD alone has and assert that it arrives — on the screen
// or in the local store. Counting `GET /cards` proves a request was made and nothing more,
// and for a long time every request this file made came back and was discarded unread,
// because the seeded ids were not uuids and `CardSchema` requires one (see `makeCard` in
// helpers.ts). The tests stayed green with no hydration running at all.

const FIXTURE = 'youtube-watch-player-cards'
const FREE_PROFILE = { native_language: null, hover_to_pause: false, subscription_status: 'free', card_limit: 100 }

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

async function rateOne(page: Page, rating: 'again' | 'hard' | 'good' | 'easy' = 'good') {
  await page.getByTestId('review-open').click()
  await page.getByTestId('review-start').click()
  await page.getByTestId('review-reveal').click()
  await page.getByTestId(`review-rate-${rating}`).click()
}

/** Seed the same cards on both sides, as a signed-in free account. */
async function seedBothSides(
  context: BrowserContext,
  request: APIRequestContext,
  cards: SeedCard[],
  extraConfig: Record<string, unknown> = {},
) {
  await configureBackend(request, { profile: FREE_PROFILE, cards, ...extraConfig })
  await seedSignedIn(context, { pro: false })
  await seedCards(context, cards)
}

type FakeState = {
  received: { reviews: Array<Record<string, unknown>> }
  counts: { cardsReview: number; cardsGet: number }
  cards: Array<Record<string, unknown>>
}
const fake = (request: APIRequestContext) => backendState(request) as Promise<FakeState>

// A pass usually runs the instant the op is enqueued (the outbox watch), but if one is
// already in flight that call is dropped by the `syncInFlight` guard and the rating waits
// for the worker's ~1 min alarm. The windows below therefore span an alarm period — they
// are not "slow", they are honest about how this path is driven.
const reviewCount = (request: APIRequestContext) =>
  expect.poll(async () => (await fake(request)).counts.cardsReview, { timeout: 20_000, intervals: [500] })

test.describe('rating sync (12.3)', () => {
  // These specs wait on background sync passes. A pass runs as soon as an op is
  // enqueued (and a request arriving mid-pass now triggers a trailing pass rather than
  // being dropped), so this is seconds — but the reconnect case genuinely rides the
  // worker's ~1 min alarm, so the group gets a larger budget than the 30 s default.
  test.describe.configure({ timeout: 120_000 })

  test('a rating given while signed in reaches the backend (FR40)', async ({ openWatch, context, request }) => {
    const [card] = makeDueCards(1)
    await seedBothSides(context, request, [card])

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await rateOne(page, 'good')

    await reviewCount(request).toBe(1)
    const { received } = await fake(request)
    expect(received.reviews[0].id).toBe(card.id)
    expect(received.reviews[0].srs_reviewed_at).toBeTruthy()
    expect(received.reviews[0].srs_reps).toBe(1)
  })

  test('ratings given with no network are delivered once it returns, none lost (AC-93)', async ({ openWatch, context, request }) => {
    const cards = makeDueCards(3)
    await seedBothSides(context, request, cards, { cardsReview: { mode: 'network' } })

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await page.getByTestId('review-open').click()
    await page.getByTestId('review-start').click()
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('review-reveal').click()
      await page.getByTestId('review-rate-good').click()
    }
    await expect(page.getByTestId('review-summary')).toBeVisible()

    // Every schedule is already correct locally — that is what "no rating is lost" means
    // in the moment; delivery is what happens next.
    const stored = await readCards(context)
    expect(stored.filter((c) => c.srs_reviewed_at !== null)).toHaveLength(3)

    // Bring the network back. Delivery then rides the worker's ~1 min alarm.
    await configureBackend(request, { cardsReview: { mode: 'ok' } })
    await expect
      .poll(async () => {
        const { received } = await fake(request)
        return new Set(received.reviews.filter((r) => r.srs_reviewed_at).map((r) => r.id)).size
      }, { timeout: 120_000, intervals: [2000] })
      .toBe(3)
  })

  test('an older rating loses to a newer stored one, and still succeeds (AC-94)', async ({ openWatch, context, request }) => {
    const [card] = makeDueCards(1)
    // The cloud copy was rated more recently (another device) but is still DUE, so the
    // session can run over it here. Its schedule must survive our older rating.
    const cloudNewer: SeedCard = {
      ...card,
      srs_reviewed_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      srs_interval_days: 30,
      srs_reps: 5,
    }
    await configureBackend(request, { profile: FREE_PROFILE, cards: [cloudNewer] })
    await seedSignedIn(context, { pro: false })
    await seedCards(context, [cloudNewer])

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await rateOne(page, 'again')

    await reviewCount(request).toBe(1)
    // The request succeeded, and the stored (newer) schedule is untouched.
    const { cards } = await fake(request)
    expect(cards[0].srs_interval_days).toBe(30)
    expect(cards[0].srs_reps).toBe(5)
  })

  test('a hydrate does not overwrite a newer local rating (AC-94)', async ({ openWatch, context, request }) => {
    // A 404 on the review leaves the CLOUD copy unreviewed while THIS device has just
    // rated the card — exactly the situation the hydration merge has to survive. (The
    // op is dropped rather than retried, so the pass goes on to hydrate.)
    const [card] = makeDueCards(1)
    await seedBothSides(context, request, [card], { cardsReview: { mode: 'not-found' } })

    // THE POSITIVE CONTROL, and the whole reason this test was rewritten. It is a card the
    // CLOUD has and this device has never seen — as though the learner's other device saved
    // a line mid-session. Nothing local can conjure it, so finding it in the local store is
    // proof that a cloud list was APPLIED over the local one, which is the only event AC-94
    // has an opinion about. The assertion it replaces polled `counts.cardsGet`, which counts
    // fetches: it can only ever say a request was MADE. Every card seeded here had an id of
    // the form `seed-0001`, `CardSchema` requires a uuid, so every one of those fetches came
    // back and was thrown away unread — no hydration ever ran in this file, and the test
    // passed regardless. It is NOT due, so it cannot join the session and change what the
    // learner is rating.
    const fromAnotherDevice = makeCard(2, {
      phrase_text: 'a line saved on their phone',
      srs_due_at: new Date(Date.now() + 86_400_000).toISOString(),
    })

    const page = await openWatch(FIXTURE)
    await openPanel(page)

    // From here on the fake backend catches every `GET /cards` and holds it open. That is
    // what makes the hydration observed below provably LATER than the rating: a list that
    // arrives before the rating cannot roll a rating back, so a test served by one would be
    // vacuous in a quieter way than the one it replaces.
    await configureBackend(request, { cardsGet: { mode: 'hold' } })

    await rateOne(page, 'easy')

    // Wait until a sync pass is genuinely parked inside its download. Polling the backend
    // for the held request is what the hold mode exists for — a sleep would be a guess.
    await expect
      .poll(async () => (await backendState(request)).cardsGetHeld ?? 0, {
        timeout: 30_000,
        intervals: [200],
        message: 'no sync pass ever reached its GET /cards, so no hydration could be staged',
      })
      .toBe(1)

    // Their other device saves a line, so the list now stuck in flight carries something
    // this device has never had. The card THIS device rated is written back exactly as it
    // was seeded — unreviewed, because the review 404'd and the cloud never recorded it.
    await configureBackend(request, { cards: [card, fromAnotherDevice] })
    const { released } = await releaseHeldCards(request)
    expect(released).toBe(1)

    // The rating reached the backend (and was refused with a 404, which is the point).
    await reviewCount(request).toBe(1)

    // THE PROOF THE HYDRATION LANDED. The other device's line is in the local store, so the
    // cloud list was not merely fetched — it was written over the local one. If the pass
    // that was held still had the rating queued it correctly skipped its hydration (DW-51)
    // and the pass chasing it did the write; either way, what lands here landed AFTER the
    // rating.
    await expect
      .poll(async () => (await readCards(context)).map((c) => c.id), {
        timeout: 60_000,
        intervals: [250],
        message:
          'no hydration ever landed: the line their other device saved never reached the ' +
          'local store. Either the cloud list is being rejected (check that every seeded ' +
          'card id is a real uuid — CardSchema requires it) or the sync pass never hydrated.',
      })
      .toContain(fromAnotherDevice.id)

    // The cloud copy of the rated card is still unreviewed…
    const { cards: cloud } = await fake(request)
    expect(cloud.find((c) => c.id === card.id)?.srs_reviewed_at ?? null).toBeNull()
    // …and the newer local rating survived that hydrate rather than being rolled back.
    const local = (await readCards(context)).find((c) => c.id === card.id)
    expect(local, 'the rated card is gone from the local store entirely').toBeTruthy()
    expect(local!.srs_reviewed_at).not.toBeNull()
    expect(local!.srs_reps).toBe(1)
    // Easy on a new card lands ~4 days out — proof the unreviewed cloud copy did not win.
    expect(new Date(local!.srs_due_at).getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000)
  })

  test('rating a card on a full free account is accepted — a rating is not a save (FR40)', async ({ openWatch, context, request }) => {
    // Saving is blocked at the limit; reviewing must not be.
    const [card] = makeDueCards(1)
    await seedBothSides(context, request, [card], { cardsPost: { mode: 'limit' } })

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await rateOne(page, 'good')

    await reviewCount(request).toBe(1)
  })

  test('a rating for a card the cloud no longer has is dropped, not retried forever (DD-26)', async ({ openWatch, context, request }) => {
    const [card] = makeDueCards(1)
    await seedBothSides(context, request, [card], { cardsReview: { mode: 'not-found' } })

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await rateOne(page, 'good')

    await reviewCount(request).toBe(1)

    // The op left the outbox despite the 404 — otherwise it would block every later pass.
    await expect
      .poll(async () => {
        const [sw] = context.serviceWorkers()
        const ops = await sw.evaluate(async () => {
          const v = await chrome.storage.local.get('cards-outbox')
          return (v['cards-outbox'] as unknown[] | undefined) ?? []
        })
        return ops.length
      }, { timeout: 30_000, intervals: [1000] })
      .toBe(0)
  })
})
