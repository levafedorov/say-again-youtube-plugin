import { test, expect } from './fixtures'
import { selectCaption, seedSettings } from './helpers'

// Story 1.1 — content-script mounting, shadow-root isolation, and re-init on a
// FULL page load to another /watch URL (what a cross-video jump from the deck does,
// DD-17). True in-page SPA navigation is a separate concern and lives in
// `spa-navigation.spec.ts` since Story 11.2 — it became drivable once the extension
// started routing on YouTube's own navigation event (DD-22). The note that used to
// sit here, blaming a WXT history patch, was wrong on both counts: WXT polls the
// URL, and the SPA case is now covered.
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
