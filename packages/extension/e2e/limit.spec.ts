import { test, expect } from './fixtures'
import { openSidebar, seedCards, makeCards, readCards, selectCaption, seedSettings } from './helpers'

// Native language pre-set so the first-run window never opens over the capture in
// the capture-based tests below.
test.beforeEach(async ({ context }) => {
  await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
})

// These tests are about the count/limit, not translation. Seed already-translated
// cards (a language IS set here) so the Story 6.3 AC-67 back-fill doesn't stamp +
// re-translate a fresh 100 in the background, which would churn the card store while
// the test deletes/saves. This matches the realistic state of a capped account.
const RESOLVED = { translation_status: 'done' as const, translation_lang: 'en', translation: 'seeded translation' }

// Story 1.7 — remaining-count display + 100-card limit enforcement, automated.
// Cards are seeded straight into chrome.storage.local (the manual "set local:cards
// to a 100-element array in DevTools" shortcut), so the states are deterministic.
test.describe('card limit & remaining counter (1.7)', () => {
  test('the counter shows remaining below the cap', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3, RESOLVED))
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect(page.getByText('97 of 100 cards remaining')).toBeVisible()
  })

  test('the counter updates immediately on delete', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3, RESOLVED))
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect(page.getByText('97 of 100 cards remaining')).toBeVisible()
    await page.getByRole('button', { name: 'Delete phrase' }).first().click()
    await expect(page.getByText('98 of 100 cards remaining')).toBeVisible()
  })

  test('at 100 cards the limit notice replaces the counter', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100, RESOLVED))
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect(
      page.getByText('Limit reached (100/100). Delete a card to save a new one.'),
    ).toBeVisible()
    await expect(page.getByText(/of 100 cards remaining/)).toHaveCount(0)
  })

  test('Save is blocked at 100 cards — no new write', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100, RESOLVED))
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    // Redesign (AC-15): the popup itself carries the limit display — Save is dimmed +
    // relabelled "Limit reached" with a "You've saved 100 cards" line, while Play again
    // and Loop stay active. No new card can be written.
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByText("You've saved 100 cards")).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Limit reached' })).toBeDisabled()
    await expect(popup.getByRole('button', { name: 'Play again' })).toBeEnabled()
    expect(await readCards(context)).toHaveLength(100)
  })

  test('deleting one card re-enables Save', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100, RESOLVED))
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Delete phrase' }).first().click()
    await expect(page.getByText('1 of 100 cards remaining')).toBeVisible()

    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await readCards(context)).length, { timeout: 5000 }).toBe(100)
  })
})
