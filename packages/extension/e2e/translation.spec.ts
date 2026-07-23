import { test, expect } from './fixtures'
import { selectCaption, seedSettings, configureBackend, readCards } from './helpers'

// Story 2.2 — translation on the phrase card, against the fake backend. A native
// language is pre-set so selecting a phrase fires a translate request immediately.
test.describe('translation on the phrase card (2.2)', () => {
  test.beforeEach(async ({ context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
  })

  test('a captured phrase shows its translation', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    // The fake backend echoes "[<lang>] <text>".
    await expect(page.getByText('[en] Hello there general Kenobi')).toBeVisible()
  })

  test('a backend 503 shows "Translation unavailable" and does not block Save', async ({ openWatch, request, context }) => {
    await configureBackend(request, { translate: { mode: 'unavailable' } })
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    // Story 5.4: a failed/offline translate surfaces a quiet "Translation unavailable"
    // in the popup (parity with the MVP card), not a silent blank line; the phrase +
    // actions stay usable and Save still writes the card (pending).
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByText('Translation unavailable')).toBeVisible()
    await expect(popup.getByText('[en] Hello there general Kenobi')).toHaveCount(0)
    const save = popup.getByRole('button', { name: 'Save' })
    await expect(save).toBeVisible()
    await save.click()
    await expect.poll(async () => (await readCards(context)).length).toBe(1)
  })

  test('saving after the translation loads stores it as done', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await expect(page.getByText('[en] Hello there general Kenobi')).toBeVisible()
    await page.getByRole('button', { name: 'Save' }).click()

    await expect.poll(async () => (await readCards(context))[0]?.translation_status).toBe('done')
    const [card] = await readCards(context)
    expect(card.translation).toBe('[en] Hello there general Kenobi')
    expect(card.translation_lang).toBe('en')
  })

  test('saving while the translation is still loading stores it as pending', async ({ openWatch, context, request }) => {
    // A long delay keeps the request in flight when we Save.
    await configureBackend(request, { translate: { mode: 'delay', delayMs: 5000 } })
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    // Save immediately, before the (delayed) translation resolves.
    await page.getByRole('button', { name: 'Save' }).click()

    await expect.poll(async () => (await readCards(context)).length).toBe(1)
    const [card] = await readCards(context)
    expect(card.translation).toBeNull()
    expect(card.translation_status).toBe('pending')
    expect(card.translation_lang).toBe('en') // save-time language is still recorded
  })
})
