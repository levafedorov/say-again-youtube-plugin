import { test, expect } from './fixtures'
import { selectCaption, seedSettings, configureBackend } from './helpers'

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

  test('a backend 503 shows "Translation unavailable" and does not block Save', async ({ openWatch, request }) => {
    await configureBackend(request, { translate: { mode: 'unavailable' } })
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    await expect(page.getByText('Translation unavailable')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
  })
})
