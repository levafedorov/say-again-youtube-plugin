import { test, expect } from './fixtures'
import { seedSettings, selectCaption, dragSelectCaption } from './helpers'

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

  // Story 2.6 / 6.3 — an open overlay (the first-run language window) is a second
  // "keep paused" source: the video stays paused even after the cursor leaves the
  // caption.
  test('an open first-run language window keeps the video paused after the cursor leaves the caption', async ({ openWatch, context }) => {
    // hover ON + no native language → the first capture opens the language window.
    await seedSettings(context, { hover_to_pause: true, native_language: null })
    const page = await openWatch('youtube-watch-player-playing')
    await dragSelectCaption(page) // hover pauses during the drag; then the window opens
    await expect(page.getByRole('dialog', { name: 'Choose your language' })).toBeVisible()

    // Cursor off the caption, but the window keeps it paused (interactionOpen).
    await page.mouse.move(5, 5)
    await expect.poll(() => isPaused(page)).toBe(true)

    // Closing the window does NOT resume yet: the capture popup takes its place (the
    // captured phrase is kept, AC-48), and an open capture card is itself a "keep
    // paused" source (redesign fix #5 — a capture card open holds the pause regardless
    // of hover). So the video stays paused with the popup showing.
    await page.getByRole('dialog', { name: 'Choose your language' }).getByRole('button', { name: 'Close' }).click()
    await expect(page.getByRole('dialog', { name: 'Choose your language' })).toBeHidden()
    await expect.poll(() => isPaused(page)).toBe(true)

    // Dismissing the capture popup (Esc clears the selection) is what finally resumes —
    // no capture surface open and the cursor is off the caption.
    await page.keyboard.press('Escape')
    await expect.poll(() => isPaused(page)).toBe(false)
  })

  // Redesign fix #3: opening a capture card PAUSES the video regardless of the
  // pause-on-hover setting. With hover OFF the video plays through the selection, but
  // the moment the capture popup appears it must stop (so you can read the grabbed
  // frame), and resume only when the popup is dismissed.
  test('opening the capture card pauses the video even when pause-on-hover is OFF', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player-playing')
    await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()

    // Playing, and hover does NOT pause (toggle off).
    await expect.poll(() => isPaused(page)).toBe(false)

    // Select a caption phrase → the capture popup opens. Even with hover off, the open
    // card forces the pause.
    await dragSelectCaption(page)
    await expect.poll(() => isPaused(page)).toBe(true)

    // Dismiss the card → resumes (nothing else is holding the pause).
    await page.mouse.move(5, 5)
    await page.keyboard.press('Escape')
    await expect.poll(() => isPaused(page)).toBe(false)
  })
})
