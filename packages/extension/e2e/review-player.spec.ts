import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { configureBackend, makeCard, makeDueCards, seedCards } from './helpers'

// Story 12.4 — the review card's own player (SRS §4.17; AC-16, AC-18, AC-93; FR37; DD-25).
//
// The harness serves its OWN relay page driving a LOCAL stub, so nothing here touches
// real YouTube. That is a deliberate boundary: the extension's half of the bridge is what
// these specs prove. Real embedding policy, real autoplay-with-sound and ads inside the
// embed are manual — see docs/temp/review-embedded-player-feasibility.md and COVERAGE.md.

const FIXTURE = 'youtube-watch-player-cards'

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

async function startSession(page: Page) {
  await page.getByTestId('review-open').click()
  await page.getByTestId('review-start').click()
}

/** What the stub relay was last told to load. */
async function stubLoaded(page: Page) {
  const frame = page.frames().find((f) => f.url().includes('/review-player.html'))
  if (!frame) return null
  return frame.evaluate(() => (window as unknown as { __saStubLoaded?: unknown }).__saStubLoaded ?? null)
}

test.describe('the review card plays its own moment (12.4)', () => {
  test('the card loads its video and moment into the player (AC-16, FR37)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { video_id: 'FLASH_FM', timestamp_seconds: 220 }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect(page.getByTestId('review-player-frame')).toBeVisible()
    await expect.poll(async () => stubLoaded(page), { timeout: 10_000 }).toMatchObject({
      videoId: 'FLASH_FM',
      start: 220,
    })
    // The green "Playing the moment" chip appears once the player reports it is playing.
    await expect(page.getByTestId('review-playing-chip')).toBeVisible()
  })

  test('the next card from a DIFFERENT video plays with no navigation and no reload (AC-93)', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { video_id: 'VIDEO_ONE', timestamp_seconds: 10, srs_due_at: new Date(Date.now() - 7200_000).toISOString() }),
      makeCard(2, { video_id: 'VIDEO_TWO', timestamp_seconds: 99, srs_due_at: new Date(Date.now() - 3600_000).toISOString() }),
    ])
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect.poll(async () => stubLoaded(page), { timeout: 10_000 }).toMatchObject({ videoId: 'VIDEO_ONE' })
    const urlBefore = page.url()

    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-good').click()

    await expect.poll(async () => stubLoaded(page), { timeout: 10_000 }).toMatchObject({
      videoId: 'VIDEO_TWO',
      start: 99,
    })
    // The whole point of the relay: the host page never moved.
    expect(page.url()).toBe(urlBefore)
  })

  test('the host page video is paused while a session runs (AC-93)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1))
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await page.evaluate(() => {
      const v = document.querySelector('video') as HTMLVideoElement | null
      v?.play().catch(() => {})
    })
    await openPanel(page)
    await startSession(page)

    await expect
      .poll(async () => page.evaluate(() => document.querySelector('video')?.paused ?? null), { timeout: 10_000 })
      .toBe(true)
  })

  test('Play again re-seeks the moment (FR37)', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { timestamp_seconds: 42 }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)
    await expect.poll(async () => stubLoaded(page), { timeout: 10_000 }).not.toBeNull()

    await page.getByTestId('review-replay').click()
    const frame = page.frames().find((f) => f.url().includes('/review-player.html'))!
    await expect
      .poll(async () => frame.evaluate(() => (window as unknown as { __saStubSeek?: number }).__saStubSeek ?? null))
      .toBe(42)
  })
})

test.describe('the text-only floor (12.4)', () => {
  test('a video the player refuses drops the card to text only, and rating still works (AC-18)', async ({ openWatch, context, request }) => {
    await configureBackend(request, { reviewPlayer: { mode: 'error' } })
    await seedCards(context, makeDueCards(1))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect(page.getByTestId('review-no-player')).toBeVisible()
    await expect(page.getByTestId('review-player-frame')).toHaveCount(0)

    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-good').click()
    await expect(page.getByTestId('review-summary')).toBeVisible()
  })

  test('a relay that never reports ready falls back once the timeout elapses (AC-18)', async ({ openWatch, context, request }) => {
    await configureBackend(request, { reviewPlayer: { mode: 'never-ready' } })
    await seedCards(context, makeDueCards(1))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    // The frame is offered first, then withdrawn when the readiness timeout fires.
    await expect(page.getByTestId('review-no-player')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('review-reveal').click()
    await expect(page.getByTestId('review-rate-good')).toBeVisible()
  })

  test('an unreachable relay (backend down) also falls back to text only (AC-18, DD-25)', async ({ openWatch, context, request }) => {
    await configureBackend(request, { reviewPlayer: { mode: 'missing' } })
    await seedCards(context, makeDueCards(1))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect(page.getByTestId('review-no-player')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('review-reveal').click()
    await expect(page.getByTestId('review-rate-easy')).toBeVisible()
  })

  test('one dead video does not condemn the next card', async ({ openWatch, context, request }) => {
    // The verdict is per card: a fresh player is offered for the card that follows.
    await configureBackend(request, { reviewPlayer: { mode: 'error' } })
    await seedCards(context, makeDueCards(2))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)
    await expect(page.getByTestId('review-no-player')).toBeVisible()

    await configureBackend(request, { reviewPlayer: { mode: 'ok' } })
    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-good').click()

    await expect(page.getByTestId('review-player-frame')).toBeVisible({ timeout: 10_000 })
  })
})
