import { test, expect } from './fixtures'
import { seedSettings } from './helpers'

// Story 1.6 — hover-to-pause behavior. Uses the "playing" fixture (a live canvas
// MediaStream) so the <video>'s real paused/play state is observable and shared
// with the extension's isolated world.
test.describe('hover-to-pause behavior (1.6)', () => {
  const isPaused = (page: import('@playwright/test').Page) =>
    page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).paused)

  test('hovering a caption pauses the video, leaving resumes it (toggle ON)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: true, native_language: 'en' })
    const page = await openWatch('youtube-watch-player-playing')
    await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()

    // The video is playing.
    await expect.poll(() => isPaused(page)).toBe(false)

    // Hover the caption → pauses. Re-enter each poll (move out, then in) so the
    // mouseover fires again once the hover_to_pause setting has hydrated.
    const caption = page.locator('.ytp-caption-segment')
    await expect
      .poll(async () => {
        await page.mouse.move(5, 5)
        await caption.hover()
        return isPaused(page)
      })
      .toBe(true)

    // Leave the subtitle → resumes.
    await page.mouse.move(5, 5)
    await expect.poll(() => isPaused(page)).toBe(false)
  })

  test('hovering does NOT pause when the toggle is OFF', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player-playing')
    await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()

    await expect.poll(() => isPaused(page)).toBe(false)
    await page.locator('.ytp-caption-segment').hover()
    // Give any (unwanted) pause a chance to happen, then confirm still playing.
    await page.waitForTimeout(400)
    expect(await isPaused(page)).toBe(false)
  })
})
