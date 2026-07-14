import { test, expect } from './fixtures'
import { selectCaption, seedSettings } from './helpers'

// Story 1.2 — dismissing the phrase card. Native language pre-set so the
// first-run prompt (which would sit over the card) never opens.
test.describe('dismissing the phrase card (1.2)', () => {
  test.beforeEach(async ({ context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
  })

  test('Escape clears the card', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0)
  })

  test('clicking outside the card clears it', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

    // Top-left corner: on the page, outside our shadow-root UI (card + sidebar).
    await page.mouse.click(5, 5)
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0)
  })
})
