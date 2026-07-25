import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { configureBackend, seedCards, makeCard, makeCards, makeDueCards, readCards, seedSettings, selectCaption } from './helpers'

// Story 12.2 — the review session (SRS §4.17; AC-16, AC-17, AC-41, AC-43, AC-91,
// AC-92, AC-93, AC-96). Runs entirely over locally seeded cards: the session works
// with no account and no network, which is exactly the point (UN-25).
//
// Since story 12.4 the card carries a player (driven by the harness's stub relay), so
// these specs run with one. The text-only floor is still asserted here — provoked via
// `reviewPlayer: { mode: 'error' }` — because the session must stay fully usable when
// playback is impossible, which is why 12.2 was scoped to work without a player at all.

const FIXTURE = 'youtube-watch-player-cards'

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

const reviewButton = (page: Page) => page.getByTestId('review-open')
const dueBadge = (page: Page) => page.getByTestId('review-due-badge')

async function startSession(page: Page) {
  await reviewButton(page).click()
  await page.getByTestId('review-start').click()
}

test.describe('review session — entry and start screen (12.2)', () => {
  test('the header shows a review button badged with the due count (AC-91)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(12))
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    await expect(reviewButton(page)).toBeVisible()
    await expect(dueBadge(page)).toHaveText('12')
  })

  test('the review sheet opens INSIDE the cards panel, not as a full-page surface (AC-91)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await reviewButton(page).click()

    const panel = page.getByText('Cards', { exact: true }).locator('xpath=ancestor::div[1]/parent::div')
    const sheet = page.getByRole('dialog', { name: 'Review' })
    await expect(sheet).toBeVisible()

    const sheetBox = (await sheet.boundingBox())!
    const panelBox = (await panel.boundingBox())!
    // Contained horizontally by the panel — the sheet never spills across the page.
    expect(sheetBox.x).toBeGreaterThanOrEqual(panelBox.x - 1)
    expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1)
  })

  test('with nothing due there is no badge and the sheet says "all caught up" (AC-91)', async ({ openWatch, context }) => {
    const future = new Date(Date.now() + 6 * 3600_000).toISOString()
    await seedCards(context, makeCards(4, { srs_due_at: future }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    await expect(reviewButton(page)).toBeVisible()
    await expect(dueBadge(page)).toHaveCount(0)

    await reviewButton(page).click()
    await expect(page.getByText('All caught up')).toBeVisible()
    // No way to begin an empty session.
    await expect(page.getByTestId('review-start')).toHaveCount(0)
  })

  test('the size stepper is clamped to the number of cards due (AC-41)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await reviewButton(page).click()

    const size = page.getByTestId('review-session-size')
    // Default session size is 20, capped by the 3 that are due — so the ceiling is
    // already reached and "More cards" is offered as disabled rather than as a no-op.
    await expect(size).toHaveText('3')
    await expect(page.getByRole('button', { name: 'More cards' })).toBeDisabled()

    const fewer = page.getByRole('button', { name: 'Fewer cards' })
    await fewer.click() // 3 → 2
    await fewer.click() // 2 → 1
    await expect(size).toHaveText('1')
    await expect(fewer).toBeDisabled() // the floor is 1 — never zero cards
  })

  test('Start begins a session of exactly the chosen size (AC-41)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(5))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await reviewButton(page).click()
    await page.getByRole('button', { name: 'Fewer cards' }).click() // 5 → 4
    await page.getByRole('button', { name: 'Fewer cards' }).click() // 4 → 3
    await page.getByTestId('review-start').click()

    await expect(page.getByTestId('review-progress')).toHaveText('1 / 3')
  })
})

