import { test, expect } from './fixtures'
import { selectCaption, seedSettings, backendState } from './helpers'

// Story 3.4 — cloud card sync. Native language is pre-set so capture doesn't open
// the first-run prompt (which would block Save).
//
// NOTE: the signed-in cloud UPLOAD / HYDRATE (POST/GET /cards via the background
// SyncEngine) fires on the worker's alarm schedule, not synchronously on save or
// mount, so it isn't observable within an e2e window — left to the SyncEngine
// unit tests. What we can pin deterministically is the anonymous local-only path.
test.describe('cloud card sync (3.4)', () => {
  test('an anonymous save never calls the cloud', async ({ openWatch, context, request }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()

    // Give any (erroneous) upload time to fire, then confirm none did.
    await page.waitForTimeout(1500)
    expect((await backendState(request)).counts.cardsPost).toBe(0)
  })
})
