import { test, expect } from './fixtures'
import { selectCaption } from './helpers'

const CAPTION = 'Hello there general Kenobi'

// The core manual flow, automated: on a watch page with a caption line, the user
// drag-selects the subtitle and the redesign capture popup (Story 5.4) opens with the
// selected text + its actions. A drag (via selectCaption) — not a triple-click — is
// used because a headless triple-click flakily selects a single word.
test.describe('phrase capture from a caption', () => {
  test('selecting a caption line shows the capture popup with that text', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')

    // Sanity: the player snapshot must NOT be in the degraded state.
    await expect(page.locator('say-again-ui')).toBeAttached()
    await expect(page.getByText('Subtitles not detected.')).toHaveCount(0)

    await selectCaption(page)

    // The redesign capture popup (Teleported into the player overlay host, an open
    // shadow root Playwright pierces) shows the phrase + its actions.
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByText(CAPTION)).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Play again' })).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Loop' })).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Save' })).toBeVisible()
  })
})