test.describe('review session — the card (12.2)', () => {
  test('before reveal the card hides the phrase, the translation and the video title (AC-92)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { phrase_text: 'the sound of the eighties', translation: 'el sonido', video_title: 'Flash FM' }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect(page.getByText('Listen and try to understand it')).toBeVisible()
    await expect(page.getByTestId('review-phrase')).toHaveCount(0)
    const sheet = page.getByRole('dialog', { name: 'Review card' })
    await expect(sheet.getByText('el sonido')).toHaveCount(0)
    await expect(sheet.getByText('Flash FM')).toHaveCount(0)
  })

  test('Show answer reveals the phrase, translation, source and four graded buttons (AC-92)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { phrase_text: 'the sound of the eighties', translation: 'el sonido', video_title: 'Flash FM', timestamp_seconds: 220 }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)
    await page.getByTestId('review-reveal').click()

    await expect(page.getByTestId('review-phrase')).toHaveText('the sound of the eighties')
    const sheet = page.getByRole('dialog', { name: 'Review card' })
    await expect(sheet.getByText('el sonido')).toBeVisible()
    await expect(sheet.getByText('Flash FM · 3:40')).toBeVisible()

    // Each rating carries the interval it produces (a new card: <1m / 8m / 1d / 4d).
    await expect(page.getByTestId('review-rate-again')).toContainText('<1m')
    await expect(page.getByTestId('review-rate-hard')).toContainText('8m')
    await expect(page.getByTestId('review-rate-good')).toContainText('1d')
    await expect(page.getByTestId('review-rate-easy')).toContainText('4d')
  })

  test('with no player the card falls back to text only and still works (AC-18)', async ({ openWatch, context, request }) => {
    // Story 12.4 gave the card a player, so the floor now has to be provoked: the relay
    // reports the video cannot be embedded. Reveal and rating must be unaffected.
    await configureBackend(request, { reviewPlayer: { mode: 'error' } })
    await seedCards(context, makeDueCards(1))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect(page.getByText('Video unavailable — text only')).toBeVisible()
    await page.getByTestId('review-reveal').click()
    await expect(page.getByTestId('review-rate-good')).toBeVisible()
  })

  test('rating writes the new schedule onto the card and advances (AC-17)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(2))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)
    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-good').click()

    await expect(page.getByTestId('review-progress')).toHaveText('2 / 2')

    const stored = await readCards(context)
    const rated = stored.filter((c) => c.srs_reviewed_at !== null)
    expect(rated).toHaveLength(1)
    // Good on a new card schedules it a day out — well beyond "due now".
    expect(new Date(rated[0].srs_due_at).getTime()).toBeGreaterThan(Date.now() + 12 * 3600_000)
    expect(rated[0].srs_reps).toBe(1)
  })

  test('Again brings the same card back before the session ends (AC-17)', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { phrase_text: 'first phrase', srs_due_at: new Date(Date.now() - 7200_000).toISOString() }),
      makeCard(2, { phrase_text: 'second phrase', srs_due_at: new Date(Date.now() - 3600_000).toISOString() }),
    ])
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-again').click()

    // Second card now, then the first returns.
    await page.getByTestId('review-reveal').click()
    await expect(page.getByTestId('review-phrase')).toHaveText('second phrase')
    await page.getByTestId('review-rate-good').click()

    await page.getByTestId('review-reveal').click()
    await expect(page.getByTestId('review-phrase')).toHaveText('first phrase')
  })
})

test.describe('review session — ending it (12.2)', () => {
  test('ending the session early keeps the ratings already given (AC-96)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)
    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-easy').click()
    await page.getByTestId('review-abort').click()

    // Back to the plain cards panel…
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('review-open')).toBeVisible()
    // …and the one card that was rated keeps its new schedule.
    const stored = await readCards(context)
    expect(stored.filter((c) => c.srs_reviewed_at !== null)).toHaveLength(1)
  })

  test('finishing shows how many cards were reviewed and the rating breakdown (AC-43)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    for (const rating of ['good', 'good', 'easy'] as const) {
      await page.getByTestId('review-reveal').click()
      await page.getByTestId(`review-rate-${rating}`).click()
    }

    await expect(page.getByTestId('review-summary')).toBeVisible()
    await expect(page.getByText('You reviewed 3 cards.')).toBeVisible()
    await expect(page.getByTestId('review-tally-good')).toHaveText('2')
    await expect(page.getByTestId('review-tally-easy')).toHaveText('1')
    await expect(page.getByTestId('review-tally-again')).toHaveText('0')

    await page.getByTestId('review-done').click()
    await expect(page.getByTestId('review-summary')).toHaveCount(0)
  })

  test('the badge drops as cards leave the due queue', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(2))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await expect(dueBadge(page)).toHaveText('2')

    await startSession(page)
    for (let i = 0; i < 2; i++) {
      await page.getByTestId('review-reveal').click()
      await page.getByTestId('review-rate-good').click()
    }
    await page.getByTestId('review-done').click()

    await expect(dueBadge(page)).toHaveCount(0)
  })
})

test.describe('review session — reach (12.2)', () => {
  test('a card saved just now is already due (AC-93)', async ({ openWatch, context }) => {
    // The cards snapshot carries BOTH the caption line and the control-bar Cards
    // button, and a language must be set or the first selection opens the first-run
    // language window instead of the capture popup.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()

    await openPanel(page)
    await expect(dueBadge(page)).toHaveText('1')
  })

  test('review is available from the dashboard too, with no video open (AC-91)', async ({ openHome, context }) => {
    await seedCards(context, makeDueCards(2))
    const page = await openHome()
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'Open cards' }).click()

    await expect(dueBadge(page)).toHaveText('2')
    await startSession(page)
    await expect(page.getByTestId('review-progress')).toHaveText('1 / 2')
  })
})
