import { test, expect } from './fixtures'

// Story 10.1 (DD-20) — the mount-readiness boundary. The extension must not paint
// its surfaces before YouTube's own UI for the page is on screen, must still always
// appear (hard timeout), and its "Subtitles not detected." notice must never stick.
//
// The delayed fixture (youtube-watch-delayed) has no #movie_player and hangs a
// subresource so document.readyState stays 'interactive' — so neither the signal nor
// the readyState fallback fires until the test drives it. We navigate with
// waitUntil:'domcontentloaded' because the load event never comes.

const DELAYED_URL =
  'https://www.youtube.com/watch?v=DELAYED&fixture=youtube-watch-delayed'

// The real #movie_player subtree the adapter keys on (mirrors youtube-watch-player.html).
function injectPlayer() {
  const player = document.createElement('div')
  player.id = 'movie_player'
  player.className = 'html5-video-player'
  player.innerHTML =
    '<video></video><div class="ytp-caption-window-container"><div class="caption-window">' +
    '<span class="ytp-caption-segment">Hello there general Kenobi</span></div></div>'
  document.body.appendChild(player)
}

test.describe('YouTube-settled mount boundary (Story 10.1)', () => {
  test('does not paint any surface before the player appears, then mounts with no false notice', async ({
    context,
  }) => {
    // Keep the page at readyState='interactive' by leaving a subresource pending,
    // so the readyState fallback can't mount the UI and "before settle" is observable.
    await context.route('**/e2e-hang.png', () => {
      /* never fulfilled — the request stays pending for the whole test */
    })
    const page = await context.newPage()
    await page.goto(DELAYED_URL, { waitUntil: 'domcontentloaded' })

    // Nothing painted: no player signal, page not complete.
    await expect(page.locator('say-again-ui')).toHaveCount(0)
    // Stay quiet well under the 5 s hard ceiling, then assert still nothing.
    await page.waitForTimeout(1500)
    await expect(page.locator('say-again-ui')).toHaveCount(0)

    // The player appears → the settle poll (100 ms) sees it → the UI mounts.
    await page.evaluate(injectPlayer)
    await expect(page.locator('say-again-ui')).toBeAttached({ timeout: 3000 })

    // The player is present, so the "Subtitles not detected." notice must not appear.
    await expect(page.getByText('Subtitles not detected.')).toHaveCount(0)
  })

  test('mounts at the hard timeout when nothing settles, shows the no-player notice, then self-heals', async ({
    context,
  }) => {
    await context.route('**/e2e-hang.png', () => {
      /* never fulfilled */
    })
    const page = await context.newPage()
    await page.goto(DELAYED_URL, { waitUntil: 'domcontentloaded' })

    // Never inject, never release → the UI must still appear at the 5 s hard ceiling.
    await expect(page.locator('say-again-ui')).toBeAttached({ timeout: 8000 })

    // With still no player, the notice appears after its ~4 s settle grace.
    await expect(page.getByText('Subtitles not detected.')).toBeVisible({ timeout: 8000 })

    // A player appears late (slow hydration / ad→content swap) → the self-heal poll
    // clears the notice; it must never persist for the session (AC-85).
    await page.evaluate(injectPlayer)
    await expect(page.getByText('Subtitles not detected.')).toHaveCount(0, { timeout: 3000 })
  })
})
