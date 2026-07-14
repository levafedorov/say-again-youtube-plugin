import { test, expect } from './fixtures'

const CAPTION = 'Hello there general Kenobi'

// The core manual flow, automated: on a watch page with a caption line, the
// user drag-selects words in the subtitle and a phrase card pops up with the
// selected text. Here we triple-click the caption segment to select its whole
// line (a real browser text selection), then assert the card.
test.describe('phrase capture from a caption', () => {
  test('selecting a caption line shows a phrase card with that text', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')

    // Sanity: the player snapshot must NOT be in the degraded state.
    await expect(page.locator('say-again-ui')).toBeAttached()
    await expect(page.getByText('Subtitles not detected.')).toHaveCount(0)

    // Triple-click selects the whole caption line, fires a real mouseup on
    // document — the exact event the capture composable listens for.
    await page.locator('.ytp-caption-segment').click({ clickCount: 3 })

    // The phrase card (in the shadow root; Playwright pierces open shadow DOM)
    // shows the selected phrase and the Play/Save actions.
    await expect(page.getByText(CAPTION)).toBeVisible()
    await expect(page.getByRole('button', { name: '▶ Play' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
  })
})
