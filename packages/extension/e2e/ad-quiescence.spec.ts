import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSettings, seedCards, makeCard, dragSelectCaption, selectCaption } from './helpers'

// Story 10.2 (DD-21, AC-87/AC-88) — while an ad is playing, all subtitle interaction
// is disabled. The strip and its controls are already ad-gated (Epic 7 `active`); these
// tests cover the paths OUTSIDE that gate: the native-caption select→capture pipeline
// and the same-video card replay. Ads are simulated the same way as deck-replay.spec.ts:
// toggling `ad-showing` on the player root (adapter.isAdPlaying reads it).
const FIXTURE = 'youtube-watch-player-cards' // player + <video> + caption + control bar

const popup = (page: Page) => page.getByRole('dialog', { name: 'Saved phrase' })
const startAd = (page: Page) =>
  page.evaluate(() => document.getElementById('movie_player')!.classList.add('ad-showing'))
const endAd = (page: Page) =>
  page.evaluate(() => document.getElementById('movie_player')!.classList.remove('ad-showing'))
const currentTime = (page: Page) =>
  page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)

test.describe('no subtitle interaction during ads (Story 10.2)', () => {
  test('a native-caption selection during an ad does not open the capture popup; after the ad it does', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })

    await startAd(page)
    // A full drag-select of the caption still selects text in the page, but the JS guard
    // (handleMouseUp → isAdPlaying) means it never becomes a capture — no popup opens.
    await dragSelectCaption(page)
    await expect(popup(page)).toHaveCount(0)
    await page.waitForTimeout(400) // give any late open a chance; it must still be absent
    await expect(popup(page)).toHaveCount(0)

    // Ad ends → the same selection gesture opens the capture popup as normal.
    await endAd(page)
    await selectCaption(page)
    await expect(popup(page)).toBeVisible()
  })

  test('playing a same-video card during an ad defers the seek until the ad ends', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'seeded deck phrase',
        video_id: 'SMOKE_TEST', // the currently-open video → the same-video replay path
        timestamp_seconds: 42,
        translation: 'сохранённый перевод',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE) // ?v=SMOKE_TEST
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    // A known baseline well away from the card's 42 s moment.
    await page.evaluate(() => {
      ;(document.querySelector('video') as HTMLVideoElement).currentTime = 5
    })

    await startAd(page)
    await page.getByRole('button', { name: 'Cards' }).click()
    await page.getByText('seeded deck phrase').click()

    // While the ad plays, the seek is deferred — the ad's <video> is NOT moved to 42,
    // and the replica popup does not open yet.
    await page.waitForTimeout(800)
    expect(await currentTime(page)).toBeLessThan(40)
    await expect(popup(page)).toHaveCount(0)

    // Ad ends → the deferred replay runs by itself: it seeks to the card's moment (42)
    // and opens the replica.
    await endAd(page)
    await expect.poll(() => currentTime(page), { timeout: 5000 }).toBeGreaterThan(40)
    await expect(popup(page)).toBeVisible()
  })
})
