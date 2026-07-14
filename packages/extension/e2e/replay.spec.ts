import { test, expect } from './fixtures'
import { selectCaption, seedSettings } from './helpers'

const REPLAY_ERROR = "Couldn't replay — player not found."

// Story 1.3 — replay from the phrase card. The actual seek (video jumps to the
// phrase) needs a playable <video> and stays out of this suite; here we cover
// the DOM-observable parts: the card stays open across Play, and the
// non-blocking error path when no <video> is present.
test.describe('replay from the phrase card (1.3)', () => {
  test.beforeEach(async ({ context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
  })

  test('Play keeps the card open and shows no error when the player is present', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    const play = page.getByRole('button', { name: '▶ Play' })
    await play.click()
    await expect(play).toBeVisible() // card stays open
    await expect(page.getByText(REPLAY_ERROR)).toHaveCount(0)

    await play.click() // repeated replay — still open, still no error
    await expect(play).toBeVisible()
    await expect(page.getByText(REPLAY_ERROR)).toHaveCount(0)
  })

  test('Play shows a non-blocking error when the player video is missing', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player-novideo')
    await selectCaption(page)

    await page.getByRole('button', { name: '▶ Play' }).click()
    await expect(page.getByText(REPLAY_ERROR)).toBeVisible()
    // Non-blocking: the card stays open so the user can try again.
    await expect(page.getByRole('button', { name: '▶ Play' })).toBeVisible()
  })
})
