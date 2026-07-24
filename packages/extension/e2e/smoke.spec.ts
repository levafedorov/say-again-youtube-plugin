import { test, expect } from './fixtures'

// First "does the process work" proof: a real Chromium loads the built
// extension, opens a YouTube watch URL served from a local snapshot, and we
// assert the extension's behavior automatically — no manual clicking.
test.describe('SayAgain overlay on a YouTube watch page', () => {
  test('mounts the shadow-root overlay', async ({ openWatch }) => {
    const page = await openWatch()
    // <say-again-ui> is the shadow host WXT's createShadowRootUi injects.
    // Its presence proves the whole chain: extension loaded → content script
    // injected on youtube.com → Vue app mounted.
    await expect(page.locator('say-again-ui')).toBeAttached()
  })

  test('shows the degraded banner when the player is absent', async ({ openWatch }) => {
    const page = await openWatch()
    // The default snapshot has no player element, so the real
    // YouTubePlayerAdapter reports "no player" and App.vue renders the banner.
    // Since Story 10.1 (DD-20) the banner is armed behind a ~4 s settle grace (so it
    // never flashes from a one-shot check before the player hydrates), so allow more
    // than the default 5 s expect timeout for it to surface here.
    await expect(page.getByText('Subtitles not detected.')).toBeVisible({ timeout: 10_000 })
  })
})
