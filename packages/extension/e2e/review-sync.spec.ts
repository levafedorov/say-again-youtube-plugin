import { test, expect } from './fixtures'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import {
  backendState,
  configureBackend,
  makeDueCards,
  readCards,
  seedCards,
  seedSignedIn,
  type SeedCard,
} from './helpers'

// Story 12.3 — rating sync and last-write-wins (SRS §4.17; AC-91, AC-92; FR38; DD-24).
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

  test('a rating given while signed in reaches the backend (FR38)', async ({ openWatch, context, request }) => {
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

  test('ratings given with no network are delivered once it returns, none lost (AC-91)', async ({ openWatch, context, request }) => {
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

  test('an older rating loses to a newer stored one, and still succeeds (AC-92)', async ({ openWatch, context, request }) => {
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

  test('a hydrate does not overwrite a newer local rating (AC-92)', async ({ openWatch, context, request }) => {
    // A 404 on the review leaves the CLOUD copy unreviewed while THIS device has just
    // rated the card — exactly the situation the hydration merge has to survive. (The
    // op is dropped rather than retried, so the pass goes on to hydrate.)
    const [card] = makeDueCards(1)
    await seedBothSides(context, request, [card], { cardsReview: { mode: 'not-found' } })

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await rateOne(page, 'easy')

    // Wait until a hydrate has actually happened (the cloud list was fetched at least
    // once after the rating), otherwise this would pass vacuously.
    const before = (await fake(request)).counts.cardsGet ?? 0
    await expect
      .poll(async () => (await fake(request)).counts.cardsGet ?? 0, { timeout: 60_000, intervals: [1000] })
      .toBeGreaterThan(before)

    // The cloud copy is still unreviewed…
    const { cards: cloud } = await fake(request)
    expect(cloud?.[0]?.srs_reviewed_at ?? null).toBeNull()
    // …and the newer local rating survived the hydrate rather than being rolled back.
    const [local] = await readCards(context)
    expect(local.srs_reviewed_at).not.toBeNull()
    expect(local.srs_reps).toBe(1)
    // Easy on a new card lands ~4 days out — proof the unreviewed cloud copy did not win.
    expect(new Date(local.srs_due_at).getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000)
  })

  test('rating a card on a full free account is accepted — a rating is not a save (FR38)', async ({ openWatch, context, request }) => {
    // Saving is blocked at the limit; reviewing must not be.
    const [card] = makeDueCards(1)
    await seedBothSides(context, request, [card], { cardsPost: { mode: 'limit' } })

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await rateOne(page, 'good')

    await reviewCount(request).toBe(1)
  })

  test('a rating for a card the cloud no longer has is dropped, not retried forever (DD-24)', async ({ openWatch, context, request }) => {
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
