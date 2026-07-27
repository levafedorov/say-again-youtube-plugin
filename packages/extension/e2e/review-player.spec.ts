import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { configureBackend, makeCard, makeDueCards, seedCards } from './helpers'

// Story 12.4 — the review card's own player (SRS §4.17; AC-16, AC-18, AC-95; FR39; DD-27).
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
  test('the card loads its video and moment into the player (AC-16, FR39)', async ({ openWatch, context }) => {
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

  test('the next card from a DIFFERENT video plays with no navigation and no reload (AC-95)', async ({ openWatch, context }) => {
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

  test('the host page video is paused while a session runs (AC-95)', async ({ openWatch, context }) => {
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

  test('Play again re-seeks the moment (FR39)', async ({ openWatch, context }) => {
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

  test('an unreachable relay (backend down) also falls back to text only (AC-18, DD-27)', async ({ openWatch, context, request }) => {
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

  test('a card mid-session whose video goes silent still falls back, and rating still works (AC-18)', async ({ openWatch, context, request }) => {
    // The first card plays, so the relay frame is never torn down (AC-95) — and it is
    // exactly that reuse that used to leave cards 2..N without a readiness timeout. The
    // second video answers nothing at all: no ready, no error. Without the per-card
    // watchdog the learner sits in front of a black rectangle for the rest of the session.
    await configureBackend(request, { reviewPlayer: { mode: 'ok', silentVideoId: 'VIDEO_DEAD' } })
    await seedCards(context, [
      makeCard(1, { video_id: 'VIDEO_LIVE', timestamp_seconds: 10, srs_due_at: new Date(Date.now() - 7200_000).toISOString() }),
      makeCard(2, { video_id: 'VIDEO_DEAD', timestamp_seconds: 99, srs_due_at: new Date(Date.now() - 3600_000).toISOString() }),
    ])
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    // Card 1 really played — the fallback below is about card 2, not a dead session.
    await expect.poll(async () => stubLoaded(page), { timeout: 10_000 }).toMatchObject({ videoId: 'VIDEO_LIVE' })
    await expect(page.getByTestId('review-playing-chip')).toBeVisible({ timeout: 10_000 })

    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-good').click()

    await expect.poll(async () => stubLoaded(page), { timeout: 10_000 }).toMatchObject({ videoId: 'VIDEO_DEAD' })
    // …and the silence is broken by the timeout, not by the learner giving up.
    await expect(page.getByTestId('review-no-player')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('review-player-frame')).toHaveCount(0)

    await page.getByTestId('review-reveal').click()
    await page.getByTestId('review-rate-good').click()
    await expect(page.getByTestId('review-summary')).toBeVisible()
  })
})

// ---------------------------------------------------------------------------
// The saved moment is a SEGMENT (Lev, live review 2026-07-25): it plays once and the
// video STOPS — it must not run on into the rest of the video. Play again repeats it and
// stops again; Loop repeats it continuously. Same model as the capture popup and the deck
// (useLoop), which is why the card reuses that composable rather than its own timing.
// ---------------------------------------------------------------------------

/** The stub relay's own record of what the card asked the player to do. */
async function stubState(page: Page) {
  const frame = page.frames().find((f) => f.url().includes('/review-player.html'))
  if (!frame) return null
  return frame.evaluate(() => ({
    pauses: (window as unknown as { __saStubPauses?: number }).__saStubPauses ?? 0,
    seeks: (window as unknown as { __saStubSeeks?: number }).__saStubSeeks ?? 0,
    plays: (window as unknown as { __saStubPlays?: number }).__saStubPlays ?? 0,
    pausedAt: (window as unknown as { __saStubPausedAt?: number }).__saStubPausedAt ?? null,
  }))
}

test.describe('the saved moment plays once and stops (12.4)', () => {
  // A segment is ~6 s and a loop gap is another ~6 s, so these run in real time rather
  // than the suite's usual couple of seconds.
  test.describe.configure({ timeout: 90_000 })

  test('the moment plays once, then the video pauses instead of running on', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { timestamp_seconds: 30 }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect(page.getByTestId('review-playing-chip')).toBeVisible({ timeout: 15_000 })
    // …and then it stops on its own, near the end of the segment — not at the video's end.
    await expect
      .poll(async () => (await stubState(page))?.pauses ?? 0, { timeout: 30_000, intervals: [500] })
      .toBeGreaterThanOrEqual(1)
    await expect(page.getByTestId('review-playing-chip')).toBeHidden()

    const state = (await stubState(page))!
    expect(state.pausedAt).toBeGreaterThan(30) // it did play
    expect(state.pausedAt).toBeLessThan(30 + 8) // and stopped inside the moment
  })

  test('Play again repeats the moment and stops again', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { timestamp_seconds: 30 }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect
      .poll(async () => (await stubState(page))?.pauses ?? 0, { timeout: 30_000, intervals: [500] })
      .toBeGreaterThanOrEqual(1)
    const afterFirst = (await stubState(page))!

    await page.getByTestId('review-replay').click()
    // Seeks back to the saved second and plays again…
    await expect
      .poll(async () => (await stubState(page))?.seeks ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(afterFirst.seeks)
    await expect(page.getByTestId('review-playing-chip')).toBeVisible()
    // …then stops once more.
    await expect
      .poll(async () => (await stubState(page))?.pauses ?? 0, { timeout: 30_000, intervals: [500] })
      .toBeGreaterThan(afterFirst.pauses)
  })

  test('Loop repeats the moment until it is switched off', async ({ openWatch, context }) => {
    await seedCards(context, makeDueCards(1, 60, { timestamp_seconds: 30 }))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect
      .poll(async () => (await stubState(page))?.pauses ?? 0, { timeout: 30_000, intervals: [500] })
      .toBeGreaterThanOrEqual(1)

    const loopBtn = page.getByTestId('review-loop')
    await loopBtn.click()
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true')

    const atLoopStart = (await stubState(page))!
    // A second repetition: the card seeks back to the saved second again on its own.
    await expect
      .poll(async () => (await stubState(page))?.seeks ?? 0, { timeout: 45_000, intervals: [1000] })
      .toBeGreaterThan(atLoopStart.seeks + 1)

    // Switching the loop off releases the player rather than stranding it paused.
    await loopBtn.click()
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'false')
    await expect
      .poll(async () => (await stubState(page))?.plays ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(atLoopStart.plays)
  })
})

test.describe('the segment is the SAVED PHRASE, not the caption line (12.4)', () => {
  test.describe.configure({ timeout: 90_000 })

  test('a card that carries its phrase end stops at the phrase, not at the line span', async ({ openWatch, context }) => {
    // Reported by Lev in live review: the card replayed the whole caption line the phrase
    // sat in. The phrase's spoken end now travels with the card, so the segment is what
    // the learner actually selected — here ~2 s, well short of the captionless fallback.
    await seedCards(
      context,
      makeDueCards(1, 60, { timestamp_seconds: 30, phrase_end_seconds: 32 }),
    )
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect
      .poll(async () => (await stubState(page))?.pauses ?? 0, { timeout: 30_000, intervals: [250] })
      .toBeGreaterThanOrEqual(1)

    const state = (await stubState(page))!
    expect(state.pausedAt).toBeGreaterThan(30) // it played
    // The whole point: it stopped at the phrase's end, not at the fallback span (30 + 6).
    expect(state.pausedAt).toBeLessThan(33)
  })

  test('a card saved before the field still plays, on the fallback span', async ({ openWatch, context }) => {
    await seedCards(
      context,
      makeDueCards(1, 60, { timestamp_seconds: 30, phrase_end_seconds: null }),
    )
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await startSession(page)

    await expect
      .poll(async () => (await stubState(page))?.pauses ?? 0, { timeout: 30_000, intervals: [500] })
      .toBeGreaterThanOrEqual(1)

    const state = (await stubState(page))!
    // Longer than the phrase case above — the fallback span — but still bounded, and it
    // still STOPS rather than running on into the video.
    expect(state.pausedAt).toBeGreaterThan(33)
    expect(state.pausedAt).toBeLessThan(30 + 8)
  })
})
