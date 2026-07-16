import { test, expect } from './fixtures'
import { selectCaption, backendState } from './helpers'

// Story 2.4 — first-run native-language prompt. No native language is seeded, so
// the first captured phrase opens the prompt instead of translating.
test.describe('first-run language prompt (2.4)', () => {
  test('opens on the first capture and sends no translation request', async ({ openWatch, request }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    await expect(page.getByRole('dialog', { name: 'Choose your native language' })).toBeVisible()
    await expect(page.getByText('Choose your native language')).toBeVisible()
    // No language set yet → nothing was translated.
    expect((await backendState(request)).counts.translate).toBe(0)
  })

  test('confirming a language closes the prompt and translates in that language', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    const dialog = page.getByRole('dialog', { name: 'Choose your native language' })
    const combo = dialog.getByRole('combobox')
    await combo.click()
    await combo.pressSequentially('Russian') // typing opens + filters the Reka combobox
    await dialog.getByRole('option', { name: 'Russian' }).click()
    await dialog.getByRole('button', { name: 'Confirm' }).click()

    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('[ru] Hello there general Kenobi')).toBeVisible()
  })

  test('dismissing the prompt keeps the card and sends no request', async ({ openWatch, request }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    await page.getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByRole('dialog', { name: 'Choose your native language' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible() // card still there
    expect((await backendState(request)).counts.translate).toBe(0)
  })
})
