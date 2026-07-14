import { test, expect } from './fixtures'
import { selectCaption, seedSettings } from './helpers'

// Story 1.1 — content-script mounting, shadow-root isolation, and re-init on
// navigation. (True in-page SPA navigation can't be driven from Playwright —
// WXT patches history in the isolated world — so re-init is exercised via a full
// navigation to another /watch URL, which is what a new video load does.)
test.describe('content-script mounting & isolation (1.1)', () => {
  test('mounts exactly one overlay (no stacking)', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    await page.reload()
    await expect(page.locator('say-again-ui')).toHaveCount(1)
  })

  test('the UI is isolated in a shadow root (styles cannot leak)', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await expect(page.locator('say-again-ui')).toBeAttached()

    const hasShadowRoot = await page.locator('say-again-ui').evaluate((el) => !!el.shadowRoot)
    expect(hasShadowRoot).toBe(true)

    // The only SayAgain style in the page's own <head> is the intended
    // subtitle-selectable rule; all component CSS lives inside the shadow root.
    const pageHeadStyleIds = await page.evaluate(() =>
      Array.from(document.head.querySelectorAll('style'))
        .map((s) => s.id)
        .filter(Boolean),
    )
    expect(pageHeadStyleIds).toContain('say-again-subtitle-styles')
  })

  test('re-initializes on navigation to another video', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player', 'VIDEO_A')
    await expect(page.locator('say-again-ui')).toHaveCount(1)

    await page.goto('https://www.youtube.com/watch?v=VIDEO_B&fixture=youtube-watch-player')
    await expect(page.locator('say-again-ui')).toHaveCount(1)

    // Capture still works on the new video.
    await selectCaption(page)
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
  })
})
